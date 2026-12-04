package work.spiritflag.moneybook.data

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import work.spiritflag.moneybook.ui.ExpenseDraft
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

@RunWith(AndroidJUnit4::class)
class BookControllerOfflineTest {
    @Test
    fun anEditSavedWithNoInternetReturnsAsPendingAfterControllerRecreation() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val server = "https://moneybook-controller-" + UUID.randomUUID() + ".example"
        val owner = "offline-owner"
        val storage = OfflineStore(context)
        val drafts = DraftStore(context)
        val scheduled = AtomicInteger()
        storage.select(server, owner)
        val transport = MoneyBookApi(server, BookAccount(configured = false), storage)
        val first = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        try {
            val controller = BookController(CachedOwner, transport, drafts, storage, first,
                networkAvailable = { false }, scheduleSync = { scheduled.incrementAndGet() })
            val opening = withTimeout(8_000) { controller.state.first { it.signedIn } }
            assertTrue(opening.offline)

            val existing = ExpenseDraft(id = "test-record", title = "편의점", amount = "9000",
                category = "food", paymentId = "cash", date = opening.date, revision = 7)
            withContext(Dispatchers.Main.immediate) {
                controller.actions.editRecord(existing)
                controller.actions.editDraft(existing.copy(title = "편의점 영수증", amount = "12500"))
                controller.actions.saveDraft()
            }
            val after = withTimeout(8_000) { controller.state.first { it.pendingChanges.isNotEmpty() } }
            assertTrue(after.offline)
            assertFalse(after.editorOpen)
            assertNull(after.draft)
            assertEquals("queued", after.pendingChanges.single().state)
            withContext(Dispatchers.Main.immediate) { assertTrue(scheduled.get() > 0) }

            val frozen = storage.queued(server, owner).single()
            val request = JSONObject(frozen.payload)
            assertEquals(7, request.getInt("revision"))
            assertEquals("test-record", request.getString("id"))
            assertEquals("12500", request.getString("amount"))
            assertEquals("편의점 영수증", request.getString("title"))
            assertFalse(frozen.attempted)
        } finally {
            first.cancel()
        }

        val second = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        try {
            val reopening = BookController(CachedOwner, transport, drafts, OfflineStore(context), second,
                networkAvailable = { false }, scheduleSync = {})
            val restored = withTimeout(8_000) { reopening.state.first { it.signedIn && it.pendingChanges.isNotEmpty() } }
            assertNull(restored.draft)
            assertEquals("편의점 영수증", restored.pendingChanges.single().title)
            withContext(Dispatchers.Main.immediate) { reopening.actions.openEditor("expense") }
            val different = withTimeout(8_000) { reopening.state.first { it.draft != null } }
            assertNotEquals("test-record", different.draft?.id)
            assertEquals("test-record", different.pendingChanges.single().recordId)
        } finally {
            second.cancel()
        }
    }

    private object CachedOwner : ControllerAccount {
        override val configured = true
        override val owner: String? = null
        override val owners = flowOf<String?>(null)
        override val profile = flowOf<BookProfile?>(null)
        override suspend fun signIn() = error("This offline test never authenticates")
        override suspend fun signOut() = Unit
    }
}
