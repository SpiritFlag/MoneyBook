package work.spiritflag.moneybook.data

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import work.spiritflag.moneybook.ui.ExpenseDraft
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class DraftStoreTest {
    @Test
    fun restoresUnfinishedAndPendingDraftsForTheSameAccountAndServer() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val owner = "draft-test-${UUID.randomUUID()}"
        val server = "https://moneybook-test.invalid"
        val otherServer = "https://preview-moneybook-test.invalid"
        val otherOwner = "$owner-other"
        val editorDraft = ExpenseDraft(
            id = UUID.randomUUID().toString(),
            title = "편의점",
            amount = "4500",
            category = "food",
            paymentId = "asset:test",
            date = "2026-12-04",
            time = "03:20",
            memo = "결제 앱에서 확인할 금액",
            revision = 3,
        )

        val store = DraftStore(context)
        try {
            val unfinished = StoredDraft(editorDraft)
            store.write(server, owner, unfinished)

            val reopened = DraftStore(context)
            assertEquals(unfinished, reopened.read(server, owner))
            assertNull(reopened.read(otherServer, owner))
            assertNull(reopened.read(server, otherOwner))

            val pending = StoredDraft(editorDraft, pending = true)
            reopened.write(server, owner, pending)
            assertEquals(pending, DraftStore(context).read(server, owner))

            reopened.write(server, owner, null)
            assertNull(DraftStore(context).read(server, owner))
        } finally {
            store.write(server, owner, null)
        }
    }
}
