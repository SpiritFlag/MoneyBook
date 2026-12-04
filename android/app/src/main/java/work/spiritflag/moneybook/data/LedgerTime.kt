package work.spiritflag.moneybook.data

import org.json.JSONObject

private val compactTime = Regex("[0-9]{4}([0-9]{2})?")
private val clockTime = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?")

internal fun canonicalLedgerTime(input: String, allowSeconds: Boolean = false): String? {
    val trimmed = input.trim()
    val canonical = if (compactTime.matches(trimmed)) trimmed.chunked(2).joinToString(":") else trimmed
    return canonical.takeIf { clockTime.matches(it) && (allowSeconds || it.length == 5) }
}

internal fun ledgerTimeHint(allowSeconds: Boolean) = if (allowSeconds) {
    "시각을 1704처럼 네 자리로 입력해 주세요. 초까지 입력할 때는 170405처럼 여섯 자리를 써요."
} else {
    "시각을 1704처럼 네 자리로 입력해 주세요."
}

internal fun JSONObject.normalizeDraftTimes() {
    normalizeTime("time")
    optJSONObject("expenseDetails")?.normalizeExpenseTimes()
    optJSONObject("payment")?.normalizeTime("time", allowSeconds = optString("kind") == "statement-payment")
    optJSONObject("operation")?.let { operation ->
        operation.normalizeTime("time", allowSeconds = true)
        operation.optJSONObject("payment")?.normalizeTime("time", allowSeconds = true)
        operation.optJSONObject("transitFunding")?.normalizeTime("time", allowSeconds = true)
        operation.objects("rows") { it.normalizeTime("time", allowSeconds = true) }
        operation.objects("journey") { leg ->
            leg.optJSONObject("board")?.normalizeTime("time", allowSeconds = true)
            leg.optJSONObject("alight")?.normalizeTime("time", allowSeconds = true)
            leg.objects("transfers") { it.optJSONObject("tap")?.normalizeTime("time", allowSeconds = true) }
        }
        operation.optJSONObject("template")?.let { template ->
            template.normalizeTime("time")
            template.normalizeExpenseTimes()
        }
    }
}

private fun JSONObject.normalizeExpenseTimes() {
    normalizeTime("useTime")
    optJSONObject("topup")?.normalizeTime("time")
}

private fun JSONObject.normalizeTime(key: String, allowSeconds: Boolean = false) {
    val input = stringOrNull(key)?.trim() ?: return
    if (input.isEmpty()) {
        put(key, JSONObject.NULL)
        return
    }
    val canonical = canonicalLedgerTime(input, allowSeconds) ?: throw QueueProblem(ledgerTimeHint(allowSeconds))
    put(key, canonical)
}
