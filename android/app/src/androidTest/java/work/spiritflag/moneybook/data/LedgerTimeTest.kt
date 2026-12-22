package work.spiritflag.moneybook.data

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import work.spiritflag.moneybook.ui.ExpenseDetailsDraft
import work.spiritflag.moneybook.ui.ExpenseDraft
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class LedgerTimeTest {
    private val server = "https://moneybook-time-test.invalid"
    private val api = MoneyBookApi(server, BookAccount(configured = false))
    private val draft = ExpenseDraft(id = "time-test", date = "2026-12-04")

    @Test
    fun acceptsFourDigitsWithinTheClockRange() {
        assertEquals("17:04", canonicalLedgerTime("1704"))
        assertEquals("00:00", canonicalLedgerTime("0000"))
        assertEquals("23:59", canonicalLedgerTime("2359"))
        assertNull(canonicalLedgerTime("2360"))
        assertNull(canonicalLedgerTime("170"))
        assertNull(canonicalLedgerTime("17:04:31"))
        assertEquals("17:04:31", canonicalLedgerTime("17:04:31", allowSeconds = true))
    }

    @Test
    fun savesTimeInStandardFormatAndAnExplicitClearAsNull() {
        val entered = JSONObject(api.prepareSave(draft.copy(time = "1704")))
        assertEquals("17:04", entered.getString("time"))

        val cleared = JSONObject(api.prepareSave(draft.copy(time = "")))
        assertTrue(cleared.has("time"))
        assertTrue(cleared.isNull("time"))
    }

    @Test
    fun keepsLocalClocksAndZonesAcrossOfflineDraftAndWireFormat() {
        val details = ExpenseDetailsDraft(
            useDate = "2026-12-05", useDateFollowsPayment = false, useTime = "03:59", useTimeFollowsPayment = false,
            paymentTimeZone = "Asia/Kuching", useTimeZone = "America/Los_Angeles",
        )
        val original = draft.copy(time = "23:45", expenseDetails = details)
        val restored = JSONObject(original.toJson().toString()).toDraft()
        assertEquals(original, restored)
        val body = JSONObject(api.prepareSave(restored))
        val wire = body.getJSONObject("expenseDetails")
        assertTrue(body.requiresExpenseTimeZones())
        assertEquals("2026-12-04", body.getString("date"))
        assertEquals("23:45", body.getString("time"))
        assertEquals("Asia/Kuching", wire.getString("paymentTimeZone"))
        assertEquals("2026-12-05", wire.getString("useDate"))
        assertEquals("03:59", wire.getString("useTime"))
        assertEquals("America/Los_Angeles", wire.getString("useTimeZone"))
        val legacy = JSONObject().toExpenseDetails(draft.date)
        assertEquals(KOREA_ZONE, legacy.paymentTimeZone)
        assertEquals(KOREA_ZONE, legacy.useTimeZone)
        assertFalse(JSONObject(api.prepareSave(draft.copy(expenseDetails = legacy))).requiresExpenseTimeZones())
        val period = details.copy(useKind = "period", useTime = null, useEnd = "2026-12-06")
        val periodWire = JSONObject(api.prepareSave(draft.copy(expenseDetails = period))).getJSONObject("expenseDetails")
        assertFalse(periodWire.has("useTimeZone"))
        assertTrue(periodWire.isNull("useTime"))
    }

    @Test
    fun rejectsNonexistentAndRepeatedTimesBeforeEnqueue() {
        val ny = "America/New_York"
        val same = ExpenseDetailsDraft(useDate = "2026-03-08", paymentTimeZone = ny)
        val missing = draft.copy(date = "2026-03-08", time = "02:30", expenseDetails = same)
        assertThrows(QueueProblem::class.java) { api.prepareSave(missing) }
        val repeated = draft.copy(expenseDetails = same.copy(
            useDate = "2026-11-01", useDateFollowsPayment = false, useTime = "01:30", useTimeFollowsPayment = false,
            paymentTimeZone = KOREA_ZONE, useTimeZone = ny,
        ))
        assertThrows(QueueProblem::class.java) { api.prepareSave(repeated) }
        assertTrue(JSONObject(api.prepareSave(repeated, normalizeTimes = false)).requiresExpenseTimeZones())
    }

    @Test
    fun preservesExistingSecondsAndNormalizesNestedOperationTimes() {
        val raw = """
            {
                "time": "17:04:31",
                "rows": [{"time": "1706"}],
                "transitFunding": {"time": "1700"},
                "journey": [{
                    "board": {"time": "17:04:31"},
                    "alight": {"time": "1730"},
                    "transfers": [{"tap": {"time": "171002"}}]
                }]
            }
        """.trimIndent()
        val prepared = JSONObject(api.prepareSave(draft.copy(kind = "operation", operationJson = raw)))
            .getJSONObject("operation")
        val leg = prepared.getJSONArray("journey").getJSONObject(0)

        assertEquals("17:04:31", prepared.getString("time"))
        assertEquals("17:06", prepared.getJSONArray("rows").getJSONObject(0).getString("time"))
        assertEquals("17:00", prepared.getJSONObject("transitFunding").getString("time"))
        assertEquals("17:04:31", leg.getJSONObject("board").getString("time"))
        assertEquals("17:30", leg.getJSONObject("alight").getString("time"))
        assertEquals("17:10:02", leg.getJSONArray("transfers").getJSONObject(0).getJSONObject("tap").getString("time"))
    }

    @Test
    fun restoresAnIncompleteDraftButRejectsItForNewSubmission() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val owner = "time-test-${UUID.randomUUID()}"
        val initial = StoredDraft(draft.copy(time = "170"))
        val store = DraftStore(context)

        try {
            store.write(server, owner, initial)

            val restored = checkNotNull(DraftStore(context).read(server, owner))
            assertEquals(initial, restored)
            assertThrows(QueueProblem::class.java) { api.prepareSave(restored.draft) }
            assertEquals("170", JSONObject(api.prepareSave(restored.draft, normalizeTimes = false)).getString("time"))
        } finally {
            store.write(server, owner, null)
        }
    }
}
