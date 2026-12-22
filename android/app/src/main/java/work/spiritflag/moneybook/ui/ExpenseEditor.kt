package work.spiritflag.moneybook.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

@Composable
internal fun ExpenseEditor(state: AppState, actions: AppActions) {
    val colors = MaterialTheme.colorScheme
    val draft = state.draft
    val day = state.day
    if (draft == null) {
        Column(Modifier.fillMaxSize()) {
            ReaderHeader("기록", close = actions.closeEditor)
            LoadingLedger("초안 불러오는 중")
        }
        return
    }
    val working = state.draftSaving || state.draftPending
    val expense = draft.kind == "expense"
    val serverDraft = draft.draftRevision != null
    val income = draft.kind == "income"
    val transfer = draft.kind == "transfer"
    val canEditTerms = !working && (!expense || !draft.paymentLocked && !draft.installmentLocked)
    val label = when (draft.kind) { "income" -> "수입"; "transfer" -> "이체·충전"; else -> "지출" }
    val paymentChoices = day?.choices.orEmpty().filter { expense || it.id.startsWith("asset:") }
    val from = paymentChoices.firstOrNull { it.id == draft.paymentId }
    val card = expense && (from?.kind == "card" || (from == null && draft.details().installmentMonths != null))
    val unit = draft.currency ?: from?.currency ?: "KRW"
    val currencies = expenseCurrencies(day, unit, draft.receipt?.currency)
    val paidCurrency = currencies.getCurrency(unit)
    val toChoices = day?.choices.orEmpty().filter { it.id.startsWith("asset:") && it.assetId != from?.assetId }
    val to = toChoices.firstOrNull { it.assetId == draft.toAssetId }
    val otherCurrency = from != null && to != null && from.currency != to.currency
    val mirrored = transfer && !otherCurrency && (draft.received.isNullOrBlank() ||
        draft.received.toBigDecimalOrNull()?.let { received -> draft.amount.toBigDecimalOrNull()?.compareTo(received) == 0 } == true)
    val showReceived = transfer && (otherCurrency || !mirrored)
    val categories = if (income) day?.incomeCategories.orEmpty() else day?.categories.orEmpty()
    val category = categories.firstOrNull { it.id == draft.category }
    val date = asDate(draft.date)
    val amountFocus = remember(draft.id) { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    var picking by rememberSaveable(draft.id) { mutableStateOf<String?>(null) }
    var discard by rememberSaveable(draft.id) { mutableStateOf(false) }
    var askDuplicate by remember(draft.id, state.duplicateWarning) { mutableStateOf(false) }
    var switchTo by rememberSaveable(draft.id) { mutableStateOf<String?>(null) }
    var showReceipt by rememberSaveable(draft.id) {
        mutableStateOf(draft.category == "mixed" || draft.receipt?.items?.isNotEmpty() == true ||
            draft.receipt?.adjustments?.isNotEmpty() == true)
    }
    var showAdvanced by rememberSaveable(draft.id) {
        mutableStateOf(draft.expenseDetails?.let {
            it.useKind == "period" || !it.useDateFollowsPayment || !it.useTimeFollowsPayment || it.shared || it.topup != null ||
                it.installmentMonths != null || it.krwAmount != null
        } == true)
    }
    fun change(value: ExpenseDraft) = actions.editDraft(value)

    LaunchedEffect(draft.id, draft.kind) {
        if (draft.revision == null && draft.amount.isEmpty() && !working) {
            withFrameNanos { }
            amountFocus.requestFocus()
            keyboard?.show()
        }
    }

    val currencyMismatch = serverDraft && from?.assetId != null && from.currency != unit
    val problem = when {
        !expense -> null
        currencyMismatch -> "결제수단과 초안의 통화가 달라요. 결제수단을 다시 선택해 주세요."
        serverDraft && from == null && draft.paymentId.isNotBlank() -> "결제수단을 다시 선택해 주세요."
        draft.date.isBlank() -> "결제 날짜를 선택해 주세요."
        else -> draft.receiptProblem(paidCurrency, currencies) ?: draft.detailsProblem(paidCurrency, card)
    }
    val parsed = draft.amount.takeUnless { it.endsWith('.') || it.startsWith('.') }?.toBigDecimalOrNull()
    val amountReady = parsed?.let { it.scale() <= paidCurrency.digits &&
        (if (expense) it.signum() >= 0 else it.signum() > 0) } == true
    val complete = amountReady && draft.title.isNotBlank() && draft.paymentId.isNotBlank() && problem == null &&
        if (transfer) !draft.toAssetId.isNullOrBlank() && (!showReceived || draft.received?.toBigDecimalOrNull()?.signum() == 1)
        else draft.category.isNotBlank()

    Column(Modifier.fillMaxSize()) {
        ReaderHeader(
            when {
                serverDraft -> "버디의 지출 초안"
                draft.revision == null -> "$label 기록"
                else -> "$label 수정"
            },
            hint = if (state.draftPending) "저장 결과 확인 중" else "이 휴대폰에 초안 자동 저장",
            close = { if (!state.draftSaving) actions.closeEditor() },
        )
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp, 12.dp, 16.dp, 13.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            state.conflictRecord?.let { current ->
                item(key = "conflicting-server-record") { EditorConflictCard(current) }
            }
            state.conflictDraft?.let { latest ->
                item(key = "conflicting-server-draft") { DraftConflictCard(latest, day) }
            }
            if (!serverDraft && draft.revision == null && !state.draftPending) item(key = "kind") {
                RecordKindPicker(draft.kind, !working) { next ->
                    if (draft.title.isNotBlank() || draft.amount.isNotBlank() || draft.memo.isNotBlank() ||
                        draft.paymentId.isNotBlank() || draft.category.isNotBlank() || !draft.toAssetId.isNullOrBlank() ||
                        draft.time != null || draft.receipt != null || draft.expenseDetails != null
                    ) {
                        switchTo = next
                    } else {
                        change(ExpenseDraft(id = draft.id, date = draft.date, kind = next))
                    }
                }
            }
            item(key = "amount") {
                Surface(Modifier.fillMaxWidth(), shape = PaperShape, color = colors.primaryContainer) {
                    OutlinedTextField(
                        draft.amount,
                        { value -> if (validAmountInput(value)) change(draft.copy(
                            amount = value, received = draft.received.takeUnless { mirrored },
                        )) },
                        Modifier.fillMaxWidth().padding(14.dp).focusRequester(amountFocus),
                        shape = FieldShape, label = { Text("금액") }, placeholder = { Text("0") },
                        suffix = { Text(paidCurrency.unit) },
                        textStyle = MaterialTheme.typography.headlineSmall.copy(fontFamily = FontFamily.Serif,
                            fontFeatureSettings = "tnum"),
                        enabled = canEditTerms, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Next),
                    )
                }
            }
            item(key = "record-identity") {
                EditorPaper {
                    OutlinedTextField(
                        draft.title, { change(draft.copy(title = it.take(120))) }, Modifier.fillMaxWidth(), singleLine = true,
                        enabled = !working, shape = FieldShape, label = { Text("거래명") },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                    )
                    ChoiceField(
                        when { transfer -> "출금 자산"; income -> "입금 자산"; else -> "결제수단" },
                        from?.name ?: draft.paymentName ?: draft.paymentId.takeIf { it.isNotBlank() }?.let { "현재 선택 유지" },
                        canEditTerms && paymentChoices.isNotEmpty(), Glyph.Wallet,
                    ) { picking = "payment" }
                    if (transfer) {
                        ChoiceField("도착 자산", to?.name ?: draft.toAssetId?.let { "현재 선택 유지" },
                            !working && toChoices.isNotEmpty(), Glyph.Transfer) { picking = "target" }
                        if (showReceived && to != null) AmountField(
                            "받은 금액", draft.received.orEmpty(), currencies.getCurrency(to.currency).unit, !working,
                        ) { change(draft.copy(received = it)) }
                    } else {
                        ChoiceField("분류", category?.name ?: draft.category.takeIf { it.isNotBlank() },
                            !working && categories.isNotEmpty(), Glyph.Ledger) { picking = "category" }
                    }
                    if (expense && (card || from?.assetId == null)) {
                        ChoiceField(if (card) "승인 통화·재화" else "결제 통화·재화", paidCurrency.name, canEditTerms, Glyph.Wallet) {
                            picking = "currency"
                        }
                    }
                    ChoiceField("날짜", if (draft.date.isBlank()) "날짜 선택" else date.format(spokenDay),
                        !working, Glyph.Calendar, calendarAction(date) {
                        change(draft.withPaymentDate(it.toString()))
                    })
                    NativeTimeField(if (expense) "결제 시각 (선택)" else "시각 (선택)", draft.time, !working) {
                        change(draft.withPaymentTime(it))
                    }
                    if (expense) {
                        ExpenseTimeZoneField("결제", draft.date, draft.time, draft.details().paymentTimeZone, !working) {
                            change(draft.withPaymentTimeZone(it))
                        }
                    }
                    if (!working && day == null && state.dayError != null) {
                        TextButton(onClick = actions.refreshDay) { Text("결제수단·분류 다시 불러오기") }
                    }
                }
            }
            if (expense) {
                receiptEditor(draft, unit, currencies, categories, showReceipt, !working,
                    toggle = { showReceipt = !showReceipt }) { change(draft.copy(receipt = it)) }
                item(key = "advanced-expense-header") {
                    ExpenseOptionsHeader(draft, showAdvanced) { showAdvanced = !showAdvanced }
                }
                if (showAdvanced) {
                    val update: (ExpenseDetailsDraft) -> Unit = { change(draft.copy(expenseDetails = it)) }
                    item(key = "expense-use") { ExpenseUsageEditor(draft, day, !working, update) }
                    item(key = "expense-share") { ExpensePaymentDetailsEditor(draft, from, paidCurrency, day, !working, update) }
                    item(key = "expense-topup") {
                        ExpenseTopupEditor(draft, from, paidCurrency, paymentChoices, currencies, !working, update)
                    }
                }
            }
            item(key = "note") {
                EditorPaper {
                    OutlinedTextField(
                        draft.memo, { change(draft.copy(memo = it.take(2_000))) }, Modifier.fillMaxWidth(),
                        minLines = 2, maxLines = 6, shape = FieldShape, enabled = !working, label = { Text("메모 (선택)") },
                    )
                }
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Column(Modifier.fillMaxWidth().background(colors.surface).padding(horizontal = 14.dp, vertical = 7.dp)) {
            (state.draftError ?: problem)?.let {
                Text(it, Modifier.padding(horizontal = 3.dp, vertical = 6.dp), color = colors.error, style = MaterialTheme.typography.bodySmall)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                if (!state.draftPending) TextButton(onClick = { discard = true }, enabled = !state.draftSaving) {
                    Text(if (serverDraft) "기기 편집 취소" else "초안 버리기")
                }
                Button(
                    onClick = {
                        keyboard?.hide()
                        if (state.duplicateWarning != null) askDuplicate = true else actions.saveDraft()
                    },
                    modifier = Modifier.weight(1f).heightIn(min = 49.dp), shape = FieldShape,
                    enabled = !state.draftSaving && (complete || state.draftPending),
                ) {
                    if (state.draftSaving) CircularProgressIndicator(Modifier.size(17.dp), strokeWidth = 2.dp)
                    else LineIcon(Glyph.Check, Modifier.padding(end = 5.dp), tint = colors.onPrimary)
                    Text(when {
                        state.draftSaving -> " 저장 중"
                        state.draftPending -> "저장 다시 확인"
                        state.duplicateWarning != null -> "중복 확인"
                        state.conflictRecord != null -> "검토한 내용 저장"
                        state.conflictDraft != null -> "검토한 지출 확정"
                        serverDraft && state.offline -> "기기에 확정 요청 저장"
                        serverDraft -> "지출로 확정"
                        state.offline -> "기기에 저장"
                        else -> "저장"
                    }, fontWeight = FontWeight.Bold)
                }
            }
        }
    }

    when (picking) {
        "payment" -> PickDialog("결제수단 선택", paymentChoices.map {
            PickItem(it.id, it.name, currencies.getCurrency(it.currency).unit)
        }, draft.paymentId, { picking = null }) { id ->
            val choice = paymentChoices.firstOrNull { it.id == id } ?: return@PickDialog
            if (id == draft.paymentId && !currencyMismatch) return@PickDialog
            change(draft.changePayment(choice, from, unit))
        }
        "target" -> PickDialog("도착 자산 선택", toChoices.mapNotNull { choice ->
            choice.assetId?.let { PickItem(it, choice.name, currencies.getCurrency(choice.currency).unit) }
        }, draft.toAssetId, { picking = null }) { id -> change(draft.copy(toAssetId = id, received = null)) }
        "currency" -> PickDialog("통화·재화", currencies.map { it.choice() }, unit, { picking = null }) { id ->
            if (id != unit) change(draft.changeCurrency(unit, id))
        }
        "category" -> PickDialog("분류 선택", categories.map { PickItem(it.id, it.name) }, draft.category, { picking = null }) { id ->
            if (id == "mixed") showReceipt = true
            val receipt = draft.receipt?.let { current ->
                if (id == "mixed" && draft.category.isNotBlank() && draft.category != "mixed")
                    current.copy(items = current.items.map { it.copy(category = it.category ?: draft.category) })
                else current
            }
            change(draft.copy(category = id, receipt = receipt))
        }
    }

    if (askDuplicate && state.duplicateWarning != null) AlertDialog(
        onDismissRequest = { askDuplicate = false },
        title = { Text("별개의 지출로 확정할까요?") },
        text = { Text(state.duplicateWarning) },
        dismissButton = { TextButton(onClick = { askDuplicate = false }) { Text("다시 확인") } },
        confirmButton = { TextButton(onClick = {
            askDuplicate = false
            actions.confirmDuplicate()
        }) { Text("별개로 확정") } },
    )

    if (discard || switchTo != null) AlertDialog(
        onDismissRequest = { discard = false; switchTo = null },
        title = { Text(if (serverDraft) "기기에서 편집한 내용을 버릴까요?" else "작성 중인 초안을 버릴까요?") },
        text = { Text(if (serverDraft) "이 휴대폰의 수정 내용만 지워요. 서버의 초안은 유지돼요."
            else "이 휴대폰에 자동 저장된 내용이 지워져요.") },
        dismissButton = { TextButton(onClick = { discard = false; switchTo = null }) { Text("계속 작성") } },
        confirmButton = {
            TextButton(onClick = {
                val next = switchTo
                discard = false
                switchTo = null
                if (next == null) actions.discardDraft()
                else change(ExpenseDraft(id = draft.id, date = draft.date, kind = next))
            }) { Text("버리기", color = colors.error) }
        },
    )
}

private fun ExpenseDraft.changePayment(choice: PaymentChoice, previous: PaymentChoice?, oldCurrency: String): ExpenseDraft {
    val current = currency.takeIf { kind == "expense" && (choice.kind == "card" || choice.assetId == null) }
    val chosen = current ?: choice.currency
    val changed = if (chosen == oldCurrency) this else changeCurrency(oldCurrency, chosen)
    return changed.copy(
        paymentId = choice.id, paymentName = choice.name, currency = if (draftRevision != null) chosen else current,
        toAssetId = toAssetId.takeIf { "asset:$it" != choice.id }, received = null,
        expenseDetails = changed.expenseDetails?.let { details ->
            details.copy(
                topup = details.topup.takeIf {
                    (previous?.assetId != null && previous.assetId == choice.assetId) ||
                        (draftRevision != null && previous == null && choice.assetId != null)
                },
                installmentMonths = details.installmentMonths.takeIf { choice.kind == "card" },
            )
        },
    )
}

private fun ExpenseDraft.changeCurrency(oldCurrency: String, next: String) = copy(
    currency = next,
    receipt = receipt?.let { if (it.currency == oldCurrency) it.copy(currency = next, total = null) else it },
    expenseDetails = if (kind == "expense") details().copy(krwAmount = null, valuationRate = null, valuationSource = null) else expenseDetails,
)

internal fun draftSummary(latest: ExpenseDraft, day: DayData?): String {
    val choices = day?.choices.orEmpty()
    val payment = choices.firstOrNull { it.id == latest.paymentId }
    val currency = latest.currency ?: payment?.currency
    val unit = expenseCurrencies(day).firstOrNull { it.id == currency }?.unit.orEmpty()
    val category = day?.categories?.firstOrNull { it.id == latest.category }?.name
    val details = latest.details()
    return listOfNotNull(
        latest.title.ifBlank { "거래명 미확인" },
        latest.amount.takeIf { it.isNotBlank() }?.let { "$it $unit" } ?: "금액 미확인",
        latest.date.ifBlank { "날짜 미확인" } + (latest.time?.let { " $it" } ?: ""),
        payment?.name ?: latest.paymentName?.ifBlank { null } ?: "결제수단 미확인",
        category,
        details.useDate.takeUnless { details.useDateFollowsPayment }?.let { "이용일 $it" },
        details.ownAmount?.let { "본인 부담액 $it" },
        details.krwAmount?.let { "원화 환산 ${it}원" },
        details.topup?.let { "충전 ${it.amount} → ${it.received}" },
        latest.receipt?.items?.joinToString(", ") { item ->
            val discounts = item.discounts.joinToString(" ") { "${it.name} −${it.amount}" }
            "${item.name} ${item.quantity}개 · ${item.unitPrice} $discounts".trim()
        }?.ifBlank { null },
        latest.receipt?.adjustments?.joinToString(", ") {
            it.name + (if (it.kind == "discount") " −" else " +") + it.amount
        }?.ifBlank { null },
        latest.memo.ifBlank { null },
    ).joinToString(" · ")
}

@Composable
private fun DraftConflictCard(latest: ExpenseDraft, day: DayData?) {
    Surface(modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = MaterialTheme.colorScheme.tertiaryContainer) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text("서버의 최신 초안", style = MaterialTheme.typography.titleMedium)
            Text(draftSummary(latest, day), style = MaterialTheme.typography.bodyMedium)
            Text("아래에는 이 휴대폰에서 편집한 내용을 남겨뒀어요. 빠진 내용을 반영하고 확정해 주세요.",
                style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun EditorConflictCard(current: RecordDetail) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = colors.tertiaryContainer,
        contentColor = colors.onTertiaryContainer,
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text("서버의 최신 거래", style = MaterialTheme.typography.titleMedium)
            Text(current.row.title, fontWeight = FontWeight.Bold)
            if (current.row.amount.isNotBlank()) Text(current.row.amount)
            if (current.row.subtitle.isNotBlank()) Text(current.row.subtitle, style = MaterialTheme.typography.bodySmall)
            Text("아래에는 이 휴대폰에서 편집한 내용을 남겨뒀어요. 두 내용을 확인한 뒤 저장할 수 있어요.",
                style = MaterialTheme.typography.bodySmall)
        }
    }
}

