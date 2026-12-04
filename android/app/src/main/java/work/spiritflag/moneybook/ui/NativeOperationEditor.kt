package work.spiritflag.moneybook.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

@Composable
internal fun NativeOperationMenu(close: () -> Unit, open: (String) -> Unit) {
    AlertDialog(
        onDismissRequest = close,
        title = { Text("다른 기록") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                nativeOperationNames.forEach { (kind, title) ->
                    TextButton(onClick = { close(); open("full:$kind") }, modifier = Modifier.fillMaxWidth()) {
                        Text(title)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = close) { Text("닫기") } },
    )
}

@Composable
internal fun NativeOperationEditor(state: AppState, actions: AppActions) {
    val draft = state.draft ?: return
    val raw = draft.operationJson ?: return
    val value = remember(raw) { JSONObject(raw) }
    val statement = draft.kind == "statement-payment"
    val kind = value.optString("kind")
    val title = if (statement) "카드대금 납부" else nativeOperationNames[kind] ?: draft.title
    val enabled = !state.draftSaving && !state.draftPending
    val assets = state.day?.assets.orEmpty().map { it.id to it.name }
    val accounts = state.day?.choices.orEmpty().filter { it.kind == "account" && it.currency == "KRW" }
        .mapNotNull { choice -> choice.assetId?.let { it to choice.name } }
    val currencies = state.day?.currencies.orEmpty().map { it.id to it.name }
    val expenses = state.day?.operationExpenseChoices.orEmpty()
    val tolls = state.day?.operationTollChoices.orEmpty()
    var confirmDiscard by rememberSaveable(draft.id) { mutableStateOf(false) }

    fun change(patch: JSONObject.() -> Unit) {
        val next = JSONObject(value.toString()).apply(patch)
        if (kind == "toll") {
            val amounts = next.optJSONArray("rows")?.entries().orEmpty().map { it.optString("amount").toLongOrNull() }
            if (amounts.all { it != null }) next.put("amount", amounts.filterNotNull().sum().toString())
        }
        actions.editDraft(draft.copy(
            title = if (statement) draft.title else next.optString("title"),
            date = if (statement) draft.date else next.optString("date", draft.date),
            operationJson = next.toString(),
        ))
    }

    Column(Modifier.fillMaxSize()) {
        ReaderHeader(title, hint = "작성 중인 값은 휴대폰에 저장돼요", close = actions.closeEditor)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            state.conflictRecord?.let { latest ->
                if (statement) {
                    val payment = latest.draft?.operationJson?.let(::JSONObject)?.optJSONObject("payment")
                    val accountId = payment?.optString("assetId")
                    val accountName = assets.firstOrNull { it.first == accountId }?.second ?: accountId
                    val savedPayment = if (payment == null) "납부 기록 없음" else
                        listOf(payment.optString("date"), payment.text("time"), accountName.orEmpty(),
                            payment.optString("amount") + "원").filter(String::isNotBlank).joinToString(" · ")
                    StatusCard("현재 서버의 납부 내역", savedPayment)
                } else {
                    StatusCard("현재 서버 기록", listOf(latest.row.title, latest.row.amount, latest.row.date)
                        .filterNotNull().joinToString(" · "))
                }
            }
            if (statement) {
                val expected = if (value.isNull("expectedAmount")) "" else value.optString("expectedAmount")
                OperationPayment(
                    title = "실제 카드대금 출금", value = value.optJSONObject("payment"),
                    date = draft.date, accounts = accounts, defaultAmount = expected, enabled = enabled,
                ) { payment -> change { put("payment", payment ?: JSONObject.NULL) } }
            } else {
                OperationSection("기본 기록") {
                    OperationField("거래명", value.optString("title"), enabled = enabled) { text -> change { put("title", text) } }
                    OperationField("날짜", value.optString("date"), enabled = enabled, placeholder = "YYYY-MM-DD") { text ->
                        change {
                            val previous = optString("date")
                            put("date", text)
                            if (kind == "transfer") updateRows("rows") { rows ->
                                rows.map { row -> if (row.optString("date") == previous) row.put("date", text) else row }
                            }
                        }
                    }
                    if (kind != "transit") NativeTimeField("시각 (선택)", value.text("time").ifBlank { null }, enabled, allowSeconds = true) { text ->
                        change { putNullable("time", text.orEmpty()) }
                    }
                    if (kind in setOf("income", "recovery")) OperationSelect("통화", value.optString("currency"), currencies, enabled) { text ->
                        change { put("currency", text); put("assetId", "") }
                    }
                    if (kind !in setOf("transfer", "transit", "toll", "template")) {
                        OperationField("금액", value.optString("amount"), numeric = true, enabled = enabled) { text -> change { put("amount", text) } }
                    }
                    val candidates = when (kind) {
                        "transit" -> state.day?.assets.orEmpty().filter { it.kind == "transport" || it.kind == "stored" }
                            .map { it.id to it.name }
                        "income", "recovery" -> state.day?.choices.orEmpty()
                            .filter { it.id.startsWith("asset:") && it.currency == value.optString("currency") }
                            .mapNotNull { choice -> choice.assetId?.let { it to choice.name } }
                        "insurance", "toll-payment" -> assets
                        else -> emptyList()
                    }
                    if (kind in setOf("income", "recovery", "insurance", "toll-payment", "transit")) {
                        OperationSelect("자산", value.optString("assetId"), candidates, enabled) { id -> change { put("assetId", id) } }
                    }
                    if (kind == "income") {
                        OperationSelect("수입 종류", value.optString("incomeCategory"),
                            state.day?.incomeCategories.orEmpty().map { it.id to it.name }, enabled) { next ->
                            change { put("incomeCategory", next) }
                        }
                    }
                }
                when (kind) {
                    "transfer", "toll" -> MovementRows(value, state.day, kind == "toll", enabled, ::change)
                    "recovery", "insurance", "toll-payment" -> AllocationRows(value, if (kind == "toll-payment") tolls else expenses, enabled, ::change)
                    "cancel" -> CancelFields(value, draft.date, expenses, accounts, enabled, ::change)
                    "transit" -> if (value.has("journey")) JourneyFields(value, assets, enabled, ::change)
                        else MovementRows(value, state.day, true, enabled, ::change)
                    "template" -> StatusCard("템플릿에 보관된 상품과 결제 정보는 거래 입력에서 불러올 수 있어요.")
                }
                OperationSection("메모") {
                    OperationField("메모", value.optString("memo"), enabled = enabled) { text -> change { put("memo", text) } }
                }
            }
            state.draftError?.let { StatusCard(it) }
        }
        Row(Modifier.fillMaxWidth().padding(13.dp), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            if (!state.draftPending) TextButton(onClick = { confirmDiscard = true }, enabled = enabled) { Text("초안 버리기") }
            Button(
                onClick = actions.saveDraft, enabled = !state.draftSaving, modifier = Modifier.weight(1f),
                shape = FieldShape,
            ) { Text(if (state.draftSaving) "저장 중" else if (state.offline) "기기에 저장" else "저장") }
        }
    }
    if (confirmDiscard) AlertDialog(
        onDismissRequest = { confirmDiscard = false },
        title = { Text("작성 중인 초안을 버릴까요?") },
        dismissButton = { TextButton(onClick = { confirmDiscard = false }) { Text("돌아가기") } },
        confirmButton = { TextButton(onClick = { confirmDiscard = false; actions.discardDraft() }) { Text("버리기") } },
    )
}

