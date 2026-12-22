package work.spiritflag.moneybook.ui

import android.icu.text.TimeZoneNames
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import work.spiritflag.moneybook.data.KOREA_ZONE
import work.spiritflag.moneybook.data.expenseTime
import work.spiritflag.moneybook.data.expenseZones
import java.util.Locale

private val preferredZones = mapOf(
    KOREA_ZONE to "한국 · 서울 (KST)",
    "Asia/Kuching" to "말레이시아 · 사바 (셈포르나·코타키나발루)",
    "Asia/Kuala_Lumpur" to "말레이시아 · 쿠알라룸푸르",
    "UTC" to "세계 협정시 (UTC)",
)

private val zoneChoices by lazy {
    val names = TimeZoneNames.getInstance(Locale.KOREAN)
    (preferredZones.keys + expenseZones.sorted()).filter { it in expenseZones }.map { id ->
        val label = preferredZones[id] ?: names.getExemplarLocationName(id)
        PickItem(id, label ?: id, id.takeIf { label != null })
    }
}

@Composable
internal fun ExpenseTimeZoneField(
    event: String, date: String, time: String?, zone: String, enabled: Boolean, change: (String) -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    ChoiceField(event + " 시간대", preferredZones[zone] ?: zone, enabled, Glyph.Calendar) { open = true }
    ExpenseTimePreview(date, time, zone)
    if (open) PickDialog(event + " 시간대 선택", zoneChoices, zone, { open = false }, change)
}

@Composable
internal fun ExpenseTimePreview(date: String, time: String?, zone: String) {
    val preview = expenseTime(date, time, zone)
    // Validation errors are already shown by the save bar and the time field.
    if (preview.problem != null || (zone == KOREA_ZONE && preview.bookDate == date)) return
    val label = if (preview.koreaTime == null) "시각 미확인 · 입력한 날짜를 장부일로 사용해요."
        else "한국 " + preview.koreaDate + " " + preview.koreaTime + " · 장부일 " + preview.bookDate
    Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
}
