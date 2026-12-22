package work.spiritflag.moneybook.data

import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import work.spiritflag.moneybook.ui.AssetData
import work.spiritflag.moneybook.ui.AssetSummary
import work.spiritflag.moneybook.ui.CategoryChoice
import work.spiritflag.moneybook.ui.CollectionData
import work.spiritflag.moneybook.ui.CurrencyChoice
import work.spiritflag.moneybook.ui.DayData
import work.spiritflag.moneybook.ui.DetailField
import work.spiritflag.moneybook.ui.ExpenseDraft
import work.spiritflag.moneybook.ui.ExpenseOrderChoice
import work.spiritflag.moneybook.ui.ExpenseValuationChoice
import work.spiritflag.moneybook.ui.LedgerRow
import work.spiritflag.moneybook.ui.ManagementEntry
import work.spiritflag.moneybook.ui.NativeActionRow
import work.spiritflag.moneybook.ui.OperationLinkChoice
import work.spiritflag.moneybook.ui.PaymentChoice
import work.spiritflag.moneybook.ui.RecordDetail
import java.io.IOException
import java.net.URI
import java.net.URL
import java.util.UUID
import javax.net.ssl.HttpsURLConnection

internal class ApiProblem(val status: Int, message: String, val code: String? = null) : IOException(message)
internal data class SavedRecord(val id: String, val kind: String, val date: String)

internal class ExpenseTimeZonesUnavailable : Exception(
    "서버가 해외 시각을 지원할 때까지 기기에 보관해요. 서버가 업데이트되면 다시 보낼 수 있어요.",
)

internal fun JSONObject.requiresExpenseTimeZones(): Boolean {
    val details = optJSONObject("expense")?.optJSONObject("expenseDetails") ?: optJSONObject("expenseDetails")
        ?: optJSONObject("operation")?.optJSONObject("template")
        ?: return false
    return listOf("paymentTimeZone", "useTimeZone").any { key ->
        details.stringOrNull(key)?.let { it != KOREA_ZONE } == true
    }
}

