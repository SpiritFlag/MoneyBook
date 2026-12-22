package work.spiritflag.moneybook.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import work.spiritflag.moneybook.data.expenseTimeProblem

internal fun ExpenseDraft.details() = expenseDetails ?: ExpenseDetailsDraft(useDate = date, useTime = time)

internal fun ExpenseDraft.withPaymentDate(date: String): ExpenseDraft {
    val value = expenseDetails ?: return copy(date = date)
    return copy(date = date, expenseDetails = value.copy(
        useDate = if (value.useDateFollowsPayment) date else value.useDate,
        topup = value.topup?.let { if (it.sameTime) it.copy(date = date) else it },
    ))
}

internal fun ExpenseDraft.withPaymentTime(time: String?): ExpenseDraft {
    val value = expenseDetails ?: return copy(time = time)
    return copy(time = time, expenseDetails = value.copy(
        useTime = if (value.useKind == "once" && value.useTimeFollowsPayment) time else value.useTime,
        topup = value.topup?.let { if (it.sameTime) it.copy(time = time) else it },
    ))
}

internal fun ExpenseDraft.withPaymentTimeZone(zone: String): ExpenseDraft {
    val value = details()
    return copy(expenseDetails = value.copy(
        paymentTimeZone = zone,
        useTimeZone = if (value.useKind == "period" || value.useTimeFollowsPayment) zone else value.useTimeZone,
    ))
}

internal fun ExpenseDraft.detailsProblem(currency: CurrencyChoice, card: Boolean): String? {
    expenseTimeProblem()?.let { return it }
    val value = expenseDetails ?: return null
    if (!value.useDateFollowsPayment && value.useDate.isBlank()) return "이용일을 선택해 주세요."
    if (value.useKind == "period") {
        val start = runCatching { LocalDate.parse(value.useDate) }.getOrNull()
        val end = value.useEnd?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        if (start == null || end == null || end < start) return "이용 종료일을 시작일 이후로 선택해 주세요."
        if (value.allocation == "annual" && start.year > 9998) return "연간 배분의 시작 연도는 9998년까지 지원해요."
    }
    if (value.shared) {
        val share = value.ownAmount?.toBigDecimalOrNull()
        val paid = amount.toBigDecimalOrNull()
        if (share == null || share.signum() < 0 || share.scale() > currency.digits || (paid != null && share > paid)) {
            return "본인 부담액은 0 이상, 실제 결제액 이하로 입력해 주세요."
        }
    }
    value.krwAmount?.let {
        val won = it.toBigDecimalOrNull()
        if (won == null || won.signum() < 0 || won.scale() != 0) return "원화 확정액은 원 단위로 입력해 주세요."
    }
    value.installmentMonths?.let {
        if (!card || (it.toIntOrNull() ?: 0) !in 2..600) return "무이자 할부 개월 수를 2에서 600 사이로 입력해 주세요."
    }
    value.topup?.let {
        if (!it.sameTime && it.date.isBlank()) return "충전일을 선택해 주세요."
        if (it.fromId.isBlank() && it.cardId == null && it.debitCardId == null) return "충전 출발 자산이나 카드를 선택해 주세요."
        if (it.amount.toBigDecimalOrNull()?.signum() != 1 || it.received.toBigDecimalOrNull()?.signum() != 1) {
            return "충전 출금액과 수령액을 확인해 주세요."
        }
        if (it.rate.isNotEmpty() && !ratePattern.matches(it.rate)) return "평가 환율의 자릿수를 확인해 주세요."
    }
    return null
}

private val ratePattern = Regex("""\d{1,9}(\.\d{1,8})?""")

@Composable
private fun ToggleLine(label: String, selected: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        Text(label, Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyMedium)
        Switch(checked = selected, onCheckedChange = change, enabled = enabled)
    }
}

@Composable
internal fun ExpenseOptionsHeader(draft: ExpenseDraft, expanded: Boolean, toggle: () -> Unit) {
    val details = draft.details()
    val label = listOfNotNull(
        "기간형".takeIf { details.useKind == "period" },
        "매월 반복".takeIf { details.monthlyRecurring },
        "본인 부담액".takeIf { details.shared },
        details.installmentMonths?.takeIf { it.isNotEmpty() }?.let { "$it 개월 할부" },
        "충전 연결".takeIf { details.topup != null },
    ).joinToString(" · ").ifEmpty { "이용일·분담·할부·충전" }
    Surface(
        onClick = toggle, modifier = Modifier.fillMaxWidth(), shape = PaperShape,
        color = MaterialTheme.colorScheme.secondaryContainer,
    ) {
        Row(Modifier.padding(horizontal = 15.dp, vertical = 13.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LineIcon(Glyph.Calendar, tint = MaterialTheme.colorScheme.onSecondaryContainer)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text("지출 옵션", style = MaterialTheme.typography.titleMedium)
                Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSecondaryContainer)
            }
            LineIcon(if (expanded) Glyph.ArrowUp else Glyph.Chevron, label = if (expanded) "접기" else "펼치기")
        }
    }
}

