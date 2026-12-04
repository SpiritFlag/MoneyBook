package work.spiritflag.moneybook

import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.CookieJar
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import work.spiritflag.moneybook.ui.Glyph
import work.spiritflag.moneybook.ui.LineIcon
import work.spiritflag.moneybook.ui.MoneyTheme
import java.io.IOException
import java.net.URI
import java.util.Locale
import java.util.concurrent.TimeUnit

private const val bridgeName = "MoneyBookAndroid"
private const val maxBodyLength = 250_000

private val retainedQueryKeys = setOf(
    "date", "asset", "card", "month", "recurring", "template", "source", "kind",
    "q", "start", "end", "collection", "page", "tab",
)

private val routeMethods = mapOf(
    "/api/assets" to setOf("GET", "POST", "PUT", "PATCH"),
    "/api/cards" to setOf("GET", "POST", "PUT"),
    "/api/currencies" to setOf("GET", "POST"),
    "/api/expenses" to setOf("GET", "POST", "PUT"),
    "/api/operations" to setOf("GET", "POST", "PUT"),
    "/api/trash" to setOf("GET", "POST", "DELETE"),
    "/api/loans" to setOf("GET"),
    "/api/loans/repayments" to setOf("GET", "POST", "PUT"),
    "/api/recurring" to setOf("GET", "POST"),
)
private const val loanPathPrefix = "/api/loans/"
private const val statementPathPrefix = "/api/operations/"
private const val statementPathSuffix = "/statement-payment"
private val requestId = Regex("[A-Za-z0-9_.:-]{1,120}")
private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

private val bookHttp = OkHttpClient.Builder()
    .cookieJar(CookieJar.NO_COOKIES)
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(20, TimeUnit.SECONDS)
    .callTimeout(25, TimeUnit.SECONDS)
    .build()

