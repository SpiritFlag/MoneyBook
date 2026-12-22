package work.spiritflag.moneybook.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class CurrencyTest {
    @Test
    fun offlineForeignReceiptsAcceptTwoDecimalPlaces() {
        val currencies = expenseCurrencies(null)
        val won = currencies.getCurrency("KRW")
        for (code in listOf("HKD", "MYR")) {
            assertEquals(2, currencies.single { it.id == code }.digits)
            val receipt = ReceiptDraft(code, total = "10.50")
            val draft = ExpenseDraft("example", date = "2026-12-22", currency = "KRW", receipt = receipt)
            assertNull(draft.receiptProblem(won, currencies))
            val invalid = draft.copy(receipt = receipt.copy(total = "10.501"))
            assertNotNull(invalid.receiptProblem(won, currencies))
        }
    }

    @Test
    fun serverCurrencyIsPreferredAndRetainedOnlyOnce() {
        val hongKongDollar = CurrencyChoice("HKD", "홍콩 달러 · HKD", "HKD", 2)
        val day = DayData("2026-12-22", "", 0, emptyList(), emptyList(), emptyList(), emptyList(),
            currencies = listOf(hongKongDollar))
        val result = expenseCurrencies(day, "HKD", "MYR")
        assertEquals(hongKongDollar, result.single { it.id == "HKD" })
        assertEquals(2, result.single { it.id == "MYR" }.digits)
    }
}
