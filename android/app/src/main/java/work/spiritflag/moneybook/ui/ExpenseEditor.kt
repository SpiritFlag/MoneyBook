package work.spiritflag.moneybook.ui

import android.app.TimePickerDialog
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
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.time.LocalTime
import java.util.Locale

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
    val income = draft.kind == "income"
    val transfer = draft.kind == "transfer"
    val label = when (draft.kind) {
        "income" -> "수입"
        "transfer" -> "이체·충전"
        else -> "지출"
    }
    val paymentChoices = day?.choices.orEmpty().filter { (!income && !transfer) || it.id.startsWith("asset:") }
    val from = paymentChoices.firstOrNull { it.id == draft.paymentId }
    val card = draft.kind == "expense" && from?.kind == "card"
    val unit = draft.currency ?: from?.currency ?: "KRW"
    val toChoices = day?.choices.orEmpty().filter { it.id.startsWith("asset:") && it.assetId != from?.assetId }
    val to = toChoices.firstOrNull { it.assetId == draft.toAssetId }
    val otherCurrency = from != null && to != null && from.currency != to.currency
    val mirroringTransfer = transfer && !otherCurrency && (draft.received.isNullOrBlank() ||
        draft.received.toBigDecimalOrNull()?.let { received -> draft.amount.toBigDecimalOrNull()?.compareTo(received) == 0 } == true)
    val hasReceiveAmount = transfer && (otherCurrency || !mirroringTransfer)
    val categories = (if (income) day?.incomeCategories else day?.categories).orEmpty().filter {
        it.id != "mixed" || draft.revision != null
    }
    val category = categories.firstOrNull { it.id == draft.category }
    val date = asDate(draft.date)
    val datePick = calendarAction(date) { actions.editDraft(draft.copy(date = it.toString())) }
    val context = LocalContext.current
    val amountFocus = remember(draft.id) { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    var picking by rememberSaveable(draft.id) { mutableStateOf<String?>(null) }
    var discard by rememberSaveable(draft.id) { mutableStateOf(false) }
    var switchTo by rememberSaveable(draft.id) { mutableStateOf<String?>(null) }

    LaunchedEffect(draft.id, draft.kind) {
        if (draft.revision == null && draft.amount.isEmpty() && !working) {
            withFrameNanos { }
            amountFocus.requestFocus()
            keyboard?.show()
        }
    }
    val complete = draft.amount.toBigDecimalOrNull()?.signum()?.let { sign -> if (income || transfer) sign > 0 else sign >= 0 } == true &&
        draft.title.isNotBlank() && draft.paymentId.isNotBlank() &&
        (transfer && !draft.toAssetId.isNullOrBlank() && (!hasReceiveAmount || draft.received?.toBigDecimalOrNull()?.signum() == 1) ||
            !transfer && draft.category.isNotBlank())

    Column(Modifier.fillMaxSize()) {
        ReaderHeader(
            if (draft.revision == null) "$label 기록" else "$label 수정",
            hint = if (state.draftPending) "저장 결과 확인 중" else "이 휴대폰에 초안 자동 저장",
            close = { if (!state.draftSaving) actions.closeEditor() },
        )
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp, 12.dp, 16.dp, 13.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (draft.revision == null && !state.draftPending) item {
                RecordKindPicker(
                    active = draft.kind,
                    enabled = !working,
                    choose = { next ->
                        if (draft.title.isNotBlank() || draft.amount.isNotBlank() || draft.memo.isNotBlank() ||
                            draft.paymentId.isNotBlank() || draft.category.isNotBlank() || !draft.toAssetId.isNullOrBlank() || draft.time != null
                        ) {
                            switchTo = next
                        } else {
                            actions.editDraft(ExpenseDraft(id = draft.id, date = draft.date, kind = next))
                        }
                    },
                )
            }
            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = colors.primaryContainer,
                ) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                        OutlinedTextField(
                            value = draft.amount,
                            onValueChange = { value ->
                                if (validAmountInput(value)) actions.editDraft(draft.copy(
                                    amount = value, received = draft.received.takeUnless { mirroringTransfer },
                                ))
                            },
                            modifier = Modifier.fillMaxWidth().focusRequester(amountFocus),
                            shape = FieldShape, label = { Text("금액") }, placeholder = { Text("0") },
                            suffix = { Text(currencyLabel(unit)) },
                            textStyle = MaterialTheme.typography.headlineSmall.copy(fontFamily = FontFamily.Serif, fontFeatureSettings = "tnum"),
                            enabled = !working, singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Next),
                        )
                    }
                }
            }
            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = colors.surfaceContainerLow,
                    border = BorderStroke(1.dp, colors.outlineVariant),
                ) {
                    Column(Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                        OutlinedTextField(
                            draft.title, { actions.editDraft(draft.copy(title = it.take(120))) }, Modifier.fillMaxWidth(), singleLine = true,
                            enabled = !working, shape = FieldShape, label = { Text("거래명") },
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                        )
                        ChoiceField(
                            label = when {
                                transfer -> "출금 자산"
                                income -> "입금 자산"
                                else -> "결제수단"
                            },
                            value = from?.name ?: draft.paymentName ?: draft.paymentId.takeIf { it.isNotBlank() }?.let { "현재 선택 유지" },
                            enabled = !working && paymentChoices.isNotEmpty(), glyph = Glyph.Wallet,
                        ) { picking = "payment" }
                        if (transfer) {
                            ChoiceField(
                                "도착 자산",
                                to?.name ?: draft.toAssetId?.takeIf { it.isNotBlank() }?.let { "현재 선택 유지" },
                                !working && toChoices.isNotEmpty(), Glyph.Transfer,
                            ) { picking = "target" }
                            if (hasReceiveAmount && to != null) OutlinedTextField(
                                draft.received.orEmpty(), { if (validAmountInput(it)) actions.editDraft(draft.copy(received = it)) },
                                Modifier.fillMaxWidth(), enabled = !working, singleLine = true, shape = FieldShape,
                                label = { Text("받은 금액") }, suffix = { Text(currencyLabel(to.currency)) },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            )
                        } else {
                            ChoiceField(
                                "분류", category?.name ?: draft.category.takeIf { it.isNotBlank() },
                                !working && categories.isNotEmpty(), Glyph.Ledger,
                            ) { picking = "category" }
                        }
                        if (card) ChoiceField("승인 통화", "$unit · ${currencyLabel(unit)}", !working && draft.revision == null, Glyph.Card) {
                            picking = "currency"
                        }
                        ChoiceField("날짜", date.format(spokenDay), !working, Glyph.Calendar, datePick)
                        if (!working && day == null && state.dayError != null) {
                            TextButton(onClick = actions.refreshDay) { Text("결제수단·분류 다시 불러오기") }
                        }
                    }
                }
            }
            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = colors.surfaceContainerLow,
                    border = BorderStroke(1.dp, colors.outlineVariant),
                ) {
                    Column(Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.weight(1f)) {
                                ChoiceField("시각 (선택)", draft.time, !working, Glyph.Calendar) {
                                    val time = draft.time?.let { runCatching { LocalTime.parse(it) }.getOrNull() } ?: LocalTime.now()
                                    TimePickerDialog(context, { _, hour, minute ->
                                        val text = String.format(Locale.ROOT, "%02d:%02d", hour, minute)
                                        actions.editDraft(draft.copy(time = text))
                                    }, time.hour, time.minute, true).show()
                                }
                            }
                            if (draft.time != null && !working) {
                                IconButton(onClick = { actions.editDraft(draft.copy(time = null)) }) {
                                    LineIcon(Glyph.Close, label = "시각 지우기")
                                }
                            }
                        }
                        OutlinedTextField(
                            draft.memo, { actions.editDraft(draft.copy(memo = it.take(2_000))) },
                            Modifier.fillMaxWidth(), minLines = 2, maxLines = 6, shape = FieldShape, enabled = !working,
                            label = { Text("메모 (선택)") },
                        )
                    }
                }
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Column(Modifier.fillMaxWidth().background(colors.surface).padding(horizontal = 14.dp, vertical = 7.dp)) {
            state.draftError?.let { Text(it, Modifier.padding(horizontal = 3.dp, vertical = 6.dp), color = colors.error, style = MaterialTheme.typography.bodySmall) }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                if (!state.draftPending) TextButton(onClick = { discard = true }, enabled = !state.draftSaving) {
                    Text("초안 버리기")
                }
                Button(
                    onClick = {
                        keyboard?.hide()
                        actions.saveDraft()
                    },
                    modifier = Modifier.weight(1f).heightIn(min = 49.dp), shape = FieldShape,
                    enabled = !state.draftSaving && (complete || state.draftPending),
                ) {
                    if (state.draftSaving) {
                        CircularProgressIndicator(Modifier.size(17.dp), strokeWidth = 2.dp)
                    } else LineIcon(Glyph.Check, Modifier.padding(end = 5.dp), tint = colors.onPrimary)
                    Text(
                        if (state.draftSaving) " 저장 중" else if (state.draftPending) "저장 다시 확인" else "저장",
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        }
    }

    when (picking) {
        "payment" -> PickDialog("결제수단 선택", paymentChoices.map { PickItem(it.id, it.name, currencyLabel(it.currency)) }, draft.paymentId, { picking = null }) { id ->
            val choice = paymentChoices.firstOrNull { it.id == id }
            val currency = if (draft.revision != null || choice?.kind == "card") draft.currency else null
            actions.editDraft(draft.copy(paymentId = id, paymentName = choice?.name, currency = currency,
                toAssetId = draft.toAssetId.takeIf { "asset:$it" != id }, received = null))
        }
        "target" -> PickDialog("도착 자산 선택", toChoices.mapNotNull { choice ->
            choice.assetId?.let { PickItem(it, choice.name, currencyLabel(choice.currency)) }
        }, draft.toAssetId, { picking = null }) { id -> actions.editDraft(draft.copy(toAssetId = id, received = null)) }
        "currency" -> PickDialog("승인 통화", listOf(
            PickItem("KRW", "한국 원", "KRW"), PickItem("USD", "미국 달러", "USD"),
            PickItem("JPY", "일본 엔", "JPY"), PickItem("EUR", "유로", "EUR"),
        ), unit, { picking = null }) { id -> actions.editDraft(draft.copy(currency = id)) }
        "category" -> PickDialog("분류 선택", categories.map { PickItem(it.id, it.name) }, draft.category, { picking = null }) { id ->
            actions.editDraft(draft.copy(category = id))
        }
    }

    if (discard || switchTo != null) AlertDialog(
        onDismissRequest = { discard = false; switchTo = null },
        title = { Text("작성 중인 초안을 버릴까요?") },
        text = { Text("이 휴대폰에 자동 저장된 내용이 지워져요.") },
        dismissButton = { TextButton(onClick = { discard = false; switchTo = null }) { Text("계속 작성") } },
        confirmButton = {
            TextButton(onClick = {
                val next = switchTo
                discard = false
                switchTo = null
                if (next == null) actions.discardDraft()
                else actions.editDraft(ExpenseDraft(id = draft.id, date = draft.date, kind = next))
            }) { Text("버리기", color = colors.error) }
        },
    )
}

private val AmountInput = Regex("[0-9]*(\\.[0-9]*)?")
private fun validAmountInput(value: String) = value.length <= 18 && AmountInput.matches(value)

private fun currencyLabel(currency: String) = when (currency) {
    "KRW" -> "원"
    "JPY" -> "엔"
    "USD" -> "달러"
    "EUR" -> "유로"
    else -> currency
}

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
private fun ChoiceField(label: String, value: String?, enabled: Boolean, glyph: Glyph, open: () -> Unit) {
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

private data class PickItem(val id: String, val label: String, val hint: String? = null)

@Composable
private fun PickDialog(title: String, items: List<PickItem>, selected: String?, close: () -> Unit, choose: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    var query by rememberSaveable(title) { mutableStateOf("") }
    val filtered = items.filter { it.label.contains(query.trim(), ignoreCase = true) }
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
