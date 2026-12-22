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

    @Test
    fun cachedServerDraftRemainsUnpostedUntilFinalizedAndDuplicateConsentRequiresReview() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val server = "https://moneybook-draft-${UUID.randomUUID()}.example"
        val owner = "offline-owner"
        val storage = OfflineStore(context)
        storage.select(server, owner)
        val api = MoneyBookApi(server, BookAccount(configured = false), storage)
        val draftId = UUID.randomUUID().toString()
        storage.writeProjection(server, owner, "$server/api/mobile?section=review", JSONObject("""
            {"rows":[], "drafts":[{"id":"$draftId","draftRevision":4,"kind":"expense","title":"편의점",
              "date":"","category":"food","amount":"4200","paymentId":"","currency":"KRW",
              "issues":["결제수단 미확인"],
              "receipt":{"currency":"KRW","items":[{"id":"item","name":"우유","quantity":2,"unitPrice":""}]},
              "expenseDetails":{"paymentTimeZone":"Asia/Kuching","useDateFollowsPayment":true}}]}
        """))
        val review = api.collection(owner, "review", "2026-12-22", cachedOnly = true)
        val entry = review.actions.single()
        assertTrue(entry.subtitle.contains("결제수단 미확인"))
        assertEquals("", entry.draft.date)
        assertEquals("", entry.draft.receipt!!.items.single().unitPrice)
        assertTrue(runCatching { api.prepareSave(entry.draft) }.exceptionOrNull() is QueueProblem)
        val receipt = requireNotNull(entry.draft.receipt)
        val completed = entry.draft.copy(date = "2026-12-21", paymentId = "asset:money", time = "1503",
            receipt = receipt.copy(items = listOf(receipt.items.single().copy(unitPrice = "2100"))),
            expenseDetails = entry.draft.expenseDetails?.copy(useDate = "2026-12-21"))
        val disk = DraftStore(context)
        disk.write(server, owner, StoredDraft(completed))
        val restored = DraftStore(context).read(server, owner)!!.draft
        assertEquals(4, restored.draftRevision)
        assertNull(restored.revision)
        val payload = api.prepareSave(restored)
        val request = JSONObject(payload)
        assertEquals("finalize-expense-draft", request.getString("kind"))
        assertEquals(draftId, request.getString("id"))
        assertEquals(4, request.getInt("draftRevision"))
        assertFalse(request.has("allowDuplicate"))
        assertTrue(request.requiresExpenseTimeZones())
        val expense = request.getJSONObject("expense")
        assertEquals(draftId, expense.getString("id"))
        assertEquals("expense", expense.getString("kind"))
        assertEquals("15:03", expense.getString("time"))
        assertFalse(expense.has("revision"))
        assertFalse(expense.has("draftRevision"))
        assertTrue(expense.getJSONObject("receipt").getJSONArray("items").getJSONObject(0).get("quantity") is Int)

        val job = QueuedChange("job", draftId, "expense", restored.title, restored.date, "POST",
            payload, draftJson = restored.toJson().toString(), attempted = true, state = ChangeState.DUPLICATE,
            error = "같은 날 유사한 결제")
        assertEquals(restored, job.copy(state = ChangeState.CONFLICT).summary().localDraft)
        storage.enqueue(server, owner, job)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        try {
            val controller = BookController(CachedOwner, api, disk, storage, scope,
                networkAvailable = { false }, scheduleSync = {})
            withTimeout(8_000) { controller.state.first { it.pendingChanges.isNotEmpty() } }
            withContext(Dispatchers.Main.immediate) { controller.actions.reviewPending("job") }
            val reviewed = withTimeout(8_000) { controller.state.first { it.editorOpen && !it.draftSaving } }
            assertEquals("같은 날 유사한 결제", reviewed.duplicateWarning)
            assertEquals(4, reviewed.draft?.draftRevision)
            withContext(Dispatchers.Main.immediate) { controller.actions.confirmDuplicate() }
            withTimeout(8_000) { controller.state.first { it.pendingChanges.singleOrNull()?.state == "queued" } }
            val retry = JSONObject(storage.queued(server, owner).single().payload)
            assertTrue(retry.getBoolean("allowDuplicate"))
            assertEquals(4, retry.getInt("draftRevision"))
        } finally {
            scope.cancel()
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
