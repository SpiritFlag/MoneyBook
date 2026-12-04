package work.spiritflag.moneybook.ui

import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

@Composable
internal fun MovementRows(
    value: JSONObject, day: DayData?, toll: Boolean, enabled: Boolean, change: (JSONObject.() -> Unit) -> Unit,
) {
    val from = day?.choices.orEmpty().filter { it.id.startsWith("asset:") || it.id.startsWith("card:") }
    val assets = day?.assets.orEmpty().map { it.id to it.name }
    value.optJSONArray("rows")?.entries().orEmpty().forEachIndexed { index, row ->
        fun edit(update: JSONObject.() -> Unit) {
            change { updateRow("rows", index, JSONObject(row.toString()).apply(update)) }
        }
        var exchange by rememberSaveable(row.optString("id")) {
            mutableStateOf(row.optString("baseAmount").isNotBlank() || !row.isNull("discounts") ||
                row.optString("discount", "0") != "0" || row.optString("baseReceived").isNotBlank())
        }
        val title = if (toll) "이용 항목 " else "이동 단계 "
        OperationSection(title + (index + 1)) {
            if (toll) {
                OperationField("기관 또는 장소", row.optString("name"), enabled = enabled) { edit { put("name", it) } }
                OperationField("경로 (선택)", row.optString("route"), enabled = enabled) { edit { put("route", it) } }
            } else {
                OperationField("단계 이름 (선택)", row.optString("name"), enabled = enabled) { edit { put("name", it) } }
                val source = when {
                    !row.isNull("cardId") -> "card:" + row.optString("cardId")
                    !row.isNull("debitCardId") -> "card:" + row.optString("debitCardId")
                    row.optString("fromId").isNotBlank() -> "asset:" + row.optString("fromId")
                    else -> ""
                }
                OperationSelect("출발 자산·카드", source, from.map { it.id to it.name }, enabled) { id ->
                    val choice = from.firstOrNull { it.id == id }
                    edit {
                        put("fromId", choice?.assetId.orEmpty())
                        remove("cardId")
                        remove("debitCardId")
                        if (choice?.kind == "card") put("cardId", id.removePrefix("card:"))
                        if (choice?.kind == "debit") put("debitCardId", id.removePrefix("card:"))
                    }
                }
                OperationSelect("도착 자산", row.optString("toId"), assets, enabled) { edit { put("toId", it) } }
            }
            OperationField(if (toll) "운임" else "실제 출금액", row.optString("amount"), numeric = true, enabled = enabled) { amount ->
                edit {
                    if (!toll && (optString("received").isBlank() || optString("received") == optString("amount"))) put("received", amount)
                    put("amount", amount)
                }
            }
            if (!toll) OperationField("수령량", row.optString("received"), numeric = true, enabled = enabled) { edit { put("received", it) } }
            OperationField("날짜", row.optString("date"), enabled = enabled) { edit { put("date", it) } }
            NativeTimeField("시각 (선택)", row.text("time").ifBlank { null }, enabled, allowSeconds = true) {
                edit { putNullable("time", it.orEmpty()) }
            }
            if (!toll) {
                TextButton(onClick = { exchange = !exchange }) { Text(if (exchange) "환전·할인 접기" else "환전·할인") }
                if (exchange) {
                    OperationField("기준 출금액", row.optString("baseAmount"), numeric = true, enabled = enabled) { edit { put("baseAmount", it) } }
                    OperationField("기본 수령량", row.optString("baseReceived"), numeric = true, enabled = enabled) { edit { put("baseReceived", it) } }
                    OperationField("보너스", row.optString("bonus"), numeric = true, enabled = enabled) { edit { put("bonus", it) } }
                    OperationField("평가 환율", row.optString("rate"), numeric = true, enabled = enabled) { edit { put("rate", it) } }
                    val discounts = row.optJSONArray("discounts")?.entries() ?: if (row.optString("discount", "0") !in setOf("", "0")) {
                        listOf(JSONObject().put("id", row.optString("id") + "-discount").put("name", "포인트·쿠폰 할인")
                            .put("amount", row.optString("discount")))
                    } else emptyList()
                    discounts.forEachIndexed { number, discount ->
                        fun changeDiscount(key: String, text: String) {
                            edit { put("discounts", JSONArray(discounts.mapIndexed { itemIndex, item ->
                                if (itemIndex == number) JSONObject(item.toString()).put(key, text) else item
                            })) }
                        }
                        OperationField("할인 이름", discount.optString("name"), enabled = enabled) { changeDiscount("name", it) }
                        OperationField("할인액", discount.optString("amount"), numeric = true, enabled = enabled) { changeDiscount("amount", it) }
                        TextButton(
                            onClick = { edit { put("discounts", JSONArray(discounts.filterIndexed { itemIndex, _ -> itemIndex != number })) } },
                            enabled = enabled,
                        ) { Text("할인 삭제") }
                    }
                    TextButton(onClick = {
                        edit { put("discounts", JSONArray(discounts + JSONObject().put("id", UUID.randomUUID().toString())
                            .put("name", "").put("amount", ""))) }
                    }, enabled = enabled) { Text("할인 추가") }
                }
            }
            TextButton(onClick = { change { updateRows("rows") { rows -> rows.filterIndexed { at, _ -> at != index } } } },
                enabled = enabled) { Text("항목 삭제") }
        }
    }
    TextButton(onClick = { change { updateRows("rows") { it + newOperationRow(optString("date")) } } },
        enabled = enabled) { Text(if (toll) "이용 항목 추가" else "이동 단계 추가") }
}

