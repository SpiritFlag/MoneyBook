package work.spiritflag.moneybook.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import java.math.BigDecimal
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.time.YearMonth
import java.time.ZoneId
import java.util.Locale
import java.util.UUID

@Composable
internal fun AssetsPage(state: AppState, actions: AppActions) {
    val day = state.day
    val colors = MaterialTheme.colorScheme
    var managing by rememberSaveable { mutableStateOf(false) }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp, 12.dp, 16.dp, 20.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        item {
            Row(Modifier.fillMaxWidth().padding(start = 3.dp, bottom = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("자산", style = MaterialTheme.typography.headlineSmall)
                    day?.assetDate?.let {
                        Text("${asDate(it).format(spokenDay)} 기준", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
                    }
                }
                if (day != null) TextButton(onClick = { managing = true }) { Text("장부 관리") }
            }
        }
        if (day != null) {
            item { OtherRecords(actions.openCollection) }
            if (day.assets.isEmpty()) item { StatusCard("등록된 자산이 없어요") }
            items(day.assets, key = { it.id }) { asset -> AssetTile(asset) { actions.openAsset(asset.id) } }
        } else if (state.dayError != null) {
            item { StatusCard("자산을 불러오지 못했어요", state.dayError, "다시 시도", actions.refreshDay) }
        } else item { LoadingLedger("자산 불러오는 중") }
    }
    if (managing) NativeManagementMenu(day, state.date, { managing = false }, actions)
}

@Composable
private fun AssetTile(asset: AssetSummary, open: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick = open, modifier = Modifier.fillMaxWidth(), shape = PaperShape,
        color = colors.surfaceContainerLow, border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.size(39.dp).background(colors.primaryContainer, FieldShape), contentAlignment = Alignment.Center) {
                LineIcon(if (asset.kind == "transport") Glyph.Card else Glyph.Wallet, tint = colors.onPrimaryContainer)
            }
            Column(Modifier.weight(1f)) {
                Text(asset.name, style = MaterialTheme.typography.titleMedium)
                Text(assetKind(asset.kind), style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
            }
            Text(asset.balance, style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
                fontWeight = FontWeight.Bold, color = colors.primary, textAlign = TextAlign.End)
            LineIcon(Glyph.Next, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
        }
    }
}

@Composable
internal fun AssetPage(state: AppState, actions: AppActions) {
    val assetId = state.assetId
    val data = state.asset?.takeIf { it.asset.id == assetId }
    val entry = state.day?.rawAssets?.firstOrNull { it.id == assetId }
    val recordAllowed = state.day?.choices?.any { it.id == "asset:$assetId" } == true
    val colors = MaterialTheme.colorScheme
    val currentMonth = YearMonth.now(ZoneId.of("Asia/Seoul"))
    val month = state.assetMonth ?: currentMonth.toString()
    var compare by rememberSaveable(assetId) { mutableStateOf(false) }
    var observed by rememberSaveable(assetId) { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        ReaderHeader(data?.asset?.name ?: entry?.name ?: "자산 원장", data?.asset?.kind?.let(::assetKind), close = actions.closeAsset) {
            if (entry != null) TextButton(onClick = { actions.editRecord(nativeManagementDraft("asset", state.date, entry.raw)) }) {
                Text("수정")
            }
        }
        LazyColumn(contentPadding = PaddingValues(16.dp, 13.dp, 16.dp, 23.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            if (data != null) {
                item {
                    Surface(modifier = Modifier.fillMaxWidth(), color = colors.primaryContainer, shape = PaperShape) {
                        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text("장부 잔액", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = colors.onPrimaryContainer)
                                if (data.asset.minor != null) TextButton(onClick = { compare = !compare }) {
                                    Text(if (compare) "대조 닫기" else "잔액 대조", color = colors.onPrimaryContainer)
                                }
                            }
                            Text(
                                data.asset.balance, color = colors.onPrimaryContainer,
                                style = MaterialTheme.typography.headlineMedium.copy(fontFamily = FontFamily.Serif, fontFeatureSettings = "tnum"),
                            )
                            data.asOf?.let {
                                Text("$it 기준", style = MaterialTheme.typography.bodySmall, color = colors.onPrimaryContainer)
                            }
                        }
                    }
                }
                if (compare) item { BalanceCheck(data.asset, observed) { observed = it } }
                val summary = listOfNotNull(
                    data.net?.let { DetailField("기준일 이후 순변동", it) },
                    data.won?.let { DetailField("원화 평가", it) },
                    data.opening?.takeIf { it.isNotBlank() }?.let { DetailField("기준잔액", it) },
                    data.memo?.takeIf { it.isNotBlank() }?.let { DetailField("메모", it) },
                )
                if (summary.isNotEmpty()) item { DetailTable(summary) }
            }
            item {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("입출금 원장", Modifier.weight(1f).padding(start = 2.dp), style = MaterialTheme.typography.titleMedium)
                    if (recordAllowed) TextButton(onClick = { actions.openEditor("expense") }) { Text("이 자산으로 지출 기록") }
                }
            }
            item { AssetLedgerFilters(month, state.assetKind, currentMonth, actions.setAssetView) }
            when {
                state.assetError != null -> item {
                    StatusCard("자산 원장을 불러오지 못했어요", state.assetError, "다시 시도", { assetId?.let(actions.openAsset) })
                }
                data == null || state.assetLoading -> item { LoadingLedger("자산 원장 불러오는 중") }
                data.rows.isEmpty() -> item { StatusCard("선택한 조건에 입출금 내역이 없어요") }
                else -> itemsIndexed(data.rows, key = { index, row -> "asset/${row.kind}/${row.id}/$index" }) { _, row ->
                    LedgerTile(row, actions.openRecord)
                }
            }
        }
    }
}