private val AmountInput = Regex("""[0-9]*(\.[0-9]*)?""")
internal fun validAmountInput(value: String) = value.length <= 18 && AmountInput.matches(value)

@Composable
private fun RecordKindPicker(active: String, enabled: Boolean, choose: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(color = colors.surfaceContainer, shape = PaperShape, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.selectableGroup().padding(4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            listOf("expense" to "지출", "income" to "수입", "transfer" to "이체·충전").forEach { (kind, label) ->
                val selected = kind == active
                Box(Modifier.weight(1f).clip(FieldShape)
                    .background(if (selected) colors.primaryContainer else colors.surfaceContainer)
                    .selectable(selected = selected, enabled = enabled, role = Role.Tab) {
                        if (!selected) choose(kind)
                    }
                    .heightIn(min = 44.dp), contentAlignment = Alignment.Center) {
                    Text(label, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                        style = MaterialTheme.typography.labelLarge,
                        color = if (selected) colors.onPrimaryContainer else colors.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
internal fun ChoiceField(label: String, value: String?, enabled: Boolean, glyph: Glyph, open: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick = open, enabled = enabled, shape = FieldShape, modifier = Modifier.fillMaxWidth(),
        color = colors.surfaceContainerLow, border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 49.dp).padding(horizontal = 12.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            LineIcon(glyph, Modifier.size(18.dp), tint = if (enabled) colors.primary else colors.onSurfaceVariant)
            Column(Modifier.weight(1f)) {
                Text(label, style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
                if (value != null) Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            }
            if (enabled) LineIcon(Glyph.Chevron, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
        }
    }
}

internal data class PickItem(val id: String, val label: String, val hint: String? = null)

@Composable
internal fun PickDialog(title: String, items: List<PickItem>, selected: String?, close: () -> Unit, choose: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    var query by rememberSaveable(title) { mutableStateOf("") }
    val filtered = items.filter {
        it.label.contains(query.trim(), ignoreCase = true) || it.hint?.contains(query.trim(), ignoreCase = true) == true
    }
    AlertDialog(
        onDismissRequest = close, title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                if (items.size > 9) OutlinedTextField(
                    query, { query = it }, Modifier.fillMaxWidth(), label = { Text("찾기") },
                    singleLine = true, shape = FieldShape,
                )
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 310.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    items(filtered, key = { it.id }) { option ->
                        val active = option.id == selected
                        Surface(
                            onClick = { close(); choose(option.id) }, modifier = Modifier.fillMaxWidth(), shape = FieldShape,
                            color = if (active) colors.primaryContainer else colors.surfaceContainerLow,
                        ) {
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 47.dp).padding(horizontal = 10.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text(option.label, style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = if (active) FontWeight.Bold else FontWeight.Normal)
                                    option.hint?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant) }
                                }
                                if (active) LineIcon(Glyph.Check, Modifier.size(17.dp), tint = colors.onPrimaryContainer)
                            }
                        }
                    }
                    if (filtered.isEmpty()) item { Text("해당하는 항목이 없어요", modifier = Modifier.padding(10.dp)) }
                }
            }
        },
        confirmButton = { TextButton(onClick = close) { Text("닫기") } },
    )
}
