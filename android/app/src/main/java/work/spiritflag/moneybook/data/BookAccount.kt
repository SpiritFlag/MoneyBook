package work.spiritflag.moneybook.data

import android.util.Base64
import com.clerk.api.Clerk
import com.clerk.api.hostedauth.HostedAuthCancellationException
import com.clerk.api.network.serialization.ClerkResult
import com.clerk.api.session.GetTokenOptions
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.io.IOException

internal class AccountProblem(message: String) : Exception(message)

internal data class BookProfile(val owner: String, val imageUrl: String) {
    fun imageFor(activeOwner: String?): String? = imageUrl.takeIf { owner == activeOwner }
}

internal class BookAccount(override val configured: Boolean) : ControllerAccount {
    override val profile = if (configured) Clerk.userFlow.map { user ->
        user?.imageUrl?.takeIf { it.startsWith("https://", ignoreCase = true) }
            ?.let { BookProfile(user.id, it) }
    }.distinctUntilChanged() else flowOf(null)

    override val owners = if (configured) Clerk.userFlow.map { it?.id }.distinctUntilChanged() else flowOf(null)
    override val owner: String? get() = if (configured) Clerk.user?.id else null

    override suspend fun signIn() {
        if (!configured) throw AccountProblem("앱에 장부 서버 주소와 Clerk 로그인을 설정해 주세요.")
        if (!ready()) throw AccountProblem("로그인 준비가 늦어지고 있어요. 연결을 확인해 주세요.")
        when (val result = Clerk.auth.startHostedAuth()) {
            is ClerkResult.Success -> {
                if (result.value.id != Clerk.session?.id || owner == null) {
                    throw AccountProblem("계정 세션을 열지 못했어요. 다시 시도해 주세요.")
                }
            }
            is ClerkResult.Failure -> {
                if (result.throwable is HostedAuthCancellationException) {
                    throw AccountProblem("브라우저 로그인 화면을 닫았어요.")
                }
                val code = result.error?.errors?.firstOrNull()?.code
                    ?.takeIf { it.matches(Regex("[a-zA-Z0-9_-]{1,80}")) }
                if (code == "resource_missmatch") {
                    throw AccountProblem("이 Android 앱의 로그인 주소를 Clerk에 등록해야 해요.")
                }
                val hint = code?.let { " ($it)" }.orEmpty()
                throw AccountProblem("로그인을 완료하지 못했어요.$hint")
            }
        }
    }

    override suspend fun signOut() {
        if (!ready()) return
        if (Clerk.auth.signOut() is ClerkResult.Failure) {
            throw AccountProblem("로그아웃을 완료하지 못했어요. 연결을 확인해 주세요.")
        }
    }

    suspend fun token(expectedOwner: String, refresh: Boolean): String? {
        if (owner != expectedOwner) return null
        val session = Clerk.session?.id ?: return null
        val token = when (val result = Clerk.auth.getToken(GetTokenOptions(skipCache = refresh))) {
            is ClerkResult.Success -> result.value
            is ClerkResult.Failure -> {
                val status = result.code ?: 0
                if (result.throwable is IOException || status == 429 || status >= 500) {
                    throw IOException("Could not reach Clerk")
                }
                return null
            }
        }
        if (owner != expectedOwner || Clerk.session?.id != session) return null
        val subject = runCatching {
            val claims = Base64.decode(token.split('.')[1], Base64.URL_SAFE)
            JSONObject(claims.toString(Charsets.UTF_8)).getString("sub")
        }.getOrNull()
        return token.takeIf { subject == expectedOwner }
    }

    private suspend fun ready(): Boolean =
        configured && withTimeoutOrNull(15_000L) { Clerk.isInitialized.first { it } } == true
}