@Composable
internal fun OperationSection(label: String, content: @Composable () -> Unit) {
    Surface(shape = PaperShape, color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(
            Modifier.fillMaxWidth().padding(15.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(label, style = MaterialTheme.typography.titleMedium)
            content()
        }
    }
}

@Composable
internal fun OperationField(
    label: String,
    value: String,
    numeric: Boolean = false,
    enabled: Boolean = true,
    placeholder: String? = null,
    change: (String) -> Unit,
) {
    OutlinedTextField(
        value = value,
        onValueChange = change,
        modifier = Modifier.fillMaxWidth(),
        enabled = enabled,
        singleLine = true,
        label = { Text(label) },
        placeholder = { placeholder?.let { Text(it) } },
        keyboardOptions = KeyboardOptions(keyboardType = if (numeric) KeyboardType.Decimal else KeyboardType.Text),
        shape = FieldShape,
    )
}

@Composable
internal fun OperationSelect(
    label: String,
    selected: String,
    options: List<Pair<String, String>>,
    enabled: Boolean,
    choose: (String) -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth()) {
        OutlinedButton(onClick = { open = true }, enabled = enabled && options.isNotEmpty(),
            shape = FieldShape, modifier = Modifier.fillMaxWidth()) {
            Text(options.firstOrNull { it.first == selected }?.second ?: selected.ifBlank { label }, Modifier.weight(1f))
            LineIcon(Glyph.Chevron, label = label)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (id, name) ->
                DropdownMenuItem(text = { Text(name) }, onClick = { open = false; choose(id) })
            }
        }
    }
}

