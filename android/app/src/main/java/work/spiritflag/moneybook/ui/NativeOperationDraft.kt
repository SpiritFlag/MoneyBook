package work.spiritflag.moneybook.ui

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal val nativeOperationNames = linkedMapOf(
    "income" to "수입·입금",
    "transfer" to "자산 이동·충전",
    "recovery" to "분담금 회수",
    "insurance" to "보험금 회수",
    "transit" to "대중교통",
    "toll" to "하이패스 이용",
    "toll-payment" to "하이패스 출금",
    "cancel" to "카드 매출취소",
)

internal fun nativeOperationDraft(kind: String, date: String, preset: String? = null): ExpenseDraft {
    val title = nativeOperationNames.getValue(kind)
    val input = preset?.let(::JSONObject) ?: JSONObject()
        .put("kind", kind).put("title", title).put("incomeCategory", "other")
        .put("time", JSONObject.NULL).put("currency", "KRW").put("amount", "0")
        .put("assetId", "").put("sourceId", "").put("parentId", "").put("memo", "")
        .put("rows", JSONArray()).put("allocations", JSONArray()).put("card", "")
        .put("selected", JSONArray()).put("deferred", JSONArray()).put("fee", "0")
        .put("feeChecked", false).put("verified", false).put("payment", JSONObject.NULL)
        .put("cancelRoute", "exclude").put("template", JSONObject.NULL)
    input.put("date", date).put("month", date.take(7)).put("start", date.take(7) + "-01").put("end", date)
    if (kind == "transit" && input.optJSONArray("journey") == null) {
        input.put("journey", JSONArray().put(newJourneyLeg()))
    }
    if (kind in setOf("transfer", "toll") && (input.optJSONArray("rows")?.length() ?: 0) == 0) {
        input.put("rows", JSONArray().put(newOperationRow(date)))
    }
    if (kind == "cancel" && !input.has("cancelScope")) input.put("cancelScope", "full")
    return ExpenseDraft(UUID.randomUUID().toString(), title = title, date = date,
        kind = "operation", operationJson = input.toString())
}

internal fun newOperationRow(date: String): JSONObject = JSONObject()
    .put("id", UUID.randomUUID().toString()).put("name", "").put("date", date)
    .put("time", JSONObject.NULL).put("fromId", "").put("toId", "").put("amount", "")
    .put("received", "").put("baseAmount", "").put("discount", "0").put("baseReceived", "")
    .put("bonus", "0").put("rate", "").put("action", "board").put("route", "")

internal fun newOperationAllocation(): JSONObject = JSONObject()
    .put("targetId", "").put("itemId", "").put("amount", "").put("deductible", "0")

internal fun newJourneyVehicle(): JSONObject = JSONObject().put("group", "수도권 전철")
    .put("route", "2호선").put("number", "").put("municipality", "")

internal fun newJourneyTap(): JSONObject = JSONObject().put("place", "").put("time", JSONObject.NULL)
    .put("base", "").put("distance", "").put("special", "").put("cause", "")

internal fun newJourneyLeg(): JSONObject = JSONObject().put("id", UUID.randomUUID().toString())
    .put("vehicle", newJourneyVehicle()).put("board", newJourneyTap()).put("alight", newJourneyTap())
    .put("transfers", JSONArray())

internal fun newJourneyTransfer(): JSONObject = JSONObject().put("id", UUID.randomUUID().toString())
    .put("vehicle", newJourneyVehicle()).put("tap", newJourneyTap()).put("gatePassed", false)

internal fun newRecordPayment(date: String, amount: String = ""): JSONObject =
    JSONObject().put("assetId", "").put("date", date).put("time", JSONObject.NULL).put("amount", amount)

internal fun JSONArray.entries(): List<JSONObject> = List(length()) { getJSONObject(it) }

internal fun JSONObject.updateRows(key: String, change: (List<JSONObject>) -> List<JSONObject>) {
    put(key, JSONArray(change(optJSONArray(key)?.entries().orEmpty())))
}

internal fun JSONObject.updateRow(key: String, index: Int, value: JSONObject) {
    updateRows(key) { rows -> rows.mapIndexed { at, row -> if (at == index) value else row } }
}
