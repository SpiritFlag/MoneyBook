package work.spiritflag.moneybook.ui

import androidx.compose.foundation.BorderStroke
import android.net.Uri
import androidx.compose.foundation.background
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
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
import java.math.BigDecimal
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale

@Composable
internal fun AssetsPage(state: AppState, actions: AppActions) {
    val day = state.day
    val colors = MaterialTheme.colorScheme
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp, 12.dp, 16.dp, 20.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        item {
            Column(Modifier.padding(start = 3.dp, bottom = 3.dp)) {
                Text("자산", style = MaterialTheme.typography.headlineSmall)
                day?.assetDate?.let { Text("${asDate(it).format(spokenDay)} 기준", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant) }
            }
        }
        if (day != null) {
            item { OtherRecords(actions.openCollection) }
            actions.openFullBook?.let { open ->
                item { TextButton(onClick = { open("/assets") }) { Text("전체 자산 관리") } }
            }
            if (day.assets.isEmpty()) item { StatusCard("등록된 자산이 없어요") }
            items(day.assets, key = { it.id }) { asset -> AssetTile(asset) { actions.openAsset(asset.id) } }
        } else if (state.dayError != null) {
            item { StatusCard("자산을 불러오지 못했어요", state.dayError, "다시 시도", actions.refreshDay) }
        } else item { LoadingLedger("자산 불러오는 중") }
    }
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
    val data = state.asset?.takeIf { it.asset.id == state.assetId }
    val colors = MaterialTheme.colorScheme
    var compare by rememberSaveable(state.assetId) { mutableStateOf(false) }
    var observed by rememberSaveable(state.assetId) { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        ReaderHeader(data?.asset?.name ?: "자산 원장", data?.asset?.kind?.let(::assetKind), close = actions.closeAsset)
        LazyColumn(contentPadding = PaddingValues(16.dp, 13.dp, 16.dp, 23.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            if (data == null) {
                item {
                    if (state.assetError == null) LoadingLedger("자산 원장 불러오는 중")
                    else StatusCard("자산 원장을 불러오지 못했어요", state.assetError, "다시 시도", { state.assetId?.let(actions.openAsset) })
                }
            } else {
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
                        }
                    }
                }
                if (compare) item { BalanceCheck(data.asset, observed) { observed = it } }
                item { Text("최근 입출금", Modifier.padding(start = 2.dp, top = 8.dp), style = MaterialTheme.typography.titleMedium) }
                if (data.rows.isEmpty()) item { StatusCard("연결된 입출금 기록이 없어요") }
                itemsIndexed(data.rows, key = { index, row -> "asset/${row.kind}/${row.id}/$index" }) { _, row ->
                    LedgerTile(row, actions.openRecord)
                }
            }
        }
    }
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
            val open = actions.openFullBook
            if (detail != null && open != null) {
                val id = Uri.encode(detail.row.id)
                val path = when (detail.row.kind) {
                    "expense" -> "/transactions/$id"
                    "operation" -> "/records/$id"
                    "loan" -> "/loans/$id"
                    else -> null
                }
                path?.let {
                    val editable = detail.draft != null
                    TextButton(
                        onClick = { open(if (editable) "$it/edit" else it) },
                        enabled = !state.recordBusy,
                    ) { Text(if (editable) "수정" else "전체 보기") }
                }
            } else detail?.draft?.let { editing ->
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
                if (state.recordError != null) item { StatusCard("거래를 처리하지 못했어요", state.recordError) }
                if (detail.revision != null && actions.trashRecord != null && (detail.draft != null || detail.row.kind == "expense")) item {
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
