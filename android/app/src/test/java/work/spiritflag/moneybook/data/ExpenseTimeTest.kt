package work.spiritflag.moneybook.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import work.spiritflag.moneybook.ui.ExpenseDetailsDraft
import work.spiritflag.moneybook.ui.ExpenseDraft
import work.spiritflag.moneybook.ui.withPaymentTime
import work.spiritflag.moneybook.ui.withPaymentTimeZone

class ExpenseTimeTest {
    private val sabah = "Asia/Kuching"
    private val date = "2026-12-04"

    @Test
    fun sabahCutoffIsFourAndLateEveningRollsIntoTheNextKoreanDate() {
        assertEquals(ExpenseTime(date, "04:59", "2026-12-03"), expenseTime(date, "0359", sabah))
        assertEquals(ExpenseTime(date, "05:00", date), expenseTime(date, "04:00", sabah))
        assertEquals(ExpenseTime("2026-12-05", "00:45", date), expenseTime(date, "23:45", sabah))
        assertEquals(ExpenseTime(date, "04:59", "2026-12-03"), expenseTime(date, "04:59", KOREA_ZONE))
        assertEquals(ExpenseTime(date, "05:00", date), expenseTime(date, "05:00", KOREA_ZONE))
    }

    @Test
    fun noClockOrUnusableZoneNeverProducesAnInventedInstant() {
        assertEquals(ExpenseTime(bookDate = date), expenseTime(date, null, sabah))
        assertNotNull(expenseTime(date, "03", sabah).problem)
        assertNotNull(expenseTime(date, "12:00", "Wrong/Place").problem)
        assertNotNull(expenseTime(date, null, "+08:00").problem)
        assertEquals(ExpenseTime("2027-01-01", "08:00", "2027-01-01"), expenseTime("2026-12-31", "23:00", "UTC"))
    }

    @Test
    fun daylightSavingSkipsAndFoldsAreBlockedForPaymentAndIndependentUse() {
        val ny = "America/New_York"
        assertNotNull(expenseTime("2026-03-08", "02:30", ny).problem)
        assertNotNull(expenseTime("2026-11-01", "01:30", ny).problem)
        assertEquals(ExpenseTime("2026-03-08", "16:00", "2026-03-08"), expenseTime("2026-03-08", "03:00", ny))
        val value = ExpenseDraft("sample", date = date, time = "01:30", expenseDetails = ExpenseDetailsDraft(
            useDate = "2026-11-01", useDateFollowsPayment = false, useTimeFollowsPayment = false,
            useTime = "01:30", useTimeZone = ny,
        ))
        assertNotNull(value.expenseTimeProblem())
        assertNull(value.copy(expenseDetails = value.expenseDetails!!.copy(useKind = "period")).expenseTimeProblem())
        assertNotNull(value.copy(date = "2026-11-01").withPaymentTimeZone(ny).expenseTimeProblem())
    }

    @Test
    fun unsupportedServerDefersOnlyThisPassAndRetriesTheExactFrozenChange() {
        val travel = QueuedChange(
            "travel", "record", "expense", "사바", date, "POST",
            """{"date":"2026-12-04","time":"03:59","expenseDetails":{"paymentTimeZone":"Asia/Kuching"}}""",
            draftJson = "saved-local-draft",
        )
        val domestic = travel.copy(id = "other", recordId = "other-record", payload = "{}")
        val first = SyncPass()
        assertEquals(travel, first.next(listOf(travel, domestic)))
        val held = first.defer(travel, ExpenseTimeZonesUnavailable())
        assertNotNull(held.error)
        assertEquals(travel, held.copy(error = null))
        assertEquals(domestic, first.next(listOf(held, domestic)))
        assertNull(first.next(listOf(held)))
        assertEquals(held, SyncPass().next(listOf(held)))
        val unconfirmed = travel.copy(attempted = true)
        assertEquals(false, SyncPass().defer(unconfirmed, ExpenseTimeZonesUnavailable()).canDiscard)
    }

    @Test
    fun linkedClockTracksPaymentZoneWhileIndependentClockAndMoneyStayUnchanged() {
        val original = ExpenseDraft("sample", amount = "12.50", currency = "MYR", date = date, time = "03:30")
        val linked = original.withPaymentTimeZone(sabah).withPaymentTime("04:15")
        val details = requireNotNull(linked.expenseDetails)
        assertEquals(sabah, details.paymentTimeZone)
        assertEquals(sabah, details.useTimeZone)
        assertEquals("04:15", details.useTime)
        val separate = linked.copy(expenseDetails = details.copy(useTimeFollowsPayment = false))
            .withPaymentTimeZone(KOREA_ZONE).withPaymentTime("12:00")
        val independent = requireNotNull(separate.expenseDetails)
        assertEquals(sabah, independent.useTimeZone)
        assertEquals("04:15", independent.useTime)
        assertEquals("12.50", separate.amount)
        assertEquals("MYR", separate.currency)
    }
}