@Composable
internal fun ExpenseUsageEditor(draft: ExpenseDraft, day: DayData?, enabled: Boolean, update: (ExpenseDetailsDraft) -> Unit) {
    val details = draft.details()
    val period = details.useKind == "period"
    val dayAvailable = day?.takeIf { it.date == details.useDate }
    val references = dayAvailable?.orderReferences.orEmpty().filter { it.id != draft.id }
    var dialog by rememberSaveable(draft.id) { mutableStateOf("") }
    EditorPaper {
        Text("이용일과 시각", style = MaterialTheme.typography.titleMedium)
        ChoiceField("이용 방식", if (period) "기간형 이용" else "일회성 이용", enabled, Glyph.Calendar) { dialog = "kind" }
        ToggleLine("이용일을 결제일과 같게", details.useDateFollowsPayment, enabled) { same ->
            update(details.copy(useDateFollowsPayment = same, useDate = if (same) draft.date else details.useDate))
        }
        val useDate = asDate(details.useDate)
        ChoiceField(if (period) "이용 시작일" else "이용일", if (details.useDate.isBlank()) "날짜 선택" else useDate.format(spokenDay),
            enabled, Glyph.Calendar, calendarAction(useDate) {
            update(details.copy(useDate = it.toString(), useDateFollowsPayment = false, orderReference = null))
        })
        if (period) {
            val endDate = details.useEnd?.let(::asDate) ?: useDate
            ChoiceField("이용 종료일", details.useEnd?.let { endDate.format(spokenDay) }, enabled, Glyph.Calendar,
                calendarAction(endDate) { update(details.copy(useEnd = it.toString())) })
            ChoiceField("월간 소비 반영", allocationOptions.firstOrNull { it.id == details.allocation }?.label,
                enabled, Glyph.Calendar) { dialog = "allocation" }
            ToggleLine("매월 반복", details.monthlyRecurring, enabled) { update(details.copy(monthlyRecurring = it)) }
        } else {
            ToggleLine("이용 시각을 결제와 같게", details.useTimeFollowsPayment, enabled) { same ->
                update(details.copy(
                    useTimeFollowsPayment = same, useTime = if (same) draft.time else details.useTime,
                    useTimeZone = if (same) details.paymentTimeZone else details.useTimeZone,
                    orderReference = details.orderReference.takeUnless { same && draft.time != null },
                ))
            }
            if (!details.useTimeFollowsPayment) {
                NativeTimeField("이용 시각 (선택)", details.useTime, enabled) {
                    update(details.copy(useTime = it, orderReference = details.orderReference.takeIf { _ -> it == null }))
                }
                ExpenseTimeZoneField("이용", details.useDate, details.useTime, details.useTimeZone, enabled) {
                    update(details.copy(useTimeZone = it))
                }
            } else if (!details.useDateFollowsPayment) {
                ExpenseTimePreview(details.useDate, draft.time, details.paymentTimeZone)
            }
            if (details.useTime == null && (references.isNotEmpty() || details.orderReference != null)) {
                ChoiceField("시각 미확인 · 순서 기준 거래",
                    references.firstOrNull { it.id == details.orderReference }?.title
                        ?: if (details.orderReference == null) "기본 순서" else "저장된 기준 거래",
                    enabled, Glyph.Ledger) { dialog = "reference" }
                if (details.orderReference != null) {
                    ChoiceField("배치 위치", if (details.orderSide == "before") "기준 거래 이전" else "기준 거래 이후",
                        enabled, Glyph.Ledger) { dialog = "side" }
                }
            }
        }
    }
    when (dialog) {
        "kind" -> PickDialog("이용 방식", listOf(PickItem("once", "일회성 이용"), PickItem("period", "기간형 이용")),
            details.useKind, { dialog = "" }) { kind ->
            if (kind == details.useKind) return@PickDialog
            update(if (kind == "period") details.copy(
                useKind = kind, useTime = null, useTimeFollowsPayment = false, useTimeZone = details.paymentTimeZone,
                orderReference = null,
            ) else details.copy(
                useKind = kind, monthlyRecurring = false, useTime = draft.time, useTimeFollowsPayment = true,
                useTimeZone = details.paymentTimeZone,
            ))
        }
        "allocation" -> PickDialog("월간 소비 반영", allocationOptions, details.allocation, { dialog = "" }) {
            update(details.copy(allocation = it))
        }
        "reference" -> PickDialog("시각 미확인 · 순서 기준 거래",
            listOf(PickItem("", "기본 순서 · 시각 확인 거래 다음")) + references.map {
                PickItem(it.id, it.title, it.time ?: "시각 미확인")
            }, details.orderReference.orEmpty(), { dialog = "" }) {
            update(details.copy(orderReference = it.takeIf(String::isNotEmpty)))
        }
        "side" -> PickDialog("배치 위치", listOf(PickItem("before", "기준 거래 이전"), PickItem("after", "기준 거래 이후")),
            details.orderSide, { dialog = "" }) { update(details.copy(orderSide = it)) }
    }
}