@Composable
internal fun FullBookScreen(
    base: String,
    initialPath: String,
    owner: String,
    token: suspend (String, Boolean) -> String?,
    onPathChanged: (String) -> Unit = {},
    onClose: () -> Unit,
) {
    val origin = remember(base) { workspaceOrigin(base) }
    val supported = remember { runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) }.getOrDefault(false) }
    val currentToken by rememberUpdatedState(token)
    val currentPathChanged by rememberUpdatedState(onPathChanged)
    val screenScope = rememberCoroutineScope()
    var view by remember { mutableStateOf<WorkspaceWebView?>(null) }
    var lastPath by remember(base, owner) { mutableStateOf(cleanPagePath(initialPath) ?: "/") }
    var generation by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var rendererExited by remember { mutableStateOf(false) }

    fun back() {
        val current = view
        if (!rendererExited && current?.canGoBack() == true) {
            error = null
            current.goBack()
        } else onClose()
    }

    BackHandler { back() }
    MoneyTheme {
        Surface(modifier = Modifier.fillMaxSize()) {
            Column(
                Modifier
                    .fillMaxSize()
                    .windowInsetsPadding(WindowInsets.safeDrawing)
                    .imePadding(),
            ) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = { back() }) {
                        LineIcon(Glyph.Back, label = "이전 화면")
                    }
                    Text("전체 장부", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    TextButton(onClick = onClose) { Text("닫기") }
                }
                HorizontalDivider()
                val unsupported = when {
                    origin == null -> "앱에서 사용할 머니북 주소가 올바르지 않아요."
                    !supported -> "Android System WebView 또는 Chrome을 업데이트한 다음 다시 열어 주세요."
                    else -> null
                }
                Box(Modifier.fillMaxSize()) {
                    if (origin != null && supported && !rendererExited) {
                        key(origin, owner, generation) {
                            AndroidView(
                                modifier = Modifier.fillMaxSize(),
                                factory = { context ->
                                    WorkspaceWebView(context, screenScope, origin, owner, { user, refresh ->
                                        currentToken(user, refresh)
                                    }).apply {
                                        webViewClient = WorkspaceClient(
                                            origin = origin,
                                            onPageStart = { loading = true },
                                            onPageFinish = { loading = false },
                                            onPath = { path ->
                                                lastPath = path
                                                currentPathChanged(path)
                                            },
                                            onError = { message ->
                                                loading = false
                                                error = message
                                            },
                                            onRendererExit = {
                                                loading = false
                                                error = "장부 화면을 다시 열어 주세요. 이 기기에 저장된 입력 초안은 다시 사용할 수 있어요."
                                                rendererExited = true
                                            },
                                        )
                                        view = this
                                        loadUrl(origin + lastPath)
                                    }
                                },
                                onReset = null,
                                onRelease = { released ->
                                    if (view === released) view = null
                                    released.release()
                                },
                            )
                        }
                    }
                    val message = unsupported ?: error
                    if (message != null) {
                        Surface(Modifier.fillMaxSize()) {
                            Column(
                                Modifier.fillMaxSize().padding(28.dp),
                                verticalArrangement = Arrangement.spacedBy(14.dp, Alignment.CenterVertically),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Text("장부를 열 수 없어요", style = MaterialTheme.typography.titleLarge)
                                Text(message, textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                if (unsupported == null) Button(onClick = {
                                    loading = true
                                    error = null
                                    rendererExited = false
                                    generation++
                                }) { Text("다시 열기") }
                            }
                        }
                    } else if (loading) {
                        CircularProgressIndicator(Modifier.align(Alignment.Center))
                    }
                }
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
private class WorkspaceWebView(
    context: android.content.Context,
    parentScope: CoroutineScope,
    origin: String,
    owner: String,
    token: suspend (String, Boolean) -> String?,
) : WebView(context) {
    private val viewJob = SupervisorJob(parentScope.coroutineContext[Job])
    private val scope = CoroutineScope(parentScope.coroutineContext + viewJob)

    init {
        settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        WebViewCompat.addWebMessageListener(this, bridgeName, setOf(origin)) { _, message, sourceOrigin, mainFrame, reply ->
            if (!mainFrame || !sameOrigin(sourceOrigin, origin) || message.type != WebMessageCompat.TYPE_STRING) {
                return@addWebMessageListener
            }
            val text = message.data ?: return@addWebMessageListener
            val data = if (text.length <= maxBodyLength * 6 + 4096) {
                runCatching { JSONObject(text) }.getOrNull()
            } else null
            val id = data?.opt("id") ?: return@addWebMessageListener
            if (!validId(id)) return@addWebMessageListener
            when (data.optString("type")) {
                "identity" -> postReply(reply, id, BridgeResult(200, JSONObject().put("userId", owner).toString()))
                "request" -> {
                    val request = parseFullBookRequest(origin, data)
                    if (request == null) {
                        postReply(reply, id, failure(400, "이 요청은 앱의 전체 장부에서 처리할 수 없어요."))
                    } else if (request.isStatementAuthoring) {
                        postReply(reply, id, failure(403, "카드 명세서 작성은 웹에서 할 수 있어요."))
                    } else {
                        scope.launch {
                            val result = try {
                                fetch(request, owner, token)
                            } catch (cancel: CancellationException) {
                                throw cancel
                            } catch (_: IOException) {
                                failure(503, "장부에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.")
                            } catch (_: Exception) {
                                failure(500, "장부 요청을 처리하지 못했어요.")
                            }
                            postReply(reply, id, result)
                        }
                    }
                }
                else -> postReply(reply, id, failure(400, "장부 요청을 확인할 수 없어요."))
            }
        }
    }

    fun release() {
        viewJob.cancel()
        WebViewCompat.removeWebMessageListener(this, bridgeName)
        stopLoading()
        destroy()
    }
}

private class WorkspaceClient(
    private val origin: String,
    private val onPageStart: () -> Unit,
    private val onPageFinish: () -> Unit,
    private val onPath: (String) -> Unit,
    private val onError: (String) -> Unit,
    private val onRendererExit: () -> Unit,
) : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
        !sameOrigin(request.url, origin) || (request.isForMainFrame && isInternalEndpoint(request.url.path.orEmpty()))

    override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
        if (!sameOrigin(Uri.parse(url), origin)) {
            view.stopLoading()
            onError("머니북 주소를 확인한 다음 다시 열어 주세요.")
            return
        }
        onPageStart()
    }

    override fun onPageFinished(view: WebView, url: String) {
        if (sameOrigin(Uri.parse(url), origin)) onPageFinish()
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
        val page = Uri.parse(url)
        if (sameOrigin(page, origin)) {
            val path = page.encodedPath?.ifEmpty { "/" } ?: "/"
            val query = page.encodedQuery?.let { "?$it" }.orEmpty()
            cleanPagePath(path + query)?.let(onPath)
        }
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame) onError("인터넷 연결을 확인한 다음 다시 열어 주세요.")
    }

    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
        if (!request.isForMainFrame) return
        val message = when (response.statusCode) {
            401, 403 -> "이 주소에서 전체 장부를 열 수 없어요. 개발 주소를 확인해 주세요."
            404 -> "이 장부 화면을 찾지 못했어요."
            else -> "장부 화면을 불러오지 못했어요."
        }
        onError(message)
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        onRendererExit()
        return true
    }
}

private fun workspaceOrigin(base: String): String? = runCatching {
    val uri = URI(base.trim().trimEnd('/'))
    require(uri.scheme.equals("https", true) && !uri.host.isNullOrBlank())
    require(uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null && uri.rawPath.isNullOrEmpty())
    require(uri.port == -1 || uri.port in 1..65535)
    val host = uri.host.lowercase(Locale.ROOT)
    val port = if (uri.port == -1 || uri.port == 443) "" else ":" + uri.port
    "https://$host$port"
}.getOrNull()

private fun sameOrigin(url: Uri, origin: String): Boolean {
    if (!url.isHierarchical || !url.scheme.equals("https", true) || url.userInfo != null) return false
    val expected = Uri.parse(origin)
    return url.host.equals(expected.host, ignoreCase = true) && originPort(url) == originPort(expected)
}

