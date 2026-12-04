package work.spiritflag.moneybook.ui

import org.json.JSONObject
import work.spiritflag.moneybook.data.toExpenseDetails
import work.spiritflag.moneybook.data.toReceipt
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.UUID

internal fun nativeExpenseFromTemplate(raw: String, date: String, choices: List<PaymentChoice>): ExpenseDraft? {
    val operation = runCatching { JSONObject(raw) }.getOrNull() ?: return null
    if (operation.optString("kind") != "template") return null
    val expense = operation.optJSONObject("template") ?: return null
    val targetDate = runCatching { LocalDate.parse(date) }.getOrNull() ?: return null
    val sourceDetails = expense.toExpenseDetails(date)
    val shiftedEnd = sourceDetails.useEnd?.let {
        runCatching {
            val original = LocalDate.parse(sourceDetails.useDate)
            val originalEnd = LocalDate.parse(it)
            targetDate.plusDays(ChronoUnit.DAYS.between(original, originalEnd))
                .takeIf { shifted -> shifted.year in 1900..9999 } ?: targetDate
        }.getOrDefault(targetDate).toString()
    }
    val currency = expense.optString("currency", "KRW")
    val paymentKind = expense.optString("paymentKind")
    val name = expense.optString("paymentMethod")
    val paymentId = when {
        !expense.isNull("debitCardId") -> "card:${expense.getString("debitCardId")}"
        !expense.isNull("assetId") -> "asset:${expense.getString("assetId")}"
        paymentKind == "card" -> choices.firstOrNull { it.kind == "card" && it.name == name }?.id
        paymentKind == "cash" && name == "현금" -> "cash"
        else -> null
    }
    val selected = choices.firstOrNull { it.id == paymentId }
    val receipt = JSONObject().put("currency", expense.optString("receiptCurrency", currency))
        .put("total", expense.opt("receiptTotal") ?: JSONObject.NULL)
        .put("items", expense.optJSONArray("items") ?: org.json.JSONArray())
        .put("adjustments", expense.optJSONArray("adjustments") ?: org.json.JSONArray())
        .toReceipt()
    return ExpenseDraft(
        id = UUID.randomUUID().toString(), date = date, title = expense.optString("title"),
        amount = expense.optString("paidAmount"), category = expense.optString("category"),
        paymentId = selected?.id.orEmpty(), paymentName = selected?.name,
        currency = currency, memo = expense.optString("memo"), receipt = receipt,
        expenseDetails = sourceDetails.copy(
            useDate = date, useDateFollowsPayment = true, useTime = null, useEnd = shiftedEnd,
            topup = null, orderReference = null,
        ),
    )
}
