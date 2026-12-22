package work.spiritflag.moneybook.ui

import android.graphics.Bitmap
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(AndroidJUnit4::class)
class MoneyBookAppTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun readsAssetHistoryAndResumesRecordingFromTheMainNavigation() {
        val date = "2026-12-04"
        val account = AssetSummary("account", "생활비 계좌", "원", "128,900원", 128900, 0, "account")
        val lunch = LedgerRow("lunch", "점심 식사", "12:30 · 식비", "8,500원", "expense", "expense")
        val grocery = LedgerRow(
            "grocery", "마트 장보기", "15:45 · 생활비 계좌", "-21,100원", "expense", "expense",
            after = "128,900원",
            date = date,
        )
        val day = DayData(
            date = date,
            total = "15,650원",
            pending = 0,
            rows = listOf(
                LedgerRow("coffee", "아침 커피", "08:40 · 식비", "3,800원", "expense", "expense"),
                lunch,
                LedgerRow("book", "서점", "14:20 · 취미", "3,350원", "expense", "expense"),
            ),
            assets = listOf(
                account,
                AssetSummary("travel", "여행 통장", "원", "355,000원", 355000, 0, "account"),
                AssetSummary("transit", "교통카드", "원", "18,450원", 18450, 0, "transport"),
            ),
            choices = listOf(PaymentChoice("asset:account", account.name, "asset", "KRW", account.id)),
            categories = listOf(CategoryChoice("food", "식비")),
        )
        var state by mutableStateOf(AppState(date = date, signedIn = true, day = day))
        val actions = AppActions(
            signIn = {},
            signOut = {},
            selectDate = { state = state.copy(date = it) },
            refreshDay = {},
            search = { state = state.copy(query = it, searchRows = listOf(lunch)) },
            openAsset = { id ->
                assertEquals(account.id, id)
                state = state.copy(assetId = id, asset = AssetData(account, listOf(grocery)))
            },
            closeAsset = { state = state.copy(assetId = null, asset = null) },
            openRecord = {},
            closeRecord = {},
            openEditor = { kind ->
                val draft = state.draft ?: ExpenseDraft("fixture-draft", date = date, kind = kind)
                state = state.copy(editorOpen = true, draft = draft)
            },
            editRecord = {},
            editDraft = { state = state.copy(draft = it) },
            closeEditor = { state = state.copy(editorOpen = false) },
            discardDraft = { state = state.copy(editorOpen = false, draft = null) },
            saveDraft = {},
        )
        val photo = Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888)
        val encoded = try {
            photo.eraseColor(android.graphics.Color.BLUE)
            val bytes = ByteArrayOutputStream()
            photo.compress(Bitmap.CompressFormat.PNG, 100, bytes)
            Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
        } finally {
            photo.recycle()
        }
        compose.setContent { MoneyBookApp(state, actions, "data:image/png;base64,$encoded") }

        val avatar = compose.onNodeWithTag("clerk-profile-photo", useUnmergedTree = true)
        compose.waitUntil(10_000) { runCatching { avatar.fetchSemanticsNode() }.isSuccess }
        avatar.assertIsDisplayed()
        compose.onNodeWithContentDescription("계정").performClick()
        compose.onNodeWithText("MoneyBook 계정").assertIsDisplayed()
        compose.onNodeWithText("닫기").performClick()
        compose.onNodeWithText(lunch.title).assertIsDisplayed()
        saveScreenshot("ledger")

        compose.onNodeWithText("자산").performClick()
        compose.onNodeWithText(account.name).performClick()
        compose.onNodeWithText(grocery.title).assertIsDisplayed()
        saveScreenshot("asset")
        compose.onNodeWithText("잔액 대조").performClick()
        compose.onNode(hasSetTextAction() and hasText("실제 잔액")).performTextInput("130900")
        compose.onNodeWithText("실제 − 장부  +2,000 원").assertIsDisplayed()
        compose.onNodeWithContentDescription("뒤로").performClick()

        compose.onNodeWithText("기록").performClick()
        compose.onNodeWithText("지출 기록").assertIsDisplayed()
        compose.onNode(hasSetTextAction() and hasText("금액")).performTextInput("2700")
        val title = compose.onNode(hasSetTextAction() and hasText("거래명"))
        title.performTextInput("우유")
        compose.onNodeWithContentDescription("뒤로").performClick()

        compose.onNodeWithText("이어서 쓰기").performClick()
        title.assertIsDisplayed()
        compose.onNode(hasSetTextAction() and hasText("우유")).assertIsDisplayed()
        compose.onNode(hasSetTextAction() and hasText("2700")).assertIsDisplayed()
        compose.runOnIdle {
            assertEquals("우유", state.draft?.title)
            assertEquals("2700", state.draft?.amount)
        }
        saveScreenshot("draft")
    }

    @Test
    fun opensReviewDraftAndRequiresExplicitConsentToPostASimilarExpense() {
        val date = "2026-12-21"
        val draft = ExpenseDraft("draft", date = date, title = "편의점", amount = "4200", category = "food",
            paymentId = "asset:money", draftRevision = 4)
        val day = DayData(date, "0원", 0, emptyList(), emptyList(),
            listOf(PaymentChoice("asset:money", "머니", "stored", "KRW", "money")),
            listOf(CategoryChoice("food", "식비")))
        var state by mutableStateOf(AppState(date, signedIn = true, day = day, collectionOpen = true,
            collection = CollectionData("정리할 일", emptyList(), actions = listOf(
                NativeActionRow("편의점", "결제수단 확인", draft)))))
        var confirmations = 0
        val actions = AppActions(signIn = {}, signOut = {}, selectDate = {}, refreshDay = {}, search = {},
            openAsset = {}, closeAsset = {}, openRecord = {}, closeRecord = {}, openEditor = {},
            editRecord = { state = state.copy(draft = it, editorOpen = true) },
            editDraft = {}, closeEditor = {}, discardDraft = {},
            saveDraft = { state = state.copy(duplicateWarning = "비슷한 지출이 있어요.") },
            confirmDuplicate = { confirmations++ })
        compose.setContent { MoneyBookApp(state, actions) }
        compose.onNodeWithText("버디가 작성한 지출 초안 · 1건").assertIsDisplayed()
        compose.onNodeWithText("2026-12-21 · 4200 원 · 결제수단 확인").assertIsDisplayed()
        compose.onNodeWithText("편의점").performClick()
        compose.onNodeWithText("버디의 지출 초안").assertIsDisplayed()
        compose.onNodeWithText("지출로 확정").performClick()
        compose.onNodeWithText("중복 확인").performClick()
        compose.onNodeWithText("다시 확인").performClick()
        compose.runOnIdle { assertEquals(0, confirmations) }
        compose.onNodeWithText("중복 확인").performClick()
        compose.onNodeWithText("별개로 확정").performClick()
        compose.runOnIdle { assertEquals(1, confirmations) }
    }

    @Test
    fun timeFieldAcceptsFourDigitsAndCanBeCleared() {
        var time by mutableStateOf<String?>(null)
        compose.setContent {
            MoneyTheme {
                NativeTimeField("결제 시각 (선택)", time, enabled = true) { time = it }
            }
        }

        val field = compose.onNode(hasSetTextAction() and hasText("결제 시각 (선택)"))
        field.performTextInput("1704")
        compose.onNode(hasSetTextAction() and hasText("1704")).assertIsDisplayed()
        compose.runOnIdle { assertEquals("17:04", time) }

        compose.onNodeWithContentDescription("시각 지우기").performClick()
        compose.runOnIdle { assertNull(time) }
        field.performTextInput("07")
        compose.runOnIdle { assertEquals("07", time) }
    }

    private fun saveScreenshot(name: String) {
        if (InstrumentationRegistry.getArguments().getString("moneybookScreenshots") != "true") return
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        try {
            File(instrumentation.targetContext.cacheDir, "moneybook-$name.png")
                .outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        } finally {
            bitmap.recycle()
        }
    }
}