private val allocationOptions = listOf(
    PickItem("start", "시작월에 전액"),
    PickItem("period-months", "이용 시작일 기준으로 균등 배분"),
    PickItem("annual", "연간 결제 · 12개월 배분"),
)

@Composable
internal fun ExpensePaymentDetailsEditor(
    draft: ExpenseDraft,
    payment: PaymentChoice?,
    currency: CurrencyChoice,
    day: DayData?,
    enabled: Boolean,
    update: (ExpenseDetailsDraft) -> Unit,
) {
    val details = draft.details()
    val termsLocked = draft.paymentLocked || draft.installmentLocked
    val card = payment?.kind == "card" || (payment == null && details.installmentMonths != null)
    val valuations = day?.valuationChoices.orEmpty().filter { it.assetId == payment?.assetId }
    var dialog by rememberSaveable(draft.id) { mutableStateOf(false) }
    EditorPaper {
        Text("부담액과 결제 조건", style = MaterialTheme.typography.titleMedium)
        ToggleLine("내가 부담한 금액을 따로 기록", details.shared, enabled) {
            update(details.copy(shared = it, ownAmount = details.ownAmount ?: draft.amount.takeIf(String::isNotEmpty)))
        }
        if (details.shared) {
            AmountField("본인 부담액", details.ownAmount.orEmpty(), currency.unit, enabled) {
                update(details.copy(ownAmount = it.takeIf(String::isNotEmpty)))
            }
        }
        if (currency.fixedRate != null) {
            Text("재화 고정 환율 · 1 ${currency.unit} = ${currency.fixedRate}원",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else if (currency.id != "KRW") {
            AmountField(if (card) "확정 원화 청구액 (선택)" else "확정 원화 평가액 (선택)",
                details.krwAmount.orEmpty(), "원", enabled && !termsLocked) {
                update(details.copy(krwAmount = it.takeIf(String::isNotEmpty)))
            }
            if (!card && valuations.isNotEmpty()) {
                ChoiceField("연결 충전 환율 불러오기",
                    valuations.firstOrNull { it.id == details.valuationSource }?.title, enabled, Glyph.Transfer) { dialog = true }
            }
            details.valuationRate?.let { rate ->
                val won = convertedToWon(draft.amount, rate)
                Text("고정 평가 환율 · 1 ${currency.unit} = ${rate}원",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (won != null) TextButton(onClick = { update(details.copy(krwAmount = won)) },
                    enabled = enabled && !termsLocked) { Text("현재 결제 금액의 원화액 갱신") }
            }
        }
        if (card) {
            ToggleLine("무이자 할부", details.installmentMonths != null, enabled && !termsLocked) {
                update(details.copy(installmentMonths = if (it) "3" else null))
            }
            details.installmentMonths?.let { months ->
                OutlinedTextField(months, {
                    if (it.length <= 3 && it.all { digit -> digit in '0'..'9' }) update(details.copy(installmentMonths = it))
                }, Modifier.fillMaxWidth(), label = { Text("할부 개월 수") }, shape = FieldShape, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), enabled = enabled && !termsLocked)
            }
            if (termsLocked) Text("검산한 회차의 승인 금액·카드·할부 개월 수는 확정됐어요.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    if (dialog) PickDialog("연결 충전 환율 불러오기", valuations.map { PickItem(it.id, it.title, "${it.rate}원") },
        details.valuationSource, { dialog = false }) { id ->
        val source = valuations.firstOrNull { it.id == id } ?: return@PickDialog
        val won = convertedToWon(draft.amount, source.rate) ?: return@PickDialog
        update(details.copy(valuationSource = source.id, valuationRate = source.rate, krwAmount = won))
    }
}

private fun convertedToWon(amount: String, rate: String): String? {
    if (!ratePattern.matches(rate)) return null
    val value = amount.toBigDecimalOrNull() ?: return null
    return (value * rate.toBigDecimal()).setScale(0, RoundingMode.HALF_UP)
        .takeIf { it >= BigDecimal.ZERO && it <= BigDecimal("1000000000000") }?.toPlainString()
}

@Composable
internal fun ExpenseTopupEditor(
    draft: ExpenseDraft,
    payment: PaymentChoice?,
    currency: CurrencyChoice,
    choices: List<PaymentChoice>,
    currencyOptions: List<CurrencyChoice>,
    enabled: Boolean,
    update: (ExpenseDetailsDraft) -> Unit,
) {
    val details = draft.details()
    val topup = details.topup
    val paymentAsset = payment?.assetId
    val fundingChoices = choices.filter { choice ->
        (choice.id.startsWith("asset:") || choice.id.startsWith("card:")) &&
            (choice.assetId == null || choice.assetId != paymentAsset)
    }
    var choose by rememberSaveable(draft.id) { mutableStateOf(false) }
    fun patch(value: ExpenseTopupDraft) = update(details.copy(topup = value))
    EditorPaper {
        Text("결제에 필요한 충전", style = MaterialTheme.typography.titleMedium)
        ToggleLine("결제 자산으로 충전도 기록", topup != null, enabled && (paymentAsset != null || topup != null)) { active ->
            update(details.copy(topup = if (active) ExpenseTopupDraft(date = draft.date, time = draft.time,
                rate = currency.fixedRate.orEmpty()) else null))
        }
        if (paymentAsset == null && topup == null) {
            Text("결제수단에서 도착 자산을 선택하면 충전을 연결할 수 있어요.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (topup != null) {
            val sourceId = topup.cardId?.let { "card:$it" } ?: topup.debitCardId?.let { "card:$it" }
                ?: topup.fromId.takeIf(String::isNotEmpty)?.let { "asset:$it" }
            val source = fundingChoices.firstOrNull { it.id == sourceId }
            val fromCurrency = currencyOptions.getCurrency(source?.currency ?: if (topup.cardId != null) "KRW" else currency.id)
            ChoiceField("충전 출금 자산·카드", source?.name ?: sourceId?.let { "저장된 출금 수단" },
                enabled && fundingChoices.isNotEmpty(), Glyph.Wallet) { choose = true }
            AmountField("충전 출금액", topup.amount, fromCurrency.unit, enabled) { next ->
                val stillMirrored = topup.amount == topup.received
                patch(topup.copy(amount = next, received = if (stillMirrored) next else topup.received))
            }
            AmountField("충전 수령액", topup.received, currency.unit, enabled) { patch(topup.copy(received = it)) }
            AmountField("평가 환율 (선택)", topup.rate, "원", enabled) { patch(topup.copy(rate = it)) }
            ToggleLine("결제와 동시에 충전", topup.sameTime, enabled) { same ->
                patch(topup.copy(sameTime = same, date = if (same) draft.date else topup.date, time = if (same) draft.time else topup.time))
            }
            if (!topup.sameTime) {
                val date = asDate(topup.date)
                ChoiceField("충전일", if (topup.date.isBlank()) "날짜 선택" else date.format(spokenDay), enabled, Glyph.Calendar,
                    calendarAction(date) { patch(topup.copy(date = it.toString())) })
                NativeTimeField("충전 시각 (한국, 선택)", topup.time, enabled) { patch(topup.copy(time = it)) }
            }
            val won = if (currency.id == "KRW" || currency.fixedRate != null) null else convertedToWon(draft.amount, topup.rate)
            if (won != null) TextButton(onClick = {
                update(details.copy(krwAmount = won, valuationRate = topup.rate, valuationSource = "linked-topup"))
            }, enabled = enabled && !draft.paymentLocked && !draft.installmentLocked) { Text("이 환율로 원화액 확정") }
            if (choose) PickDialog("충전 출금 자산·카드",
                fundingChoices.map { PickItem(it.id, it.name, currencyOptions.getCurrency(it.currency).unit) },
                sourceId, { choose = false }) { id ->
                val target = fundingChoices.firstOrNull { it.id == id } ?: return@PickDialog
                val cardId = id.substringAfter(':').takeIf { target.kind == "card" }
                val debitId = id.substringAfter(':').takeIf { target.kind == "debit" }
                patch(topup.copy(fromId = if (cardId != null) "" else target.assetId.orEmpty(),
                    cardId = cardId, debitCardId = debitId))
            }
        }
    }
}