internal class MoneyBookApi(
    val base: String,
    private val account: BookAccount,
    private val cache: OfflineStore? = null,
) {
    suspend fun day(owner: String, date: String, cachedOnly: Boolean = false): DayData {
        val json = get(owner, "date" to date, "offline" to "1", cachedOnly = cachedOnly, latestDay = true)
        val summary = json.getJSONObject("total")
        val presets = json.optJSONObject("operationPresets")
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
            currencies = json.objects("currencies") {
                CurrencyChoice(it.getString("id"), it.getString("name"), it.optString("unit"),
                    it.optInt("digits"), it.stringOrNull("fixedRate"))
            },
            operationPresets = presets?.keys()?.asSequence()?.mapNotNull { key ->
                presets.optJSONObject(key)?.toString()?.let { key to it }
            }?.toMap().orEmpty(),
            orderReferences = json.objects("orderReferences") {
                ExpenseOrderChoice(it.getString("id"), it.getString("title"), it.stringOrNull("time"))
            },
            valuationChoices = json.objects("valuationChoices") {
                ExpenseValuationChoice(it.getString("id"), it.getString("title"),
                    it.getString("rate"), it.getString("assetId"))
            },
            operationExpenseChoices = json.objects("expenseChoices", ::operationLink),
            operationTollChoices = json.objects("operationTollChoices", ::operationLink),
            rawAssets = json.objects("rawAssets", ::management),
            rawCards = json.objects("rawCards", ::management),
            gameCurrencies = json.objects("gameCurrencies", ::management),
        )
    }

    suspend fun asset(
        owner: String,
        id: String,
        month: String? = null,
        kind: String = "all",
        cachedOnly: Boolean = false,
    ): AssetData {
        val params = listOfNotNull("asset" to id, month?.let { "assetMonth" to it },
            ("assetKind" to kind).takeUnless { kind == "all" })
        val json = get(owner, *params.toTypedArray(), cachedOnly = cachedOnly)
        return AssetData(
            asset(json.getJSONObject("asset")), json.objects("rows", ::row), asOf = json.stringOrNull("date"),
            net = json.optJSONObject("position")?.stringOrNull("netText"),
            won = json.optJSONObject("position")?.stringOrNull("wonText"),
            opening = json.optJSONObject("opening")?.let { opening ->
                listOfNotNull(opening.stringOrNull("date"), opening.stringOrNull("text")).joinToString(" · ")
            },
            memo = json.optJSONObject("input")?.stringOrNull("memo"),
        )
    }

    suspend fun search(
        owner: String,
        query: String,
        start: String = "",
        end: String = "",
        collection: String = "all",
        cachedOnly: Boolean = false,
    ): List<LedgerRow> {
        val params = listOf("q" to query) + rangeParams(start, end) +
            listOfNotNull(("collection" to collection).takeUnless { collection == "all" })
        return get(owner, *params.toTypedArray(), cachedOnly = cachedOnly).objects("rows", ::row)
    }

    private fun rangeParams(start: String, end: String) = listOfNotNull(
        ("start" to start).takeUnless { start.isBlank() },
        ("end" to end).takeUnless { end.isBlank() },
    )

    suspend fun record(owner: String, id: String, kind: String, cachedOnly: Boolean = false): RecordDetail {
        val json = get(owner, "record" to id, "kind" to kind, cachedOnly = cachedOnly).getJSONObject("record")
        val summary = row(json)
        val revision = if (json.isNull("revision")) null else json.getInt("revision")
        val operation = json.optJSONObject("operation")
        val statement = json.optJSONObject("statement")
        val draft = when {
            operation != null && revision != null -> ExpenseDraft(
                id = summary.id, title = summary.title, date = operation.optString("date", summary.date.orEmpty()),
                revision = revision, kind = "operation", operationJson = operation.toString(),
            )
            statement?.optBoolean("verified") == true && revision != null -> ExpenseDraft(
                id = summary.id, title = summary.title, date = summary.date.orEmpty(),
                revision = revision, kind = "statement-payment", operationJson = statement.toString(),
            )
            else -> json.optJSONObject("draft")?.toDraft()
        }
        return RecordDetail(
            summary,
            json.objects("details") { DetailField(it.getString("label"), it.getString("value")) },
            draft,
            revision = revision,
            actions = json.optJSONObject("loan")?.let { loan ->
                json.objects("loanSchedule") { schedule ->
                    loanPaymentAction(loan, schedule, schedule.getJSONObject("row"), "recordedExpense",
                        summary.date.orEmpty())
                }.filterNotNull()
            }.orEmpty(),
        )
    }

    suspend fun collection(owner: String, section: String, selectedDate: String, cachedOnly: Boolean = false): CollectionData {
        val month = selectedDate.take(7)
        if (section.startsWith("card/")) {
            val parts = section.split('/', limit = 4)
            val id = parts[1]
            val start = parts.getOrNull(2).orEmpty()
            val end = parts.getOrNull(3).orEmpty()
            val params = listOf("card" to id) + rangeParams(start, end)
            val card = get(owner, *params.toTypedArray(), cachedOnly = cachedOnly)
            return CollectionData(card.getString("title"), card.objects("rows", ::row),
                cardId = id, start = start, end = end)
        }
        val json = when (section) {
            "month" -> get(owner, "month" to month, cachedOnly = cachedOnly)
            "loan-payments" -> get(owner, "loanPayments" to month, cachedOnly = cachedOnly)
            "recurring" -> get(owner, "section" to section, "month" to month, cachedOnly = cachedOnly)
            else -> get(owner, "section" to section, cachedOnly = cachedOnly)
        }
        val title = when (section) {
            "month" -> month.replace("-", "년 ") + "월 소비"
            "cards" -> "카드"
            "loans" -> "대출"
            "loan-payments" -> month + " 원리금 납입"
            "settlements" -> "정산"
            "transport" -> "교통"
            "templates" -> "템플릿"
            "recurring" -> month + " 반복 거래"
            "trash" -> "휴지통"
            "review" -> "정리할 일"
            else -> "내역"
        }
        val total = json.optJSONObject("total")
        val rows = when (section) {
            "loan-payments" -> json.objects("rows") { payment ->
                val loan = payment.getJSONObject("loan")
                val schedule = payment.getJSONObject("schedule")
                val history = payment.optJSONObject("payment")
                LedgerRow(loan.getString("id"), loan.getString("name"),
                    schedule.stringOrNull("dueDate").orEmpty() + if (history == null) "  ·  납입 예정" else "  ·  납입 완료",
                    won(history?.optLong("total") ?: schedule.optLong("total")), "neutral", "loan")
            }
            else -> json.objects("rows", ::row)
        }
        val actions = when (section) {
            "loan-payments" -> json.objects("rows") { payment ->
                loanPaymentAction(payment.getJSONObject("loan"), payment, payment.getJSONObject("schedule"),
                    "existing", selectedDate)
            }.filterNotNull()
            "recurring" -> json.objects("rows") { entry ->
                listOfNotNull(
                    entry.optJSONObject("draft")?.toDraft()?.let { draft ->
                        NativeActionRow(draft.title + " · 이번 달 입력", draft.date, draft)
                    },
                    recurringEndAction(entry),
                )
            }.flatten()
            "review" -> json.objects("drafts") { entry ->
                val draft = entry.toDraft()
                require(draft.draftRevision != null && draft.revision == null && draft.kind == "expense")
                val issue = entry.optJSONArray("issues")?.optString(0).orEmpty()
                NativeActionRow(draft.title.ifBlank { "거래명 미확인" }, issue, draft)
            }
            "trash" -> json.objects("entries") { restoreAction(it, selectedDate) }.filterNotNull()
            else -> emptyList()
        }
        return CollectionData(json.optString("title", title), rows,
            total?.stringOrNull("text"), total?.optInt("pending") ?: 0, actions)
    }

    private fun loanPaymentAction(
        loan: JSONObject,
        entry: JSONObject,
        schedule: JSONObject,
        existingKey: String,
        selectedDate: String,
    ): NativeActionRow? {
        val existing = entry.optJSONObject(existingKey)
        if (existing == null && entry.optJSONObject("payment") != null) return null
        val name = loan.getString("name")
        val dueDate = schedule.stringOrNull("dueDate") ?: selectedDate
        if (dueDate.isBlank()) return null
        val date = existing?.stringOrNull("paymentDate") ?: dueDate
        val breakdown = entry.optJSONObject("payment") ?: schedule
        val payment = JSONObject()
            .put("loanId", loan.getString("id"))
            .put("scheduleKey", entry.getString("key"))
            .put("scheduleBasis", entry.getString("basis"))
            .put("date", date)
            .put("time", existing?.stringOrNull("time") ?: JSONObject.NULL)
            .put("assetId", existing?.stringOrNull("assetId").orEmpty())
            .put("principal", breakdown.optLong("principal"))
            .put("interest", breakdown.optLong("interest"))
            .put("fee", breakdown.optLong("fee"))
            .put("memo", existing?.optString("memo").orEmpty())
        val draft = ExpenseDraft(
            id = existing?.getString("id") ?: UUID.randomUUID().toString(),
            title = name, date = date, revision = existing?.getInt("revision"),
            kind = "loan-payment", operationJson = payment.toString(),
        )
        val verb = if (existing == null) "납입 기록" else "납입 수정"
        return NativeActionRow("$name · $verb", "$dueDate · " + won(breakdown.optLong("total")), draft)
    }

    private fun recurringEndAction(entry: JSONObject): NativeActionRow? {
        val seriesId = entry.stringOrNull("seriesId") ?: return null
        if (entry.optBoolean("ended")) return null
        val name = entry.getString("title")
        val month = entry.getString("month")
        val data = JSONObject().put("seriesId", seriesId).put("month", month)
        return NativeActionRow("$name · 반복 종료", "$month 기준", ExpenseDraft(
            id = UUID.randomUUID().toString(), title = name, date = "$month-01",
            kind = "recurring-end", operationJson = data.toString(),
        ))
    }

    private fun restoreAction(entry: JSONObject, selectedDate: String): NativeActionRow? {
        val expenses = entry.objects("expenses") { it to "expense" }
        val operations = entry.objects("operations") { it to "operation" }
        val all = expenses + operations
        val first = all.firstOrNull()?.first ?: return null
        val title = first.stringOrNull("title") ?: "삭제한 거래"
        val expected = JSONArray()
        all.forEach { (record, kind) ->
            expected.put(JSONObject().put("id", record.getString("id"))
                .put("revision", record.getInt("revision")).put("kind", kind))
        }
        return NativeActionRow(title, "삭제일 " + entry.optString("deletedAt").take(10), ExpenseDraft(
            id = entry.getString("id"), title = title, date = selectedDate,
            kind = "restore", operationJson = JSONObject().put("expected", expected).toString(),
        ))
    }

    private fun won(amount: Long) = String.format(java.util.Locale.KOREA, "%,d원", amount)

    fun prepareSave(draft: ExpenseDraft, normalizeTimes: Boolean = true, allowDuplicate: Boolean = false): String {
        val body = if (draft.operationJson != null) {
            val data = JSONObject(draft.operationJson)
            JSONObject().put("kind", draft.kind).put("id", draft.id).apply {
                draft.revision?.let { put("revision", it) }
                when (draft.kind) {
                    "statement-payment" -> put("payment", data.opt("payment") ?: JSONObject.NULL)
                    "asset", "card", "currency" -> put(draft.kind, data)
                    "asset-visibility" -> put("hidden", data.getBoolean("hidden"))
                    "asset-order" -> put("ids", data.getJSONArray("ids")).put("expectedIds", data.getJSONArray("expectedIds"))
                    "loan-payment" -> {
                        listOf("principal", "interest", "fee").forEach { key ->
                            data.optString(key).toLongOrNull()?.let { data.put(key, it) }
                        }
                        put("payment", data)
                    }
                    "template-copy" -> put("sourceId", data.getString("sourceId"))
                        .put("sourceRevision", data.getInt("sourceRevision"))
                        .put("title", data.getString("title")).put("date", data.getString("date"))
                    "recurring-end" -> put("seriesId", data.getString("seriesId")).put("month", data.getString("month"))
                    "restore" -> put("expected", data.getJSONArray("expected"))
                    else -> put("operation", data)
                }
            }
        } else draft.toJson().apply {
            if (draft.revision == null) remove("revision")
            if (draft.time.isNullOrBlank()) put("time", JSONObject.NULL)
            if (draft.toAssetId.isNullOrBlank()) remove("toAssetId")
            if (draft.received.isNullOrBlank()) remove("received")
            if (draft.currency.isNullOrBlank()) remove("currency")
            if (draft.receipt == null) remove("receipt")
            if (draft.expenseDetails == null) remove("expenseDetails")
            remove("paymentName")
            remove("operationJson")
            remove("paymentLocked")
            remove("installmentLocked")
            optJSONObject("expenseDetails")?.let { details ->
                details.stringOrNull("installmentMonths")?.toIntOrNull()?.let { details.put("installmentMonths", it) }
            }
            optJSONObject("receipt")?.let { receipt ->
                receipt.objects("items") { item ->
                    item.stringOrNull("quantity")?.toIntOrNull()?.let { item.put("quantity", it) }
                }
            }
        }
        if (normalizeTimes) {
            body.normalizeDraftTimes()
            draft.expenseTimeProblem()?.let { throw QueueProblem(it) }
        }
        if (draft.draftRevision != null) {
            if (draft.kind != "expense" || draft.revision != null || draft.operationJson != null || draft.date.isBlank()) {
                throw QueueProblem("지출 초안의 날짜와 입력 내용을 확인해 주세요.")
            }
            body.remove("draftRevision")
            // Distinct kind prevents older servers from silently creating an unrelated expense.
            return JSONObject().put("kind", "finalize-expense-draft")
                .put("id", draft.id).put("draftRevision", draft.draftRevision)
                .put("expense", body).apply { if (allowDuplicate) put("allowDuplicate", true) }
                .toString()
        }
        return body.toString()
    }

    suspend fun saveFrozen(owner: String, payload: String, method: String = "POST", fallbackDate: String = ""): SavedRecord {
        // Older servers silently strip unknown fields. Check live capabilities, never a cached projection.
        if (method == "POST" && JSONObject(payload).requiresExpenseTimeZones() &&
            request(owner, target()).opt("expenseTimeZones") != true
        ) throw ExpenseTimeZonesUnavailable()
        val json = request(owner, target(), payload, method)
        return SavedRecord(json.getString("id"), json.getString("kind"), json.optString("date", fallbackDate))
    }

    suspend fun save(owner: String, draft: ExpenseDraft): SavedRecord =
        saveFrozen(owner, prepareSave(draft), fallbackDate = draft.date)

    suspend fun trash(owner: String, record: RecordDetail) {
        val revision = record.revision ?: throw ApiProblem(400, "거래를 다시 열어 주세요.")
        saveFrozen(owner, JSONObject().put("id", record.row.id).put("kind", record.row.kind).put("revision", revision)
            .toString(), method = "DELETE", fallbackDate = record.row.date.orEmpty())
    }

    private suspend fun get(
        owner: String,
        vararg params: Pair<String, String>,
        cachedOnly: Boolean = false,
        latestDay: Boolean = false,
    ): JSONObject = withContext(Dispatchers.IO) {
        val url = target(*params)
        if (cachedOnly) {
            return@withContext cache?.readProjection(base, owner, url)
                ?: (if (latestDay) cache?.readProjection(base, owner, "latest-day") else null)
                ?: throw ApiProblem(503, "이 화면은 연결된 상태에서 한 번 열어야 오프라인에서 볼 수 있어요.")
        }
        val json = request(owner, url)
        ensureActive()
        runCatching {
            cache?.writeProjection(base, owner, url, json)
            if (latestDay) {
                json.objects("offlineRecords") { item ->
                    val id = item.getString("id")
                    val kind = item.getString("kind")
                    val detailUrl = target("record" to id, "kind" to kind)
                    cache?.writeProjection(base, owner, detailUrl, JSONObject().put("record", item.getJSONObject("record")))
                }
            }
        }
        json
    }

    private fun target(vararg params: Pair<String, String>): String =
        Uri.parse("$base/api/mobile").buildUpon().apply {
            params.forEach { (key, value) -> appendQueryParameter(key, value) }
        }.build().toString()

    private suspend fun request(
        owner: String,
        target: String,
        body: String? = null,
        method: String = if (body == null) "GET" else "POST",
    ): JSONObject = withContext(Dispatchers.IO) {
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
                    val bytes = body.toByteArray(Charsets.UTF_8)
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
                val stream = if (ok) connection.inputStream else connection.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val json = if (connection.contentType.orEmpty().contains("application/json", ignoreCase = true)) {
                    runCatching { JSONObject(text) }.getOrNull()
                } else null
                if (ok && json != null) return json
                val message = json?.stringOrNull("message") ?: when (status) {
                    401 -> "같은 계정으로 다시 로그인해 주세요."
                    403 -> "이 서버에서 장부를 열 수 없어요."
                    404 -> "이 서버에 모바일 장부가 준비되지 않았어요."
                    else -> "장부 응답을 읽지 못했어요. 잠시 후 다시 시도해 주세요."
                }
                throw ApiProblem(if (ok) 502 else status, message, json?.stringOrNull("code"))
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

private fun management(json: JSONObject) = ManagementEntry(
    id = json.optString("id", json.optString("code")), name = json.getString("name"), raw = json.toString(),
)

private fun operationLink(json: JSONObject) = OperationLinkChoice(
    id = json.getString("id"),
    title = json.optString("title", json.optString("name")),
    date = json.optString("date"),
    revision = if (json.isNull("revision")) null else json.getInt("revision"),
    paymentKind = json.optString("paymentKind"),
    category = json.optString("category"),
    shared = json.optBoolean("shared"),
    items = json.objects("items") { it.getString("id") to it.getString("name") },
)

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

internal fun <T> JSONObject.objects(key: String, map: (JSONObject) -> T): List<T> {
    val array = optJSONArray(key) ?: return emptyList()
    return List(array.length()) { map(array.getJSONObject(it)) }
}
