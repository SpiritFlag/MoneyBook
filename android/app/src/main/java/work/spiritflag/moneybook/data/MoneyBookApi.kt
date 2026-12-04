package work.spiritflag.moneybook.data

import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import work.spiritflag.moneybook.ui.AssetData
import work.spiritflag.moneybook.ui.AssetSummary
import work.spiritflag.moneybook.ui.CategoryChoice
import work.spiritflag.moneybook.ui.CollectionData
import work.spiritflag.moneybook.ui.DayData
import work.spiritflag.moneybook.ui.DetailField
import work.spiritflag.moneybook.ui.ExpenseDraft
import work.spiritflag.moneybook.ui.LedgerRow
import work.spiritflag.moneybook.ui.PaymentChoice
import work.spiritflag.moneybook.ui.RecordDetail
import java.io.IOException
import java.net.URI
import java.net.URL
import javax.net.ssl.HttpsURLConnection

internal class ApiProblem(val status: Int, message: String) : IOException(message)
internal data class SavedRecord(val id: String, val kind: String, val date: String)

internal class MoneyBookApi(val base: String, private val account: BookAccount) {
    suspend fun day(owner: String, date: String): DayData {
        val json = get(owner, "date" to date)
        val summary = json.getJSONObject("total")
        return DayData(
            date = json.getString("date"),
            total = summary.getString("text"),
            pending = summary.optInt("pending"),
            rows = json.objects("rows", ::row),
            assets = json.objects("assets", ::asset),
            choices = json.objects("choices") {
                PaymentChoice(it.getString("id"), it.getString("name"), it.getString("kind"),
                    it.getString("currency"), it.stringOrNull("assetId"))
            },
            categories = json.objects("categories", ::category),
            today = json.optString("today", date),
            assetDate = json.optString("assetDate", date),
            incomeCategories = json.objects("incomeCategories", ::category),
            flows = json.objects("flows", ::row),
        )
    }

    suspend fun asset(owner: String, id: String): AssetData {
        val json = get(owner, "asset" to id)
        return AssetData(asset(json.getJSONObject("asset")), json.objects("rows", ::row))
    }

    suspend fun search(owner: String, query: String): List<LedgerRow> =
        get(owner, "q" to query).objects("rows", ::row)

    suspend fun record(owner: String, id: String, kind: String): RecordDetail {
        val json = get(owner, "record" to id, "kind" to kind).getJSONObject("record")
        return RecordDetail(
            row(json),
            json.objects("details") { DetailField(it.getString("label"), it.getString("value")) },
            json.optJSONObject("draft")?.toDraft(),
            revision = if (json.isNull("revision")) null else json.getInt("revision"),
        )
    }

    suspend fun collection(owner: String, section: String, selectedDate: String): CollectionData {
        val month = selectedDate.take(7)
        val json = if (section == "month") get(owner, "month" to month) else get(owner, "section" to section)
        val title = when (section) {
            "month" -> month.replace("-", "년 ") + "월 소비"
            "cards" -> "카드"
            "loans" -> "대출"
            "settlements" -> "정산"
            "transport" -> "교통"
            else -> "내역"
        }
        val total = json.optJSONObject("total")
        return CollectionData(json.optString("title", title), json.objects("rows", ::row),
            total?.stringOrNull("text"), total?.optInt("pending") ?: 0)
    }

    suspend fun save(owner: String, draft: ExpenseDraft): SavedRecord {
        val body = draft.toJson().apply {
            if (draft.revision == null) remove("revision")
            if (draft.time.isNullOrBlank()) put("time", JSONObject.NULL)
            if (draft.toAssetId.isNullOrBlank()) remove("toAssetId")
            if (draft.received.isNullOrBlank()) remove("received")
            if (draft.currency.isNullOrBlank()) remove("currency")
            remove("paymentName")
        }
        val json = request(owner, body = body)
        return SavedRecord(json.getString("id"), json.getString("kind"), json.getString("date"))
    }

    suspend fun trash(owner: String, record: RecordDetail) {
        val revision = record.revision ?: throw ApiProblem(400, "거래를 다시 열어 주세요.")
        request(owner, method = "DELETE", body = JSONObject()
            .put("id", record.row.id).put("kind", record.row.kind).put("revision", revision))
    }