@Composable
internal fun OperationCheck(label: String, value: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked = value, onCheckedChange = change, enabled = enabled)
        Text(label, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun OperationPayment(
    title: String,
    value: JSONObject?,
    date: String,
    accounts: List<Pair<String, String>>,
    defaultAmount: String,
    enabled: Boolean,
    change: (JSONObject?) -> Unit,
) {
    OperationSection(title) {
        OperationCheck("실제 입출금 연결", value != null, enabled) { checked ->
            change(if (checked) newRecordPayment(date, defaultAmount) else null)
        }
        if (value != null) {
            fun field(key: String, text: String) { change(JSONObject(value.toString()).putNullable(key, text)) }
            OperationSelect("계좌 선택", value.optString("assetId"), accounts, enabled) { field("assetId", it) }
            OperationField("실제 금액", value.optString("amount"), numeric = true, enabled = enabled) { field("amount", it) }
            OperationField("입출금일", value.optString("date"), enabled = enabled) { field("date", it) }
            NativeTimeField("시각 (선택)", value.text("time").ifBlank { null }, enabled, allowSeconds = true) { field("time", it.orEmpty()) }
        }
    }
}

@Composable
private fun CancelFields(
    value: JSONObject, date: String, expenses: List<OperationLinkChoice>,
    accounts: List<Pair<String, String>>, enabled: Boolean, change: (JSONObject.() -> Unit) -> Unit,
) {
    OperationSection("원승인과 취소 방식") {
        OperationSelect("원승인 선택", value.optString("sourceId"),
            expenses.filter { it.paymentKind == "card" || it.id == value.optString("sourceId") }
                .map { it.id to it.choiceLabel() }, enabled) { id ->
            change {
                put("sourceId", id)
                val reference = expenses.firstOrNull { it.id == id }
                reference?.revision?.let { put("sourceRevision", it) } ?: remove("sourceRevision")
            }
        }
        OperationSelect("취소 범위", value.optString("cancelScope"), listOf("full" to "전액 취소", "partial" to "부분 취소"), enabled) { next ->
            change { put("cancelScope", next) }
        }
        OperationSelect("취소 처리", value.optString("cancelRoute"),
            listOf("exclude" to "대금 출금 전", "credit" to "다음 명세서 차감", "refund" to "계좌 환급"), enabled) { next ->
            change { put("cancelRoute", next); if (next != "refund") put("payment", JSONObject.NULL) }
        }
        if (value.optString("cancelRoute") == "credit") {
            OperationField("반영할 청구월", value.optString("month"), enabled = enabled, placeholder = "YYYY-MM") { month ->
                change { put("month", month) }
            }
        }
    }
    if (value.optString("cancelRoute") == "refund") {
        OperationPayment("실제 환급", value.optJSONObject("payment"), date, accounts, value.optString("amount"), enabled) { next ->
            change { put("payment", next ?: JSONObject.NULL) }
        }
    }
}

@Composable
private fun AllocationRows(
    value: JSONObject, references: List<OperationLinkChoice>, enabled: Boolean, change: (JSONObject.() -> Unit) -> Unit,
) {
    val kind = value.optString("kind")
    value.optJSONArray("allocations")?.entries().orEmpty().forEachIndexed { index, row ->
        fun edit(key: String, next: Any) {
            change { updateRow("allocations", index, JSONObject(row.toString()).put(key, next)) }
        }
        OperationSection("정산 항목 " + (index + 1)) {
            val selected = row.optString("targetId")
            OperationSelect("원거래 선택", selected, references.map { it.id to it.choiceLabel() }, enabled) { id ->
                change {
                    updateRow("allocations", index, JSONObject(row.toString()).put("targetId", id)
                        .put("itemId", "").put("excludedItemIds", JSONArray()))
                }
            }
            OperationField("귀속액", row.optString("amount"), numeric = true, enabled = enabled) { edit("amount", it) }
            if (kind == "insurance") {
                OperationField("자기부담금", row.optString("deductible"), numeric = true, enabled = enabled) { edit("deductible", it) }
                val items = references.firstOrNull { it.id == selected }?.items.orEmpty()
                if (row.optString("itemId").isNotBlank()) {
                    OperationSelect("귀속 상품", row.optString("itemId"), listOf("" to "거래 전체") + items, enabled) { edit("itemId", it) }
                } else {
                    val excluded = row.optJSONArray("excludedItemIds")?.let { array ->
                        (0 until array.length()).map { array.getString(it) }.toSet()
                    }.orEmpty()
                    items.forEach { (id, name) ->
                        OperationCheck("비해당 · $name", id in excluded, enabled) { checked ->
                            edit("excludedItemIds", JSONArray((if (checked) excluded + id else excluded - id).toList()))
                        }
                    }
                }
            }
            TextButton(onClick = { change { updateRows("allocations") { rows -> rows.filterIndexed { at, _ -> at != index } } } },
                enabled = enabled) { Text("항목 삭제") }
        }
    }
    TextButton(onClick = { change { updateRows("allocations") { it + newOperationAllocation() } } }, enabled = enabled) { Text("정산 항목 추가") }
    if (kind == "recovery") {
        OperationCheck("귀속액을 넘는 잔돈을 기타 수입으로 기록", value.optBoolean("recoverySurplusAsIncome"), enabled) { checked ->
            change { put("recoverySurplusAsIncome", checked) }
        }
    }
}

private fun OperationLinkChoice.choiceLabel(): String = (title + " · " + date).trimEnd(' ', '·')
internal fun JSONObject.text(key: String): String = if (isNull(key)) "" else optString(key)
internal fun JSONObject.putNullable(key: String, value: String) = put(key, value.ifBlank { null } ?: JSONObject.NULL)
