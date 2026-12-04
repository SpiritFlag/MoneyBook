package work.spiritflag.moneybook.data

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class OfflineStoreTest {
    @Test
    fun queuedPayloadAndConflictSurviveReopenInTheCorrectAccount() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val server = "https://moneybook-test-" + UUID.randomUUID() + ".example"
        val owner = "test-account"
        val queue = OfflineStore(context)
        val original = QueuedChange("job", "txn", "expense", "검증 지출", "2026-12-04", "POST",
            """{"id":"txn","revision":2,"amount":"1000"}""")
        queue.select(server, owner)
        queue.enqueue(server, owner, original)
        queue.enqueue(server, owner, original)
        queue.writeProjection(server, owner, "current-date",
            JSONObject("""{"date":"2026-12-04","choices":[],"categories":[],"rows":[]}"""))

        val reopened = OfflineStore(context)
        assertEquals(SavedSelection(owner), reopened.selection(server))
        assertEquals(original, reopened.queued(server, owner).single())
        assertEquals("2026-12-04", reopened.readProjection(server, owner, "latest-day")?.getString("date"))
        assertTrue(reopened.queued(server, "other-account").isEmpty())
        assertNull(reopened.readProjection(server, "other-account", "current-date"))

        reopened.replace(server, owner, original.copy(attempted = true))
        assertFalse(queue.queued(server, owner).single().canDiscard)
        reopened.replace(server, owner, original.copy(attempted = true, state = ChangeState.CONFLICT))
        assertEquals(original.payload, queue.queued(server, owner).single().payload)
        assertTrue(queue.queued(server, owner).single().canDiscard)

        reopened.select(server, null)
        assertEquals(SavedSelection(null, signedOut = true), queue.selection(server))
        assertEquals(ChangeState.CONFLICT, queue.queued(server, owner).single().state)
        assertTrue(queue.queued("https://other.example", owner).isEmpty())
        reopened.remove(server, owner, original.id)
        assertTrue(queue.queued(server, owner).isEmpty())
    }
}
