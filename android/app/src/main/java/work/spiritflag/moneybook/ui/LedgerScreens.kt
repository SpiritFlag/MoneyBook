package work.spiritflag.moneybook.ui

import android.app.DatePickerDialog
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.ZonedDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

internal val Korean = Locale.KOREAN
private val dayName = DateTimeFormatter.ofPattern("E", Korean)
internal val spokenDay = DateTimeFormatter.ofPattern("M월 d일 EEEE", Korean)

internal fun currentBookDay(): LocalDate =
    ZonedDateTime.now(ZoneId.of("Asia/Seoul")).minusHours(5).toLocalDate()

internal fun asDate(value: String): LocalDate =
    runCatching { LocalDate.parse(value) }.getOrElse { currentBookDay() }

@Composable
internal fun calendarAction(date: LocalDate, onChange: (LocalDate) -> Unit): () -> Unit {
    val context = LocalContext.current
    return {
        DatePickerDialog(
            context,
            { _, year, month, day -> onChange(LocalDate.of(year, month + 1, day)) },
            date.year,
            date.monthValue - 1,
            date.dayOfMonth,
        ).show()
    }
}

@Composable
internal fun DayPage(state: AppState, actions: AppActions, openSearch: () -> Unit) {
    val date = asDate(state.date)
    val today = state.day?.today?.let(::asDate) ?: currentBookDay()
    val day = state.day?.takeIf { it.date == state.date }
    var showOperations by rememberSaveable { mutableStateOf(false) }
    if (showOperations) NativeOperationMenu({ showOperations = false }, actions.openEditor)
    Column(Modifier.fillMaxSize()) {
        DateHeading(date, today, actions.selectDate, openSearch)
        WeekStrip(date, today, actions.selectDate)
        Row(Modifier.fillMaxWidth().padding(horizontal = 11.dp), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = { showOperations = true }) { Text("다른 기록") }
        }
        LazyColumn(
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 13.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            if (day == null) {
                item {
                    if (state.dayError != null) {
                        StatusCard("내역을 불러오지 못했어요", state.dayError, "다시 시도", actions.refreshDay)
                    } else LoadingLedger()
                }
            } else {
                item { DaySummary(day, date == today) }
                item {
                    Row(
                        Modifier.fillMaxWidth().padding(start = 2.dp, top = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("거래 내역", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        TextButton(onClick = { actions.openCollection("month") }) { Text("월간 소비") }
                    }
                }
                if (state.dayError != null) item { StatusCard("최신 내역을 확인하지 못했어요", state.dayError, "다시 시도", actions.refreshDay) }
                if (day.rows.isEmpty()) item { StatusCard("이날 기록이 없어요") }
                itemsIndexed(day.rows, key = { index, row -> "day/${row.kind}/${row.id}/$index" }) { _, row ->
                    LedgerTile(row, actions.openRecord)
                }
                if (day.flows.isNotEmpty()) {
                    item { Text("입출금·정산", Modifier.padding(start = 2.dp, top = 14.dp), style = MaterialTheme.typography.titleMedium) }
                    itemsIndexed(day.flows, key = { index, row -> "flow/${row.kind}/${row.id}/$index" }) { _, row ->
                        LedgerTile(row, actions.openRecord)
                    }
                }
            }
        }
    }
}

@Composable
private fun DateHeading(date: LocalDate, today: LocalDate, select: (String) -> Unit, openSearch: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val calendar = calendarAction(date) { select(it.toString()) }
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 5.dp, top = 8.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            Modifier.weight(1f).clip(FieldShape).clickable(onClickLabel = "날짜 선택", onClick = calendar).padding(4.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${date.year}년", color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                LineIcon(Glyph.Chevron, Modifier.size(13.dp), tint = colors.onSurfaceVariant)
            }
            Text("${date.monthValue}월 ${date.dayOfMonth}일", style = MaterialTheme.typography.headlineSmall)
        }
        IconButton(onClick = openSearch) { LineIcon(Glyph.Search, label = "내역 검색") }
        TextButton(onClick = { select(today.toString()) }, contentPadding = PaddingValues(horizontal = 7.dp)) { Text("오늘") }
        IconButton(onClick = { select(date.minusDays(1).toString()) }) { LineIcon(Glyph.Previous, label = "전날") }
        IconButton(onClick = { select(date.plusDays(1).toString()) }) { LineIcon(Glyph.Next, label = "다음 날") }
    }
}