    private suspend fun get(owner: String, vararg params: Pair<String, String>): JSONObject =
        request(owner, params = params)

    private suspend fun request(
        owner: String,
        params: Array<out Pair<String, String>> = emptyArray(),
        body: JSONObject? = null,
        method: String = if (body == null) "GET" else "POST",
    ): JSONObject = withContext(Dispatchers.IO) {
        val target = Uri.parse("$base/api/mobile").buildUpon().apply {
            params.forEach { (key, value) -> appendQueryParameter(key, value) }
        }.build().toString()

        suspend fun send(refresh: Boolean): JSONObject {
            val token = account.token(owner, refresh)
                ?: throw ApiProblem(401, "같은 계정으로 다시 로그인해 주세요.")
            if (account.owner != owner) throw ApiProblem(401, "다시 로그인해 주세요.")
            val connection = URL(target).openConnection() as HttpsURLConnection
            try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 15_000
                connection.readTimeout = 20_000
                connection.setRequestProperty("Authorization", "Bearer $token")
                connection.setRequestProperty("Accept", "application/json")
                if (body != null) {
                    val bytes = body.toString().toByteArray(Charsets.UTF_8)
                    connection.requestMethod = method
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    connection.setFixedLengthStreamingMode(bytes.size)
                    connection.outputStream.use { it.write(bytes) }
                }
                val status = connection.responseCode
                if (status == 401 && !refresh) return send(true)
                val redirectHost = connection.getHeaderField("Location")?.let { Uri.parse(it).host }
                if (status in 300..399 && redirectHost == "vercel.com") {
                    throw ApiProblem(403, "개발 서버가 Vercel 로그인으로 보호되어 있어요.")
                }
                val ok = status in 200..299
                val contentType = connection.contentType.orEmpty()
                val stream = if (ok) connection.inputStream else connection.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val json = if (contentType.contains("application/json", ignoreCase = true)) {
                    runCatching { JSONObject(text) }.getOrNull()
                } else null
                if (ok && json != null) return json
                val message = json?.stringOrNull("message") ?: when (status) {
                    401 -> "같은 계정으로 다시 로그인해 주세요."
                    403 -> "이 서버에서 장부를 열 수 없어요."
                    404 -> "이 서버에 모바일 장부가 준비되지 않았어요."
                    else -> "장부 응답을 읽지 못했어요. 잠시 후 다시 시도해 주세요."
                }
                throw ApiProblem(if (ok) 502 else status, message)
            } finally {
                connection.disconnect()
            }
        }
        send(false)
    }

    companion object {
        fun baseUrl(value: String): String? = runCatching {
            val uri = URI(value.trim().trimEnd('/'))
            require(uri.scheme.equals("https", true) && !uri.host.isNullOrBlank())
            require(uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null && uri.rawPath.isNullOrEmpty())
            uri.toString()
        }.getOrNull()
    }
}

private fun category(json: JSONObject) = CategoryChoice(json.getString("id"), json.getString("name"))

private fun row(json: JSONObject) = LedgerRow(
    id = json.getString("id"),
    title = json.getString("title"),
    subtitle = json.optString("subtitle"),
    amount = json.optString("amount"),
    tone = json.optString("tone", "neutral"),
    kind = json.optString("kind", "operation"),
    after = json.stringOrNull("after"),
    before = json.stringOrNull("before"),
    date = json.stringOrNull("date"),
    category = json.stringOrNull("category"),
)

private fun asset(json: JSONObject) = AssetSummary(
    id = json.getString("id"),
    name = json.getString("name"),
    unit = json.getString("unit"),
    balance = json.getString("balance"),
    minor = json.stringOrNull("minor")?.toLongOrNull(),
    precision = json.optInt("precision"),
    kind = json.getString("kind"),
)

private fun <T> JSONObject.objects(key: String, map: (JSONObject) -> T): List<T> {
    val array = optJSONArray(key) ?: return emptyList()
    return List(array.length()) { map(array.getJSONObject(it)) }
}
