package work.spiritflag.moneybook.ui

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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.util.UUID

private val managementTitles = mapOf(
    "asset" to "자산",
    "card" to "카드",
    "currency" to "게임 재화",
    "asset-visibility" to "자산 표시",
    "asset-order" to "자산 순서",
)

private val nativeAssetKinds = listOf(
    "account" to "계좌", "cash" to "현금", "stored" to "충전 잔액·재화",
    "transport" to "교통카드", "receivable" to "미수금",
)

internal fun nativeManagementDraft(kind: String, date: String, raw: String? = null): ExpenseDraft {
    val existing = raw?.let { runCatching { JSONObject(it) }.getOrNull() }
    val value = when (kind) {
        "asset" -> JSONObject()
            .put("name", "").put("kind", "account").put("currency", "KRW")
            .put("openingDate", date).put("openingBalance", JSONObject.NULL)
            .put("valuationRate", JSONObject.NULL).put("rateDate", date).put("memo", "")
        "card" -> JSONObject().put("name", "").put("issuer", "").put("kind", "credit").put("assetId", JSONObject.NULL)
        "currency" -> JSONObject().put("code", "").put("fixedRate", "")
        "asset-visibility" -> JSONObject().put("hidden", false)
        "asset-order" -> JSONObject().put("ids", JSONArray()).put("expectedIds", JSONArray())
        else -> JSONObject()
    }
    if (existing != null) existing.keys().forEach { key -> value.put(key, existing.get(key)) }
    val id = existing?.string("id")?.takeIf(String::isNotBlank)
        ?: existing?.string("code")?.takeIf(String::isNotBlank)
        ?: UUID.randomUUID().toString()
    val revision = existing?.optInt("revision", 0)?.takeIf { it > 0 }
    val title = value.string("name").ifBlank { value.string("code") }.ifBlank { managementTitles[kind].orEmpty() }
    return ExpenseDraft(id = id, date = date, title = title, kind = kind, revision = revision, operationJson = value.toString())
}