@Composable
internal fun JourneyFields(value: JSONObject, assets: List<Pair<String, String>>, enabled: Boolean, change: (JSONObject.() -> Unit) -> Unit) {
    value.optJSONArray("journey")?.entries().orEmpty().forEachIndexed { index, leg ->
        fun edit(update: JSONObject.() -> Unit) {
            change { updateRow("journey", index, JSONObject(leg.toString()).apply(update)) }
        }
        OperationSection("이용 구간 " + (index + 1)) {
            JourneyVehicle(leg.optJSONObject("vehicle") ?: newJourneyVehicle(), enabled) { edited -> edit { put("vehicle", edited) } }
            JourneyTap("승차", leg.optJSONObject("board") ?: newJourneyTap(), enabled) { edited -> edit { put("board", edited) } }
            leg.optJSONArray("transfers")?.entries().orEmpty().forEachIndexed { transferIndex, transfer ->
                fun editTransfer(update: JSONObject.() -> Unit) {
                    edit { updateRow("transfers", transferIndex, JSONObject(transfer.toString()).apply(update)) }
                }
                JourneyVehicle(transfer.optJSONObject("vehicle") ?: newJourneyVehicle(), enabled) { edited ->
                    editTransfer { put("vehicle", edited) }
                }
                JourneyTap("내부 환승", transfer.optJSONObject("tap") ?: newJourneyTap(), enabled) { edited ->
                    editTransfer { put("tap", edited) }
                }
                OperationCheck("개찰구를 통과했어요", transfer.optBoolean("gatePassed"), enabled) { checked ->
                    editTransfer { put("gatePassed", checked) }
                }
                TextButton(onClick = { edit { updateRows("transfers") { rows -> rows.filterIndexed { at, _ -> at != transferIndex } } } },
                    enabled = enabled) { Text("환승 삭제") }
            }
            TextButton(onClick = { edit { updateRows("transfers") { it + newJourneyTransfer() } } }, enabled = enabled) {
                Text("전철 내부 환승 추가")
            }
            JourneyTap("하차", leg.optJSONObject("alight") ?: newJourneyTap(), enabled) { edited -> edit { put("alight", edited) } }
            TextButton(onClick = { change { updateRows("journey") { rows -> rows.filterIndexed { at, _ -> at != index } } } },
                enabled = enabled) { Text("구간 삭제") }
        }
    }
    TextButton(onClick = { change { updateRows("journey") { it + newJourneyLeg() } } }, enabled = enabled) { Text("이용 구간 추가") }
    OperationSection("같은 날 충전") {
        val funding = value.optJSONObject("transitFunding")
        OperationCheck("교통카드를 충전했어요", funding != null, enabled) { checked ->
            change {
                put("transitFunding", if (checked) JSONObject().put("fromId", "").put("amount", "")
                    .put("date", optString("date")).put("time", JSONObject.NULL) else JSONObject.NULL)
            }
        }
        if (funding != null) {
            fun edit(key: String, next: String) { change { put("transitFunding", JSONObject(funding.toString()).putNullable(key, next)) } }
            OperationSelect("출발 자산", funding.optString("fromId"), assets, enabled) { edit("fromId", it) }
            OperationField("충전 금액", funding.optString("amount"), numeric = true, enabled = enabled) { edit("amount", it) }
            OperationField("충전 날짜", funding.optString("date"), enabled = enabled) { edit("date", it) }
            NativeTimeField("시각 (선택)", funding.text("time").ifBlank { null }, enabled, allowSeconds = true) {
                edit("time", it.orEmpty())
            }
        }
        OperationField("실제 출금일 (다르면 입력)", value.text("transitPaymentDate"), enabled = enabled) { text ->
            change { if (text.isBlank()) remove("transitPaymentDate") else put("transitPaymentDate", text) }
        }
    }
}

@Composable
private fun JourneyVehicle(value: JSONObject, enabled: Boolean, change: (JSONObject) -> Unit) {
    val fields = listOf("group" to "교통수단", "route" to "노선", "number" to "버스 번호", "municipality" to "버스 시·군")
    fields.forEach { (key, label) ->
        OperationField(label, value.optString(key), enabled = enabled) { text ->
            change(JSONObject(value.toString()).put(key, text))
        }
    }
}

@Composable
private fun JourneyTap(label: String, value: JSONObject, enabled: Boolean, change: (JSONObject) -> Unit) {
    Text(label)
    OperationField("정류소·역", value.text("place"), enabled = enabled) { text ->
        change(JSONObject(value.toString()).put("place", text))
    }
    NativeTimeField("$label 시각", value.text("time").ifBlank { null }, enabled, allowSeconds = true) { time ->
        change(JSONObject(value.toString()).putNullable("time", time.orEmpty()))
    }
    val fares = listOf("base" to "기본 운임", "distance" to "거리 요금", "special" to "특별요금")
    fares.forEach { (key, name) ->
        OperationField(name, value.text(key), numeric = true, enabled = enabled) { text ->
            change(JSONObject(value.toString()).put(key, text))
        }
    }
    OperationField("특별요금 사유", value.text("cause"), enabled = enabled) { text ->
        change(JSONObject(value.toString()).put("cause", text))
    }
}
