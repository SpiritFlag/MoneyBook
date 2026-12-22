package work.spiritflag.moneybook.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Locale
import java.util.UUID

private val builtInCurrencies = listOf(
    CurrencyChoice("KRW", "원", "원", 0),
    CurrencyChoice("USD", "미국 달러", "USD", 2),
    CurrencyChoice("JPY", "일본 엔", "JPY", 0),
    CurrencyChoice("EUR", "유로", "EUR", 2),
    CurrencyChoice("MYR", "말레이시아 링깃", "MYR", 2),
    CurrencyChoice("HKD", "홍콩 달러", "HKD", 2),
    CurrencyChoice("MCASH", "M캐시", "M캐시", 0),
    CurrencyChoice("RC", "로얄 크리스탈", "RC", 0),
)

internal fun expenseCurrencies(day: DayData?, vararg retained: String?): List<CurrencyChoice> {
    val configured = day?.currencies.orEmpty()
    val combined = (configured + builtInCurrencies).distinctBy { it.id }
    val known = combined.map { it.id }.toSet()
    return combined + retained.filterNotNull().distinct().filterNot { it in known }
        .map { CurrencyChoice(it, it, it, 0) }
}

internal fun List<CurrencyChoice>.getCurrency(id: String): CurrencyChoice =
    firstOrNull { it.id == id } ?: CurrencyChoice(id, id, id, 0)

internal fun CurrencyChoice.choice() = PickItem(id, name, id.takeIf { it != name })

private val moneyPattern = Regex("""\d+(\.\d+)?""")
private val maxMinor = BigDecimal("1000000000000")

private fun money(text: String, currency: CurrencyChoice): BigDecimal? =
    text.takeIf(moneyPattern::matches)?.toBigDecimalOrNull()?.takeIf {
        it.scale() <= currency.digits && it.movePointRight(currency.digits) <= maxMinor
    }

internal fun ExpenseDraft.receiptProblem(paidIn: CurrencyChoice, currencies: List<CurrencyChoice>): String? {
    val receipt = receipt ?: return "혼합 지출의 상품을 추가해 주세요.".takeIf { category == "mixed" }
    val currency = currencies.getCurrency(receipt.currency)
    if (receipt.total != null && money(receipt.total, currency) == null) return "명세 대조 총액을 확인해 주세요."
    if (category == "mixed" && receipt.items.isEmpty()) return "혼합 지출의 상품을 추가해 주세요."

    val subTotals = mutableListOf<BigDecimal>()
    receipt.items.forEachIndexed { index, item ->
        val label = "상품 ${index + 1}"
        if (item.name.isBlank()) return "$label 이름을 입력해 주세요."
        val quantity = item.quantity.toIntOrNull()?.takeIf { it in 1..100_000 }
            ?: return "$label 수량을 확인해 주세요."
        val unit = money(item.unitPrice, currency)
            ?: return "$label 단가와 통화의 소수 자릿수를 확인해 주세요."
        val gross = unit * quantity.toBigDecimal()
        if (gross.movePointRight(currency.digits) > maxMinor) return "$label 합계가 너무 커요."
        if (category == "mixed" && item.category.isNullOrBlank()) return "$label 분류를 선택해 주세요."
        var discounts = BigDecimal.ZERO
        item.discounts.forEach {
            if (it.name.isBlank()) return "$label 할인 이름을 입력해 주세요."
            discounts += money(it.amount, currency) ?: return "$label 할인 금액을 확인해 주세요."
        }
        if (discounts > gross) return "$label 할인은 상품 금액을 넘을 수 없어요."
        subTotals += gross - discounts
    }
    var total = subTotals.sumOf { it }
    receipt.adjustments.forEach {
        val label = if (it.kind == "discount") "전체 할인" else "전체 가산"
        if (it.name.isBlank()) return "$label 이름을 입력해 주세요."
        val amount = money(it.amount, currency) ?: return "$label 금액을 확인해 주세요."
        total += if (it.kind == "discount") -amount else amount
    }
    if (total.signum() < 0) return "전체 할인 후 명세 합계가 음수예요."
    if (category == "mixed") {
        val target = if (paidIn.id == receipt.currency) money(amount, paidIn)
            else receipt.total?.let { money(it, currency) }
        if (target == null || total.compareTo(target) != 0) return "혼합 지출은 상품 명세와 결제액을 맞춰 주세요."
        if (total.signum() > 0 && subTotals.none { it.signum() > 0 }) return "할인 후 금액이 남는 상품이 필요해요."
    }
    return null
}

private fun displayAmount(amount: BigDecimal, currency: CurrencyChoice): String {
    val text = NumberFormat.getNumberInstance(Locale.KOREA).apply {
        maximumFractionDigits = currency.digits
    }.format(amount)
    return if (currency.id == "KRW") "${text}원" else "$text ${currency.unit}"
}