@Composable
internal fun NativeManagementEditor(state: AppState, actions: AppActions) {
    val draft = state.draft ?: return
    val value = draft.operationJson?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return
    val colors = MaterialTheme.colorScheme
    val enabled = !state.draftSaving && !state.draftPending
    val name = managementTitles[draft.kind] ?: "관리"
    val currencies = expenseCurrencies(state.day, value.string("currency").takeIf(String::isNotBlank))
    val problem = managementProblem(draft.kind, value, currencies)
    var discard by rememberSaveable(draft.id) { mutableStateOf(false) }

    fun update(next: JSONObject) {
        actions.editDraft(draft.copy(
            title = next.string("name").ifBlank { next.string("code") }.ifBlank { name },
            operationJson = next.toString(),
        ))
    }

    val title = when (draft.kind) {
        "asset-order", "asset-visibility" -> name
        else -> "$name ${if (draft.revision == null) "추가" else "수정"}"
    }
    Column(Modifier.fillMaxSize()) {
        ReaderHeader(title, hint = "이 휴대폰에 초안 자동 저장", close = { if (!state.draftSaving) actions.closeEditor() })
        LazyColumn(
            Modifier.weight(1f), contentPadding = PaddingValues(16.dp, 12.dp, 16.dp, 15.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            state.conflictRecord?.let { record ->
                item(key = "management-conflict") {
                    OperationSection("서버의 최신 기록") {
                        Text(record.row.title, style = MaterialTheme.typography.titleMedium)
                        if (record.row.subtitle.isNotBlank()) Text(record.row.subtitle)
                        Text("아래에서 이 휴대폰의 편집 내용을 확인한 뒤에만 저장할 수 있어요.",
                            style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                    }
                }
            }
            if (draft.kind == "asset") {
                item(key = "asset-basics") { AssetBasics(value, currencies, enabled, ::update) }
                item(key = "asset-balance") { AssetOpeningBalance(value, currencies, enabled, ::update) }
                item(key = "asset-valuation") { AssetValuation(value, currencies, enabled, ::update) }
                item(key = "asset-memo") {
                    OperationSection("메모") {
                        OutlinedTextField(value.string("memo"), { update(value.with("memo", it.take(1000))) },
                            Modifier.fillMaxWidth(), label = { Text("자산 메모 (선택)") }, minLines = 2,
                            maxLines = 6, enabled = enabled, shape = FieldShape)
                    }
                }
            } else if (draft.kind == "card") {
                item(key = "card-details") { CardDetails(value, state.day, enabled, ::update) }
            } else if (draft.kind == "currency") {
                item(key = "game-currency") { CurrencyDetails(value, draft.revision != null, enabled, ::update) }
            } else if (draft.kind == "asset-visibility") {
                item(key = "asset-visibility") {
                    OperationSection(value.string("name").ifBlank { "자산 표시" }) {
                        OperationCheck("자산 현황과 새 거래 선택에서 숨기기", value.optBoolean("hidden"), enabled) {
                            update(value.with("hidden", it))
                        }
                        Text("숨긴 자산의 기존 거래와 원장은 계속 확인할 수 있어요.",
                            style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                    }
                }
            } else if (draft.kind == "asset-order") {
                val ids = value.arrayStrings("ids")
                val names = value.optJSONObject("names")
                item(key = "asset-order-guide") {
                    OperationSection("표시 순서") {
                        Text("화살표로 자산을 위아래로 옮길 수 있어요. 저장하면 기본 표시 순서가 바뀌어요.",
                            style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                    }
                }
                itemsIndexed(ids, key = { _, id -> id }) { index, id ->
                    AssetOrderRow(
                        title = names?.string(id)?.takeIf(String::isNotBlank)
                            ?: state.day?.assets?.firstOrNull { it.id == id }?.name ?: id,
                        canMoveUp = enabled && index > 0, canMoveDown = enabled && index < ids.lastIndex,
                    ) { offset ->
                        val ordered = ids.toMutableList()
                        ordered.add(index + offset, ordered.removeAt(index))
                        update(value.with("ids", JSONArray(ordered)))
                    }
                }
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Column(
            Modifier.fillMaxWidth().background(colors.surface).padding(horizontal = 14.dp, vertical = 7.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            (state.draftError ?: problem)?.let {
                Text(it, color = colors.error, style = MaterialTheme.typography.bodySmall)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                if (!state.draftPending) TextButton(onClick = { discard = true }, enabled = enabled) { Text("초안 버리기") }
                Button(
                    onClick = actions.saveDraft, enabled = !state.draftSaving && (state.draftPending || problem == null),
                    shape = FieldShape, modifier = Modifier.weight(1f).heightIn(min = 50.dp),
                ) {
                    Text(when {
                        state.draftSaving -> "저장 중"
                        state.draftPending -> "저장 다시 확인"
                        state.conflictRecord != null -> "검토한 내용 저장"
                        state.offline -> "기기에 저장"
                        else -> "저장"
                    })
                }
            }
        }
    }
    if (discard) AlertDialog(
        onDismissRequest = { discard = false },
        title = { Text("작성 중인 초안을 버릴까요?") },
        dismissButton = { TextButton(onClick = { discard = false }) { Text("계속 작성") } },
        confirmButton = { TextButton(onClick = { discard = false; actions.discardDraft() }) { Text("버리기") } },
    )
}

@Composable
private fun AssetBasics(value: JSONObject, currencies: List<CurrencyChoice>, enabled: Boolean, update: (JSONObject) -> Unit) {
    val kind = value.string("kind")
    val linked = value.optBoolean("linked")
    val canReclassify = kind == "stored" || kind == "transport"
    OperationSection("자산 정보") {
        OperationField("자산 이름", value.string("name"), enabled = enabled) { update(value.with("name", it.take(80))) }
        OperationSelect(
            "자산 종류", kind, nativeAssetKinds.filter { !linked || !canReclassify || it.first in setOf("stored", "transport") },
            enabled && (!linked || canReclassify),
        ) {
            val next = value.with("kind", it)
            if (it == "transport") next.put("currency", "KRW").put("valuationRate", JSONObject.NULL)
            update(next)
        }
        OperationSelect("자산 통화·재화", value.string("currency"), currencies.map { it.id to it.name }, enabled && !linked && kind != "transport") {
            update(value.with("currency", it).put("valuationRate", JSONObject.NULL))
        }
        if (linked) Text(
            if (canReclassify) "거래를 보존하면서 충전 잔액과 교통카드 분류를 바꿀 수 있어요."
            else "연결된 거래가 있어 자산의 종류와 단위를 유지해요.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun AssetOpeningBalance(value: JSONObject, currencies: List<CurrencyChoice>, enabled: Boolean, update: (JSONObject) -> Unit) {
    val currency = currencies.getCurrency(value.string("currency"))
    OperationSection("잔액 기준") {
        ManagementDate("잔액 기준일", value.string("openingDate"), enabled) { update(value.with("openingDate", it)) }
        val balance = value.string("openingBalance")
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                OperationField("기준잔액 · ${currency.unit}", balance, numeric = true, enabled = enabled, placeholder = "미확인") {
                    if (it.length <= 19 && signedInput.matches(it)) update(value.with("openingBalance", it.takeIf(String::isNotEmpty)))
                }
            }
            TextButton(
                onClick = {
                    val next = if (balance.startsWith("-")) balance.drop(1) else "-$balance"
                    update(value.with("openingBalance", next.takeIf(String::isNotEmpty)))
                },
                enabled = enabled,
            ) { Text(if (balance.startsWith("-")) "양수" else "음수") }
        }
        Text("기준일 시작 시점의 잔액을 입력해요. 모르면 비워 두세요.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun AssetValuation(value: JSONObject, currencies: List<CurrencyChoice>, enabled: Boolean, update: (JSONObject) -> Unit) {
    val currency = currencies.getCurrency(value.string("currency"))
    OperationSection("현재 원화 평가") {
        when {
            currency.id == "KRW" -> Text("1원 = 1원", style = MaterialTheme.typography.bodyMedium)
            currency.fixedRate != null -> Text("1 ${currency.unit} = ${currency.fixedRate}원 · 고정 환율",
                style = MaterialTheme.typography.bodyMedium)
            else -> {
                OperationField("평가 환율 · 1 ${currency.unit}당 원", value.string("valuationRate"),
                    numeric = true, enabled = enabled, placeholder = "미확인") {
                    if (validAmountInput(it)) update(value.with("valuationRate", it.takeIf(String::isNotEmpty)))
                }
                ManagementDate("환율 기준일", value.string("rateDate"), enabled) { update(value.with("rateDate", it)) }
                Text("현재 보유량의 원화 가치에 적용해요.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun CardDetails(value: JSONObject, day: DayData?, enabled: Boolean, update: (JSONObject) -> Unit) {
    val kind = value.string("kind")
    val assetId = value.string("assetId")
    val accounts = day?.choices.orEmpty().filter { it.kind == "account" && it.assetId != null && it.id.startsWith("asset:") }
        .map { it.assetId.orEmpty() to it.name }
        .let { if (assetId.isNotEmpty() && it.none { option -> option.first == assetId }) it + (assetId to "연결된 계좌") else it }
    val linked = value.optBoolean("linked")
    OperationSection("카드 정보") {
        OperationField("카드 이름", value.string("name"), enabled = enabled) { update(value.with("name", it.take(80))) }
        OperationField("카드사 (선택)", value.string("issuer"), enabled = enabled) { update(value.with("issuer", it.take(80))) }
        OperationSelect("카드 종류", kind, listOf("credit" to "신용카드", "debit" to "체크카드"), enabled && !linked) {
            update(value.with("kind", it).put("assetId", if (it == "debit" && kind == "debit") assetId else JSONObject.NULL))
        }
        if (kind == "debit") {
            OperationSelect("연결 계좌", assetId, accounts, enabled && !linked) { update(value.with("assetId", it)) }
            Text("체크카드 사용 금액은 연결 계좌에 반영돼요.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun CurrencyDetails(value: JSONObject, existing: Boolean, enabled: Boolean, update: (JSONObject) -> Unit) {
    OperationSection("재화 정보") {
        OperationField("재화 코드", value.string("code"), enabled = enabled && !existing) { update(value.with("code", it.take(40))) }
        OperationField("표시 이름 (선택)", value.string("name"), enabled = enabled) { update(value.withOptional("name", it.take(60))) }
        OperationField("표시 단위 (선택)", value.string("unit"), enabled = enabled) { update(value.withOptional("unit", it.take(20))) }
        OperationField("고정 환율 · 1단위당 원", value.string("fixedRate"), numeric = true, enabled = enabled) {
            if (validAmountInput(it)) update(value.with("fixedRate", it))
        }
    }
}

@Composable
private fun ManagementDate(label: String, date: String, enabled: Boolean, update: (String) -> Unit) {
    val selected = asDate(date)
    ChoiceField(label, selected.format(spokenDay), enabled, Glyph.Calendar, calendarAction(selected) { update(it.toString()) })
}

@Composable
private fun AssetOrderRow(title: String, canMoveUp: Boolean, canMoveDown: Boolean, move: (Int) -> Unit) {
    EditorPaper {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            IconButton(onClick = { move(-1) }, enabled = canMoveUp) { LineIcon(Glyph.ArrowUp, label = "$title 위로") }
            IconButton(onClick = { move(1) }, enabled = canMoveDown) { LineIcon(Glyph.ArrowDown, label = "$title 아래로") }
        }
    }
}

private val signedInput = Regex("""-?\d*(\.\d*)?""")
private val exactSignedAmount = Regex("""-?\d+(\.\d+)?""")
private val managementRate = Regex("""\d{1,9}(\.\d{1,8})?""")
private val nonGameCodes = setOf("KRW", "USD", "JPY", "EUR")
private val legacyGameCodes = setOf("MYR", "HKD")

private fun managementProblem(kind: String, value: JSONObject, currencies: List<CurrencyChoice>): String? {
    if (kind == "asset" || kind == "card") {
        if (value.string("name").isBlank()) return if (kind == "card") "카드 이름을 입력해 주세요." else "자산 이름을 입력해 주세요."
    }
    if (kind == "asset") {
        val opening = value.string("openingBalance")
        val currency = currencies.getCurrency(value.string("currency"))
        val amount = opening.takeIf(exactSignedAmount::matches)?.toBigDecimalOrNull()
        if (opening.isNotEmpty() && (amount == null || amount.scale() > currency.digits ||
                amount.abs().movePointRight(currency.digits) > BigDecimal("1000000000000"))) return "기준잔액의 숫자와 소수 자릿수를 확인해 주세요."
        val rate = value.string("valuationRate")
        if (currency.id != "KRW" && rate.isNotEmpty() && !managementRate.matches(rate)) return "평가 환율의 자릿수를 확인해 주세요."
    }
    if (kind == "card" && value.string("kind") == "debit" && value.string("assetId").isBlank()) return "체크카드에 연결할 계좌를 선택해 주세요."
    if (kind == "currency") {
        val code = value.string("code")
        if (code.isBlank() || code.first().isWhitespace() || ':' in code || code in nonGameCodes) return "재화 코드를 확인해 주세요."
        if (code in legacyGameCodes && value.optInt("revision", 0) <= 0) return "재화 코드를 확인해 주세요."
        if (!managementRate.matches(value.string("fixedRate"))) return "고정 환율의 자릿수를 확인해 주세요."
    }
    if (kind == "asset-order" && value.arrayStrings("ids").isEmpty()) return "순서를 바꿀 자산이 없어요."
    return null
}

private fun JSONObject.string(key: String) = if (isNull(key)) "" else optString(key)
private fun JSONObject.with(key: String, value: Any?) = JSONObject(toString()).put(key, value ?: JSONObject.NULL)
private fun JSONObject.withOptional(key: String, value: String): JSONObject = JSONObject(toString()).apply {
    if (value.isBlank()) remove(key) else put(key, value)
}
private fun JSONObject.arrayStrings(key: String): List<String> {
    val array = optJSONArray(key) ?: return emptyList()
    return List(array.length()) { array.getString(it) }
}
