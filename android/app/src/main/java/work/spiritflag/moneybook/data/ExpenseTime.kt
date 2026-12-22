package work.spiritflag.moneybook.data

import java.time.DateTimeException
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import work.spiritflag.moneybook.ui.ExpenseDraft

internal const val KOREA_ZONE = "Asia/Seoul"

internal val expenseZones by lazy {
    ZoneId.getAvailableZoneIds().filterTo(mutableSetOf("UTC")) { '/' in it }
}

internal data class ExpenseTime(
    val koreaDate: String? = null,
    val koreaTime: String? = null,
    val bookDate: String? = null,
    val problem: String? = null,
)

internal fun ExpenseDraft.expenseTimeProblem(): String? {
    if (kind != "expense") return null
    val details = expenseDetails
    val paymentZone = details?.paymentTimeZone ?: KOREA_ZONE
    expenseTime(date, time, paymentZone).problem?.let { return "결제 · " + it }
    if (details == null || details.useKind == "period") return null
    val useDate = if (details.useDateFollowsPayment) date else details.useDate
    val useTime = if (details.useTimeFollowsPayment) time else details.useTime
    val useZone = if (details.useTimeFollowsPayment) paymentZone else details.useTimeZone
    return expenseTime(useDate, useTime, useZone).problem?.let { "이용 · " + it }
}

// A missing clock preserves the entered day. Never infer midnight or use the device time zone.
internal fun expenseTime(date: String, time: String?, zone: String): ExpenseTime {
    if (zone !in expenseZones) return ExpenseTime(problem = "지원하는 시간대를 선택해 주세요.")
    if (time.isNullOrBlank()) return ExpenseTime(bookDate = date)
    val clock = canonicalLedgerTime(time) ?: return ExpenseTime(problem = ledgerTimeHint(false))
    return try {
        val local = LocalDate.parse(date).atTime(LocalTime.parse(clock))
        val offsets = ZoneId.of(zone).rules.getValidOffsets(local)
        when (offsets.size) {
            0 -> ExpenseTime(problem = "시간대 변경으로 존재하지 않는 시각이에요. 현지 시각을 확인해 주세요.")
            1 -> {
                val korea = local.atOffset(offsets.single()).atZoneSameInstant(ZoneId.of(KOREA_ZONE))
                val book = if (korea.hour < 5) korea.toLocalDate().minusDays(1) else korea.toLocalDate()
                if (korea.year !in 1900..9999 || book.year !in 1900..9999) {
                    ExpenseTime(problem = "한국 날짜가 장부의 지원 범위를 벗어나요.")
                } else ExpenseTime(korea.toLocalDate().toString(), korea.toLocalTime().toString().take(5), book.toString())
            }
            else -> ExpenseTime(problem = "시간대 변경으로 두 번 있는 시각이에요. 확인된 한국 시각으로 입력해 주세요.")
        }
    } catch (_: DateTimeException) {
        ExpenseTime(problem = "날짜와 시각을 확인해 주세요.")
    }
}