@Composable
private fun WeekStrip(date: LocalDate, today: LocalDate, select: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val monday = date.minus(date.dayOfWeek.value - 1L, ChronoUnit.DAYS)
    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        color = colors.surfaceContainer,
        shape = PaperShape,
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Row(
            Modifier.selectableGroup().padding(horizontal = 4.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            repeat(7) { offset ->
                val day = monday.plusDays(offset.toLong())
                val selected = day == date
                val textColor = if (selected) colors.onPrimaryContainer else colors.onSurface
                Column(
                    Modifier.weight(1f).clip(FieldShape)
                        .background(if (selected) colors.primaryContainer else colors.surfaceContainer)
                        .selectable(selected, role = Role.Tab) { select(day.toString()) }
                        .semantics { contentDescription = day.format(spokenDay) + if (day == today) ", 오늘" else "" }
                        .heightIn(min = 55.dp).padding(vertical = 5.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(day.format(dayName), style = MaterialTheme.typography.labelSmall,
                        color = if (selected) textColor else colors.onSurfaceVariant)
                    Text(day.dayOfMonth.toString(), style = MaterialTheme.typography.titleMedium,
                        fontWeight = if (day == today || selected) FontWeight.Bold else FontWeight.Medium, color = textColor)
                }
            }
        }
    }
}

@Composable
private fun DaySummary(day: DayData, today: Boolean) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = PaperShape,
        color = colors.primaryContainer,
        contentColor = colors.onPrimaryContainer,
    ) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 15.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(if (today) "오늘 소비" else "하루 소비", Modifier.weight(1f),
                    style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                Text("${day.rows.size}건", style = MaterialTheme.typography.labelMedium)
            }
            Text(
                day.total, style = MaterialTheme.typography.headlineMedium.copy(
                    fontFamily = FontFamily.Serif, fontFeatureSettings = "tnum",
                ),
            )
            if (day.pending > 0) {
                Text("원화 금액 미확정 ${day.pending}건", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable
internal fun LedgerTile(row: LedgerRow, open: (LedgerRow) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val income = row.tone == "income"
    val icon = when {
        income -> Glyph.ArrowDown
        row.category == "transport" || row.category == "vehicle" -> Glyph.Card
        row.tone == "expense" -> Glyph.Receipt
        else -> Glyph.Transfer
    }
    Surface(
        onClick = { open(row) },
        modifier = Modifier.fillMaxWidth(),
        shape = PaperShape,
        color = colors.surfaceContainerLow,
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 11.dp, top = 11.dp, bottom = 11.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(
                Modifier.size(37.dp).background(
                    if (income) colors.primaryContainer else if (row.tone == "expense") colors.secondaryContainer else colors.surfaceContainer,
                    RoundedCornerShape(11.dp, 11.dp, 11.dp, 4.dp),
                ), contentAlignment = Alignment.Center,
            ) {
                LineIcon(icon, Modifier.size(19.dp), tint = if (row.tone == "expense") colors.onSecondaryContainer else colors.onPrimaryContainer)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(row.title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (row.subtitle.isNotBlank()) {
                    Text(row.subtitle, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            Column(Modifier.widthIn(max = 147.dp), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                if (row.amount.isNotBlank()) Text(
                    row.amount, textAlign = TextAlign.End,
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
                    color = if (income) colors.primary else colors.onSurface,
                )
                row.before?.let { Text("거래 전 $it", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant, textAlign = TextAlign.End) }
                row.after?.let { Text("거래 후 $it", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant, textAlign = TextAlign.End) }
            }
        }
    }
}

@Composable
internal fun SearchPage(state: AppState, actions: AppActions, close: () -> Unit) {
    val focus = remember { FocusRequester() }
    var filtersOpen by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (state.query.isBlank()) focus.requestFocus() }
    Column(Modifier.fillMaxSize()) {
        ReaderHeader("내역 검색", close = close) {
            TextButton(onClick = { filtersOpen = true }) { Text("기간·종류") }
        }
        OutlinedTextField(
            state.query, actions.search, Modifier.fillMaxWidth().padding(16.dp).focusRequester(focus),
            singleLine = true, shape = FieldShape, label = { Text("거래명·상품·메모") },
            leadingIcon = { LineIcon(Glyph.Search) },
            trailingIcon = {
                if (state.query.isNotEmpty()) IconButton(onClick = { actions.search("") }) { LineIcon(Glyph.Close, label = "검색어 지우기") }
            },
        )
        if (state.searchStart.isNotEmpty() || state.searchEnd.isNotEmpty() || state.searchCollection != "all") {
            Text(
                listOfNotNull(rangeLabel(state.searchStart, state.searchEnd),
                    searchKinds.firstOrNull { it.first == state.searchCollection }?.second).joinToString(" · "),
                Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                style = MaterialTheme.typography.labelMedium,
            )
        }
        val results = state.searchRows.orEmpty()
        LazyColumn(
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            when {
                state.searchLoading -> item { LoadingLedger("내역 찾는 중") }
                state.searchError != null -> item { StatusCard("검색하지 못했어요", state.searchError, "다시 시도", { actions.search(state.query) }) }
                state.searchRows != null && results.isEmpty() -> item { StatusCard("일치하는 거래가 없어요") }
                else -> itemsIndexed(results, key = { index, row -> "search/${row.kind}/${row.id}/$index" }) { _, row ->
                    LedgerTile(row, actions.openRecord)
                }
            }
        }
    }
    if (filtersOpen) {
        DateRangeFilter(state.searchStart, state.searchEnd, state.searchCollection,
            close = { filtersOpen = false }) { start, end, kind ->
            filtersOpen = false
            actions.setSearchFilters(start, end, kind ?: "all")
        }
    }
}

@Composable
internal fun CollectionPage(state: AppState, actions: AppActions) {
    val data = state.collection
    var rangeOpen by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        ReaderHeader(data?.title ?: "내역", rangeLabel(data?.start.orEmpty(), data?.end.orEmpty()),
            close = actions.closeCollection) {
            if (data?.cardId != null) TextButton(onClick = { rangeOpen = true }) { Text("기간") }
        }
        LazyColumn(
            contentPadding = PaddingValues(16.dp, 14.dp, 16.dp, 20.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            when {
                state.collectionLoading -> item { LoadingLedger() }
                state.collectionError != null -> item { StatusCard("내역을 불러오지 못했어요", state.collectionError) }
                data == null -> Unit
                else -> {
                    data.total?.let { total ->
                        item {
                            Surface(shape = PaperShape, color = MaterialTheme.colorScheme.primaryContainer, modifier = Modifier.fillMaxWidth()) {
                                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("합계", style = MaterialTheme.typography.labelLarge)
                                    Text(total, style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.onPrimaryContainer)
                                    if (data.pending > 0) Text("원화 금액 미확정 ${data.pending}건", style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                    val hasDrafts = data.actions.any { it.draft.draftRevision != null }
                    if (hasDrafts) item {
                        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text("버디가 작성한 지출 초안 · ${data.actions.size}건", style = MaterialTheme.typography.titleMedium)
                            Text("열어서 확인하고 지출로 확정하면 장부에 반영돼요.",
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    itemsIndexed(data.actions, key = { index, action -> "collection-action/${action.draft.kind}/${action.draft.id}/$index" }) { _, action ->
                        val draft = action.draft
                        val hint = if (draft.draftRevision == null) action.subtitle else {
                            val code = draft.currency ?: state.day?.choices?.firstOrNull { it.id == draft.paymentId }?.currency
                            val currency = expenseCurrencies(state.day).firstOrNull { it.id == code }
                            val amount = draft.amount.ifBlank { "금액 미확인" }
                            val unit = currency?.unit?.takeIf { draft.amount.isNotBlank() }.orEmpty()
                            val pending = state.pendingChanges.any { it.recordId == draft.id }
                            listOf(draft.date.ifBlank { "날짜 미확인" }, "$amount $unit".trim(),
                                if (pending) "미전송 내역 확인" else action.subtitle)
                                .filter { it.isNotBlank() }.joinToString(" · ")
                        }
                        NativeActionTile(action.label, hint) { actions.editRecord(draft) }
                    }
                    if (hasDrafts && data.rows.isNotEmpty()) item {
                        Text("다른 정리할 일", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 10.dp))
                    }
                    if (data.rows.isEmpty() && data.actions.isEmpty()) item { StatusCard("이 기간에 내역이 없어요") }
                    itemsIndexed(data.rows, key = { index, row -> "collection/${row.kind}/${row.id}/$index" }) { _, row ->
                        LedgerTile(row, actions.openRecord)
                    }
                }
            }
        }
    }
    if (rangeOpen && data?.cardId != null) {
        DateRangeFilter(data.start, data.end, close = { rangeOpen = false }) { start, end, _ ->
            rangeOpen = false
            actions.openCollection("card/" + data.cardId + "/" + start + "/" + end)
        }
    }
}

private val searchKinds = listOf("all" to "전체 기록", "expenses" to "지출", "operations" to "수입·이동·정산 등")

private fun rangeLabel(start: String, end: String): String? =
    if (start.isEmpty() && end.isEmpty()) null else (start.ifEmpty { "처음" }) + " ~ " + (end.ifEmpty { "현재까지" })

@Composable
private fun DateRangeFilter(
    initialStart: String,
    initialEnd: String,
    collection: String? = null,
    close: () -> Unit,
    apply: (String, String, String?) -> Unit,
) {
    var start by rememberSaveable { mutableStateOf(initialStart) }
    var end by rememberSaveable { mutableStateOf(initialEnd) }
    var selected by rememberSaveable { mutableStateOf(collection.orEmpty()) }
    val valid = start.isEmpty() || end.isEmpty() || start <= end
    val pickStart = calendarAction(asDate(start)) { start = it.toString() }
    val pickEnd = calendarAction(asDate(end)) { end = it.toString() }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(if (collection == null) "조회 기간" else "검색 조건") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                TextButton(onClick = pickStart) { Text("시작일  " + start.ifEmpty { "선택" }) }
                TextButton(onClick = pickEnd) { Text("종료일  " + end.ifEmpty { "선택" }) }
                if (collection != null) {
                    OperationSelect("기록 종류", selected, searchKinds, true) { selected = it }
                }
                if (!valid) Text("종료일은 시작일과 같거나 이후여야 해요.", color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = { TextButton(onClick = { apply("", "", collection?.let { "all" }) }) { Text("초기화") } },
        confirmButton = { TextButton(onClick = { apply(start, end, selected.takeIf { collection != null }) },
            enabled = valid) { Text("적용") } },
    )
}

@Composable
internal fun NativeActionTile(title: String, subtitle: String, enabled: Boolean = true, open: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick = open,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth(),
        shape = PaperShape,
        color = colors.surfaceContainerLow,
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall, color = colors.primary)
                if (subtitle.isNotBlank()) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
            LineIcon(Glyph.Next, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
        }
    }
}

@Composable
internal fun OtherRecords(open: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        listOf("review" to "정리할 일", "cards" to "카드", "settlements" to "정산", "transport" to "교통", "templates" to "템플릿", "loans" to "대출").forEach { (id, label) ->
            Surface(
                shape = FieldShape, border = BorderStroke(1.dp, colors.outlineVariant),
                color = colors.surfaceContainerLow, onClick = { open(id) },
            ) { Text(label, Modifier.padding(horizontal = 13.dp, vertical = 11.dp), style = MaterialTheme.typography.labelLarge) }
        }
    }
}

@Composable
internal fun DetailTable(fields: List<DetailField>) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth(), shape = PaperShape, color = colors.surfaceContainerLow,
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Column(Modifier.padding(horizontal = 14.dp)) {
            fields.forEachIndexed { index, field ->
                if (index != 0) HorizontalDivider(color = colors.outlineVariant)
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 11.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(field.label, Modifier.weight(.95f), color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelLarge)
                    Text(field.value, Modifier.weight(1.7f), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.End)
                }
            }
        }
    }
}