private fun summary(receipt: ReceiptDraft): BigDecimal {
    val lines = receipt.items.sumOf { item ->
        val gross = (item.unitPrice.toBigDecimalOrNull() ?: BigDecimal.ZERO) *
            (item.quantity.toIntOrNull() ?: 0).toBigDecimal()
        gross - item.discounts.sumOf { it.amount.toBigDecimalOrNull() ?: BigDecimal.ZERO }
    }
    return lines + receipt.adjustments.sumOf {
        val value = it.amount.toBigDecimalOrNull() ?: BigDecimal.ZERO
        if (it.kind == "discount") -value else value
    }
}

internal fun LazyListScope.receiptEditor(
    draft: ExpenseDraft,
    paymentCurrency: String,
    currencies: List<CurrencyChoice>,
    categories: List<CategoryChoice>,
    expanded: Boolean,
    enabled: Boolean,
    toggle: () -> Unit,
    change: (ReceiptDraft) -> Unit,
) {
    val receipt = draft.receipt ?: ReceiptDraft(paymentCurrency)
    val currency = currencies.getCurrency(receipt.currency)
    val sum = summary(receipt)
    item(key = "receipt-header") {
        Surface(
            onClick = toggle, modifier = Modifier.fillMaxWidth(), shape = PaperShape,
            color = MaterialTheme.colorScheme.secondaryContainer,
        ) {
            Row(
                Modifier.padding(horizontal = 15.dp, vertical = 13.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                LineIcon(Glyph.Receipt, tint = MaterialTheme.colorScheme.onSecondaryContainer)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("상품과 명세", style = MaterialTheme.typography.titleMedium)
                    val subtitle = if (receipt.items.isNotEmpty() || receipt.adjustments.isNotEmpty())
                        "상품 ${receipt.items.size}건 · ${displayAmount(sum, currency)}" else "상품·수량·할인·가산"
                    Text(subtitle, style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSecondaryContainer)
                }
                LineIcon(if (expanded) Glyph.ArrowUp else Glyph.Chevron, label = if (expanded) "접기" else "펼치기")
            }
        }
    }
    if (!expanded) return
    item(key = "receipt-currency") {
        EditorPaper {
            var chooseCurrency by rememberSaveable(draft.id) { mutableStateOf(false) }
            ChoiceField("명세 통화·재화", currency.name, enabled, Glyph.Wallet) { chooseCurrency = true }
            if (receipt.currency != paymentCurrency) {
                AmountField("명세 대조 총액 (선택)", receipt.total.orEmpty(), currency.unit, enabled) {
                    change(receipt.copy(total = it.takeIf(String::isNotEmpty)))
                }
            }
            if (chooseCurrency) PickDialog("명세 통화·재화", currencies.map { it.choice() },
                receipt.currency, { chooseCurrency = false }) { id ->
                change(receipt.copy(currency = id, total = null))
            }
        }
    }
    itemsIndexed(receipt.items, key = { _, item -> "receipt-item/${item.id}" }) { index, item ->
        ReceiptProduct(
            index = index, product = item, count = receipt.items.size, currency = currency,
            categories = categories, mixed = draft.category == "mixed", enabled = enabled,
            update = { changed ->
                change(receipt.copy(items = receipt.items.map { if (it.id == item.id) changed else it }))
            },
            move = { to ->
                val reordered = receipt.items.toMutableList()
                reordered.add(to, reordered.removeAt(index))
                change(receipt.copy(items = reordered))
            },
            remove = { change(receipt.copy(items = receipt.items.filterNot { it.id == item.id })) },
        )
    }
    if (receipt.items.size < 100) item(key = "receipt-add-item") {
        TextButton(
            onClick = { change(receipt.copy(items = receipt.items + ReceiptItemDraft(UUID.randomUUID().toString()))) },
            enabled = enabled,
        ) { Text("+ 상품 추가") }
    }
    item(key = "receipt-adjustments") {
        EditorPaper {
            if (receipt.adjustments.isNotEmpty()) {
                Text("거래 전체 할인·가산", style = MaterialTheme.typography.titleMedium)
            }
            receipt.adjustments.forEach { row ->
                val label = if (row.kind == "discount") "전체 할인" else "전체 가산"
                fun update(next: ReceiptAdjustmentDraft) {
                    change(receipt.copy(adjustments = receipt.adjustments.map { if (it.id == row.id) next else it }))
                }
                NamedAmount(label, row.name, row.amount, currency.unit, enabled,
                    nameChange = { update(row.copy(name = it)) }, amountChange = { update(row.copy(amount = it)) },
                    remove = { change(receipt.copy(adjustments = receipt.adjustments.filterNot { it.id == row.id })) })
            }
            if (receipt.adjustments.size < 30) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(onClick = { change(receipt.copy(adjustments = receipt.adjustments +
                        ReceiptAdjustmentDraft(UUID.randomUUID().toString(), "discount"))) },
                        enabled = enabled, modifier = Modifier.weight(1f)) { Text("+ 전체 할인") }
                    TextButton(onClick = { change(receipt.copy(adjustments = receipt.adjustments +
                        ReceiptAdjustmentDraft(UUID.randomUUID().toString(), "surcharge"))) },
                        enabled = enabled, modifier = Modifier.weight(1f)) { Text("+ 전체 가산") }
                }
            }
        }
    }
    item(key = "receipt-summary") {
        val target = (if (paymentCurrency == receipt.currency) draft.amount else receipt.total)
            ?.let { money(it, currency) }
        EditorPaper {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("명세 합계", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                Text(displayAmount(sum, currency), style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold)
            }
            val difference = target?.minus(sum)
            val status = when {
                difference == null -> "대조 금액을 입력하면 차액을 볼 수 있어요."
                difference.signum() > 0 -> "상세 미확인 ${displayAmount(difference, currency)}"
                difference.signum() < 0 -> "명세 초과 ${displayAmount(-difference, currency)}"
                else -> "결제액과 명세가 맞아요."
            }
            Text(status, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun ReceiptProduct(
    index: Int,
    product: ReceiptItemDraft,
    count: Int,
    currency: CurrencyChoice,
    categories: List<CategoryChoice>,
    mixed: Boolean,
    enabled: Boolean,
    update: (ReceiptItemDraft) -> Unit,
    move: (Int) -> Unit,
    remove: () -> Unit,
) {
    var picking by rememberSaveable(product.id) { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    EditorPaper {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("상품 ${index + 1}", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            if (count > 1) {
                IconButton(onClick = { move(index - 1) }, enabled = enabled && index > 0) {
                    LineIcon(Glyph.ArrowUp, label = "상품 ${index + 1} 위로")
                }
                IconButton(onClick = { move(index + 1) }, enabled = enabled && index < count - 1) {
                    LineIcon(Glyph.ArrowDown, label = "상품 ${index + 1} 아래로")
                }
            }
            IconButton(onClick = remove, enabled = enabled) {
                LineIcon(Glyph.Close, label = "상품 ${index + 1} 삭제", tint = colors.onSurfaceVariant)
            }
        }
        OutlinedTextField(
            product.name, { update(product.copy(name = it.take(120))) }, Modifier.fillMaxWidth(),
            label = { Text("상품명") }, singleLine = true, enabled = enabled, shape = FieldShape,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1.45f)) {
                AmountField("단가", product.unitPrice, currency.unit, enabled) { update(product.copy(unitPrice = it)) }
            }
            OutlinedTextField(
                product.quantity, { if (it.length <= 6 && it.all { digit -> digit in '0'..'9' }) update(product.copy(quantity = it)) },
                Modifier.weight(1f), label = { Text("수량") }, singleLine = true, enabled = enabled, shape = FieldShape,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Next),
            )
        }
        if (mixed) ChoiceField(
            "상품 분류", categories.firstOrNull { it.id == product.category }?.name ?: product.category,
            enabled && categories.isNotEmpty(), Glyph.Ledger,
        ) { picking = true }
        if (product.discounts.isNotEmpty()) HorizontalDivider(color = colors.outlineVariant)
        product.discounts.forEachIndexed { i, discount ->
            fun patch(next: ReceiptDiscountDraft) {
                update(product.copy(discounts = product.discounts.map { if (it.id == discount.id) next else it }))
            }
            NamedAmount("상품 할인 ${i + 1}", discount.name, discount.amount, currency.unit, enabled,
                nameChange = { patch(discount.copy(name = it)) }, amountChange = { patch(discount.copy(amount = it)) },
                remove = { update(product.copy(discounts = product.discounts.filterNot { it.id == discount.id })) })
        }
        if (product.discounts.size < 20) TextButton(onClick = {
            update(product.copy(discounts = product.discounts + ReceiptDiscountDraft(UUID.randomUUID().toString())))
        }, enabled = enabled) { Text("+ 상품 할인") }
    }
    if (picking) PickDialog("상품 ${index + 1} 분류", categories.filter { it.id != "mixed" }.map { PickItem(it.id, it.name) },
        product.category, { picking = false }) { update(product.copy(category = it)) }
}

@Composable
private fun NamedAmount(
    label: String,
    name: String,
    amount: String,
    unit: String,
    enabled: Boolean,
    nameChange: (String) -> Unit,
    amountChange: (String) -> Unit,
    remove: () -> Unit,
) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
        IconButton(onClick = remove, enabled = enabled) { LineIcon(Glyph.Close, label = "$label 삭제") }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(name, { nameChange(it.take(100)) }, Modifier.weight(1.4f),
            label = { Text("이름") }, enabled = enabled, singleLine = true, shape = FieldShape,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next))
        Box(Modifier.weight(1f)) { AmountField("금액", amount, unit, enabled, amountChange) }
    }
}

@Composable
internal fun AmountField(label: String, value: String, unit: String?, enabled: Boolean, update: (String) -> Unit) {
    OutlinedTextField(value, { if (validAmountInput(it)) update(it) }, Modifier.fillMaxWidth(),
        label = { Text(label) }, enabled = enabled, singleLine = true, shape = FieldShape,
        suffix = { if (unit != null) Text(unit) },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Next))
}

@Composable
internal fun EditorPaper(content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(Modifier.fillMaxWidth(), shape = PaperShape, color = colors.surfaceContainerLow,
        border = BorderStroke(1.dp, colors.outlineVariant)) {
        Column(Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(9.dp), content = content)
    }
}