@Composable
private fun AssetLedgerFilters(month: String, kind: String, current: YearMonth, update: (String, String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val selected = runCatching { YearMonth.parse(month) }.getOrNull()
    val previous = selected?.minusMonths(1)?.takeIf { it.year >= 1900 }
    val next = selected?.plusMonths(1)?.takeIf { it.year <= 9999 }
    var choosing by rememberSaveable { mutableStateOf(false) }
    Surface(
        modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = colors.surfaceContainerLow,
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                IconButton(enabled = previous != null, onClick = { previous?.let { update(it.toString(), kind) } }) {
                    LineIcon(Glyph.Previous, label = "이전 달")
                }
                TextButton(onClick = { choosing = true }) {
                    Text(selected?.let { "${it.year}년 ${it.monthValue}월" } ?: "전체 기간")
                }
                IconButton(enabled = next != null, onClick = { next?.let { update(it.toString(), kind) } }) {
                    LineIcon(Glyph.Next, label = "다음 달")
                }
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                FilterChip(selected = month == current.toString(), onClick = { update(current.toString(), kind) }, label = { Text("이번 달") })
                FilterChip(selected = month == "all", onClick = { update("all", kind) }, label = { Text("전체 기간") })
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                listOf("all" to "전체 거래", "statement" to "카드대금", "transfer" to "이체").forEach { (id, name) ->
                    FilterChip(selected = kind == id, onClick = { update(month, id) }, label = { Text(name) })
                }
            }
        }
    }
    if (choosing) AssetMonthDialog(selected ?: current, { choosing = false }) { value ->
        choosing = false
        update(value, kind)
    }
}

@Composable
private fun AssetMonthDialog(initial: YearMonth, close: () -> Unit, applyMonth: (String) -> Unit) {
    var text by rememberSaveable(initial.toString()) { mutableStateOf(initial.toString()) }
    val month = runCatching { YearMonth.parse(text) }.getOrNull()?.takeIf { it.year in 1900..9999 }
    AlertDialog(
        onDismissRequest = close,
        title = { Text("원장 조회 월") },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { value -> if (value.matches(Regex("[0-9-]{0,7}"))) text = value },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("연도와 월") },
                placeholder = { Text("YYYY-MM") },
                isError = text.length == 7 && month == null,
                singleLine = true,
                shape = FieldShape,
            )
        },
        dismissButton = { TextButton(onClick = close) { Text("닫기") } },
        confirmButton = {
            TextButton(onClick = { month?.let { applyMonth(it.toString()) } }, enabled = month != null) { Text("조회") }
        },
    )
}

@Composable
private fun BalanceCheck(asset: AssetSummary, observed: String, update: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val precision = asset.precision.coerceIn(0, 12)
    val actual = observed.toBigDecimalOrNull()?.takeIf { it.stripTrailingZeros().scale() <= precision }
    val recorded = asset.minor?.let { BigDecimal.valueOf(it, precision) }
    val difference = if (actual != null && recorded != null) actual - recorded else null
    Surface(
        modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = colors.surfaceContainerLow,
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                observed, { next ->
                    if (next.length <= 29 && next.matches(Regex("-?[0-9]*(\\.[0-9]*)?"))) update(next)
                },
                Modifier.fillMaxWidth(), singleLine = true, shape = FieldShape,
                label = { Text("실제 잔액") },
                suffix = { Text(asset.unit) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                isError = observed.isNotEmpty() && observed != "-" && actual == null,
            )
            if (difference != null) {
                val formatter = DecimalFormat("#,##0.############", DecimalFormatSymbols.getInstance(Locale.KOREA))
                val sign = if (difference.signum() > 0) "+" else ""
                val description = if (difference.signum() == 0) {
                    "장부 잔액과 같아요"
                } else {
                    "실제 − 장부  $sign${formatter.format(difference)} ${asset.unit}"
                }
                Text(description, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
                    color = if (difference.signum() == 0) colors.primary else colors.secondary)
            }
        }
    }
}

