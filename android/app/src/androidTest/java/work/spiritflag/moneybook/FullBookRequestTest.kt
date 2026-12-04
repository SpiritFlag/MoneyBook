package work.spiritflag.moneybook

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class FullBookRequestTest {
    @Test
    fun statementPaymentAndAssetPatchStayInsideTheAllowlist() {
        val operation = """{"id":"statement_1","operation":{"kind":"statement"}}"""
        val payment = """{"revision":1,"payment":{"assetId":"asset_1","date":"2026-12-04"}}"""
        val patch = """{"id":"asset_1","hidden":true}"""

        val statement = parseFullBookRequest(origin, input("/api/operations", "PUT", operation))
        assertNotNull(statement)
        assertTrue(statement!!.isStatementAuthoring)

        val update = parseFullBookRequest(
            origin, input("/api/operations/statement_1/statement-payment", "PUT", payment),
        )
        assertNotNull(update)
        assertFalse(update!!.isStatementAuthoring)
        assertEquals(origin + "/api/operations/statement_1/statement-payment", update.url)

        assertNotNull(parseFullBookRequest(origin, input("/api/assets", "PATCH", patch)))
        assertNotNull(parseFullBookRequest(origin, JSONObject().put("path", "/api/loans/%EB%8C%80%EC%B6%9C%201").put("method", "GET")))
        assertNull(parseFullBookRequest(origin, JSONObject().put("path", "/api/loans/%2Frecords").put("method", "GET")))
        assertNull(parseFullBookRequest(origin, input("/api/operations/statement_1/statement-payment", "POST", payment)))
        assertNotNull(parseFullBookRequest(origin, input("/api/operations/%EB%AA%85%EC%84%B8%EC%84%9C%201/statement-payment", "PUT", payment)))
        assertNull(parseFullBookRequest(origin, input("/api/operations/%2Funsafe/statement-payment", "PUT", payment)))
        assertNull(parseFullBookRequest(origin, input("/api/operations/%2e%2e/statement-payment", "PUT", payment)))
        assertNull(parseFullBookRequest(origin, input("/api/operations/statement_1/other", "PUT", payment)))
        assertNull(parseFullBookRequest(origin, input("/api/operations/statement-payment", "PUT", payment)))
        assertNull(parseFullBookRequest(origin, input("https://other.example/api/assets", "GET")))
    }

    private fun input(path: String, method: String, body: String? = null) =
        JSONObject().put("path", path).put("method", method).apply {
            if (body != null) put("body", body)
        }

    private val origin = "https://book.example"
}