private fun originPort(uri: Uri): Int = if (uri.port == -1) 443 else uri.port

private fun cleanPagePath(value: String): String? {
    val uri = relativeUri(value) ?: return null
    val path = uri.rawPath
    if (isInternalEndpoint(uri.path) || uri.path.split('/').any { it == "." || it == ".." }) return null
    val query = Uri.parse(value)
    val safe = Uri.Builder().encodedPath(path)
    for (name in query.queryParameterNames) {
        if (name !in retainedQueryKeys) continue
        query.getQueryParameters(name).forEach { safe.appendQueryParameter(name, it) }
    }
    return safe.build().toString()
}

private fun isInternalEndpoint(path: String): Boolean =
    path == "/api" || path.startsWith("/api/") || path == "/mcp" || path.startsWith("/_next/")

private fun relativeUri(value: String): URI? {
    if (value.length > 4096 || !value.startsWith('/') || value.startsWith("//")) return null
    return runCatching { URI(value) }.getOrNull()?.takeIf {
        !it.isAbsolute && it.rawAuthority == null && it.rawFragment == null && !it.rawPath.isNullOrBlank()
    }
}

internal data class FullBookRequest(
    val url: String,
    val method: String,
    val body: String?,
    val isStatementAuthoring: Boolean,
)

internal fun parseFullBookRequest(origin: String, data: JSONObject): FullBookRequest? {
    val path = data.opt("path") as? String ?: return null
    val method = data.opt("method") as? String ?: return null
    val uri = relativeUri(path) ?: return null
    val exactRoute = uri.rawPath == uri.path && method in routeMethods[uri.path].orEmpty()
    val loanRead = method == "GET" && pathHasId(uri, loanPathPrefix)
    val statementPayment = method == "PUT" && pathHasId(uri, statementPathPrefix, statementPathSuffix)
    val validRoute = exactRoute || loanRead || statementPayment
    if (!validRoute) return null
    if (method == "GET") {
        if (!data.isNull("body")) return null
        return FullBookRequest(origin + path, method, null, false)
    }
    val body = data.opt("body") as? String ?: return null
    if (body.length > maxBodyLength) return null
    val payload = runCatching { JSONObject(body) }.getOrNull() ?: return null
    val isStatementAuthoring = uri.path == "/api/operations" && payload.optJSONObject("operation")?.opt("kind") == "statement"
    return FullBookRequest(origin + path, method, body, isStatementAuthoring)
}

private fun pathHasId(uri: URI, prefix: String, suffix: String = ""): Boolean {
    val rawPath = uri.rawPath
    if (!rawPath.startsWith(prefix) || !rawPath.endsWith(suffix) ||
        rawPath.length <= prefix.length + suffix.length) return false
    val path = uri.path
    val id = path.substring(prefix.length, path.length - suffix.length)
    return id.isNotEmpty() && id != "." && id != ".." &&
        id.none { it == '/' || it == '\\' || it.isISOControl() }
}


private data class BridgeResult(val status: Int, val body: String)

private fun validId(value: Any): Boolean = when (value) {
    is String -> requestId.matches(value)
    is Int -> value >= 0
    is Long -> value in 0..9_007_199_254_740_991L
    else -> false
}

private fun postReply(reply: JavaScriptReplyProxy, id: Any, result: BridgeResult) {
    // A page can be replaced while a request is in flight.
    runCatching { reply.postMessage(JSONObject().put("id", id).put("status", result.status).put("body", result.body).toString()) }
}

private fun failure(status: Int, message: String) = BridgeResult(status, JSONObject().put("message", message).toString())

private suspend fun fetch(
    input: FullBookRequest,
    owner: String,
    getToken: suspend (String, Boolean) -> String?,
): BridgeResult {
    var result = send(input, getToken(owner, false))
    if (result.status == 401) result = send(input, getToken(owner, true))
    return result
}

private suspend fun send(input: FullBookRequest, token: String?): BridgeResult = withContext(Dispatchers.IO) {
    if (token.isNullOrBlank()) return@withContext failure(401, "앱에서 머니북에 다시 로그인해 주세요.")
    val request = Request.Builder()
        .url(input.url)
        .header("Authorization", "Bearer $token")
        .header("Accept", "application/json")
        .method(input.method, input.body?.toRequestBody(jsonMediaType))
        .build()
    bookHttp.newCall(request).execute().use { response ->
        if (response.code == 401) return@use failure(401, "앱에서 머니북에 다시 로그인해 주세요.")
        if (response.code in 300..399) return@use failure(502, "장부 서버의 연결 주소를 확인해 주세요.")
        if (response.code == 204) return@use BridgeResult(204, "")
        val body = response.body
        if (body.contentType()?.subtype?.equals("json", ignoreCase = true) == true) {
            BridgeResult(response.code, body.string())
        } else {
            failure(if (response.isSuccessful) 502 else response.code, "장부에서 읽을 수 없는 응답을 받았어요.")
        }
    }
}