private fun assetKind(kind: String) = when (kind) {
    "account" -> "계좌"
    "cash" -> "현금"
    "stored" -> "충전 잔액"
    "receivable" -> "미수금"
    "transport" -> "교통카드"
    else -> "자산"
}

@Composable
internal fun RecordPage(state: AppState, actions: AppActions) {
    val colors = MaterialTheme.colorScheme
    val detail = state.record
    var confirmTrash by rememberSaveable(detail?.row?.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        ReaderHeader("거래 상세", close = actions.closeRecord) {
            detail?.draft?.let { editing ->
                TextButton(onClick = { actions.editRecord(editing) }, enabled = !state.recordBusy) { Text("수정") }
            }
        }
        LazyColumn(contentPadding = PaddingValues(16.dp, 14.dp, 16.dp, 23.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            if (detail == null) {
                item {
                    if (state.recordLoading) LoadingLedger("거래 불러오는 중")
                    else StatusCard("거래를 열지 못했어요", state.recordError)
                }
            } else {
                item {
                    Surface(
                        modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = colors.primaryContainer,
                        contentColor = colors.onPrimaryContainer,
                    ) {
                        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text(detail.row.title, style = MaterialTheme.typography.titleLarge)
                            Text(detail.row.amount, style = MaterialTheme.typography.headlineMedium.copy(fontFamily = FontFamily.Serif, fontFeatureSettings = "tnum"))
                            if (detail.row.subtitle.isNotBlank()) Text(detail.row.subtitle, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
                if (detail.details.isNotEmpty()) item { DetailTable(detail.details) }
                val raw = detail.draft?.operationJson
                if (raw != null && isExpenseTemplate(raw)) item {
                    NativeActionTile("이 템플릿으로 지출 작성", "", enabled = !state.recordBusy) {
                        nativeExpenseFromTemplate(raw, state.date, state.day?.choices.orEmpty())?.let(actions.editRecord)
                    }
                }
                val revision = detail.revision
                if (detail.row.kind == "expense" && revision != null) item {
                    NativeActionTile("템플릿으로 저장", "", enabled = !state.recordBusy) {
                        val source = JSONObject()
                            .put("sourceId", detail.row.id)
                            .put("sourceRevision", revision)
                            .put("title", detail.row.title)
                            .put("date", state.date)
                        actions.editRecord(ExpenseDraft(
                            id = UUID.randomUUID().toString(), title = detail.row.title, date = state.date,
                            kind = "template-copy", operationJson = source.toString(),
                        ))
                    }
                }
                itemsIndexed(detail.actions, key = { index, action -> "record-action/${action.draft.kind}/${action.draft.id}/$index" }) { _, action ->
                    NativeActionTile(action.label, action.subtitle, enabled = !state.recordBusy) { actions.editRecord(action.draft) }
                }
                if (state.recordError != null) item { StatusCard("거래를 처리하지 못했어요", state.recordError) }
                if (detail.revision != null && actions.trashRecord != null &&
                    detail.draft?.kind != "statement-payment" && (detail.draft != null || detail.row.kind == "expense")
                ) item {
                    TextButton(onClick = { confirmTrash = true }, enabled = !state.recordBusy) {
                        Text("휴지통으로 이동", color = colors.error)
                    }
                }
            }
        }
    }
    if (confirmTrash && detail != null) {
        AlertDialog(
            onDismissRequest = { confirmTrash = false },
            title = { Text("거래를 휴지통으로 옮길까요?") },
            text = { Text(detail.row.title) },
            dismissButton = { TextButton(onClick = { confirmTrash = false }) { Text("돌아가기") } },
            confirmButton = {
                TextButton(onClick = {
                    confirmTrash = false
                    actions.trashRecord?.invoke(detail)
                }) { Text("옮기기", color = colors.error) }
            },
        )
    }
}

private fun isExpenseTemplate(raw: String): Boolean = runCatching {
    val source = JSONObject(raw)
    source.optString("kind") == "template" && source.optJSONObject("template") != null
}.getOrDefault(false)
