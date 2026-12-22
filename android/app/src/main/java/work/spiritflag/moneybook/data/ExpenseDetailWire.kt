package work.spiritflag.moneybook.data

import org.json.JSONArray
import org.json.JSONObject
import work.spiritflag.moneybook.ui.ExpenseDetailsDraft
import work.spiritflag.moneybook.ui.ExpenseTopupDraft
import work.spiritflag.moneybook.ui.ReceiptAdjustmentDraft
import work.spiritflag.moneybook.ui.ReceiptDiscountDraft
import work.spiritflag.moneybook.ui.ReceiptDraft
import work.spiritflag.moneybook.ui.ReceiptItemDraft

internal fun ReceiptDraft.toJson() = JSONObject()
    .put("currency", currency).put("total", total ?: JSONObject.NULL)
    .put("items", JSONArray(items.map { item ->
        JSONObject().put("id", item.id).put("name", item.name).put("unitPrice", item.unitPrice)
            .put("quantity", item.quantity).apply { item.category?.let { put("category", it) } }
            .put("discounts", JSONArray(item.discounts.map {
                JSONObject().put("id", it.id).put("name", it.name).put("amount", it.amount)
            }))
    }))
    .put("adjustments", JSONArray(adjustments.map {
        JSONObject().put("id", it.id).put("kind", it.kind).put("name", it.name).put("amount", it.amount)
    }))

internal fun JSONObject.toReceipt() = ReceiptDraft(
    currency = getString("currency"), total = stringOrNull("total"),
    items = objects("items") { item ->
        ReceiptItemDraft(
            id = item.getString("id"), name = item.optString("name"), unitPrice = item.optString("unitPrice"),
            quantity = item.optString("quantity", "1"), category = item.stringOrNull("category"),
            discounts = item.objects("discounts") {
                ReceiptDiscountDraft(it.getString("id"), it.optString("name"), it.optString("amount"))
            },
        )
    },
    adjustments = objects("adjustments") {
        ReceiptAdjustmentDraft(it.getString("id"), it.getString("kind"), it.optString("name"), it.optString("amount"))
    },
)

internal fun ExpenseDetailsDraft.toJson() = JSONObject()
    .put("useKind", useKind).put("useDate", useDate).put("useDateFollowsPayment", useDateFollowsPayment)
    .put("paymentTimeZone", paymentTimeZone)
    .apply {
        if (useKind == "once") put("useTimeZone", if (useTimeFollowsPayment) paymentTimeZone else useTimeZone)
    }
    .put("useTime", useTime.takeIf { useKind == "once" } ?: JSONObject.NULL)
    .put("useTimeFollowsPayment", useKind == "once" && useTimeFollowsPayment)
    .put("useEnd", useEnd ?: JSONObject.NULL).put("allocation", allocation).put("shared", shared)
    .put("ownAmount", ownAmount ?: JSONObject.NULL).put("krwAmount", krwAmount ?: JSONObject.NULL)
    .put("installmentMonths", installmentMonths ?: JSONObject.NULL).put("monthlyRecurring", monthlyRecurring)
    .apply {
        recurringSeriesId?.let { put("recurringSeriesId", it) }
        recurringSourceId?.let { put("recurringSourceId", it) }
    }
    .put("valuationRate", valuationRate ?: JSONObject.NULL).put("valuationSource", valuationSource ?: JSONObject.NULL)
    .put("orderReference", orderReference ?: JSONObject.NULL).put("orderSide", orderSide)
    .put("topup", topup?.toJson() ?: JSONObject.NULL)

private fun ExpenseTopupDraft.toJson() = JSONObject().put("fromId", fromId).put("amount", amount)
    .put("received", received).put("sameTime", sameTime).put("date", date).put("time", time ?: JSONObject.NULL)
    .put("rate", rate).apply {
        cardId?.let { put("cardId", it) }
        debitCardId?.let { put("debitCardId", it) }
    }

internal fun JSONObject.toExpenseDetails(fallbackDate: String): ExpenseDetailsDraft = ExpenseDetailsDraft(
    useKind = optString("useKind", "once"), useDate = optString("useDate", fallbackDate),
    useDateFollowsPayment = optBoolean("useDateFollowsPayment", true),
    useTime = stringOrNull("useTime"), useTimeFollowsPayment = optBoolean("useTimeFollowsPayment", true),
    paymentTimeZone = stringOrNull("paymentTimeZone") ?: KOREA_ZONE,
    useTimeZone = if (optBoolean("useTimeFollowsPayment", true) || optString("useKind") == "period")
        stringOrNull("paymentTimeZone") ?: KOREA_ZONE else stringOrNull("useTimeZone") ?: KOREA_ZONE,
    useEnd = stringOrNull("useEnd"), allocation = optString("allocation", "start"),
    shared = optBoolean("shared"), ownAmount = stringOrNull("ownAmount"), krwAmount = stringOrNull("krwAmount"),
    installmentMonths = stringOrNull("installmentMonths"), monthlyRecurring = optBoolean("monthlyRecurring"),
    recurringSeriesId = stringOrNull("recurringSeriesId"), recurringSourceId = stringOrNull("recurringSourceId"),
    valuationRate = stringOrNull("valuationRate"), valuationSource = stringOrNull("valuationSource"),
    orderReference = stringOrNull("orderReference"), orderSide = optString("orderSide", "after"),
    topup = optJSONObject("topup")?.let {
        ExpenseTopupDraft(
            fromId = it.optString("fromId"), cardId = it.stringOrNull("cardId"), debitCardId = it.stringOrNull("debitCardId"),
            amount = it.optString("amount"), received = it.optString("received"), sameTime = it.optBoolean("sameTime", true),
            date = it.optString("date", fallbackDate), time = it.stringOrNull("time"), rate = it.optString("rate"),
        )
    },
)
