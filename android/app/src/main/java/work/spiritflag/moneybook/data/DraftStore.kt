package work.spiritflag.moneybook.data

import android.content.Context
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.security.MessageDigest
import work.spiritflag.moneybook.ui.ExpenseDraft

internal data class StoredDraft(val draft: ExpenseDraft, val pending: Boolean = false)

internal class DraftStore(context: Context) {
    private val folder = File(context.noBackupFilesDir, "drafts")

    @Synchronized
    fun read(server: String, owner: String): StoredDraft? {
        val bytes = try {
            file(server, owner).readFully()
        } catch (_: FileNotFoundException) {
            return null
        }
        val value = JSONObject(bytes.toString(Charsets.UTF_8))
        return StoredDraft(value.getJSONObject("draft").toDraft(), value.optBoolean("pending"))
    }

    @Synchronized
    fun write(server: String, owner: String, value: StoredDraft?) {
        val file = file(server, owner)
        if (value == null) {
            file.delete()
            return
        }
        val bytes = JSONObject().put("draft", value.draft.toJson()).put("pending", value.pending)
            .toString().toByteArray(Charsets.UTF_8)
        val stream = file.startWrite()
        try {
            stream.write(bytes)
            file.finishWrite(stream)
        } catch (error: Exception) {
            file.failWrite(stream)
            throw error
        }
    }

    private fun file(server: String, owner: String): AtomicFile {
        val key = MessageDigest.getInstance("SHA-256")
            .digest((server + "\n" + owner).toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
        return AtomicFile(File(folder, "$key.json"))
    }
}

internal fun ExpenseDraft.toJson(): JSONObject = JSONObject()
    .put("id", id).put("title", title).put("amount", amount).put("category", category)
    .put("paymentId", paymentId).put("date", date).put("time", time ?: JSONObject.NULL)
    .put("memo", memo).put("revision", revision ?: JSONObject.NULL).put("kind", kind)
    .put("toAssetId", toAssetId ?: JSONObject.NULL).put("received", received ?: JSONObject.NULL)
    .put("currency", currency ?: JSONObject.NULL).put("paymentName", paymentName ?: JSONObject.NULL)
    .put("receipt", receipt?.toJson() ?: JSONObject.NULL)
    .put("expenseDetails", expenseDetails?.toJson() ?: JSONObject.NULL)
    .put("paymentLocked", paymentLocked).put("installmentLocked", installmentLocked)
    .put("operationJson", operationJson ?: JSONObject.NULL)
    .apply { draftRevision?.let { put("draftRevision", it) } }

internal fun JSONObject.toDraft() = ExpenseDraft(
    id = getString("id"),
    title = optString("title"),
    amount = optString("amount"),
    category = optString("category"),
    paymentId = optString("paymentId"),
    date = getString("date"),
    time = stringOrNull("time"),
    memo = optString("memo"),
    revision = if (isNull("revision")) null else getInt("revision"),
    kind = optString("kind", "expense"),
    toAssetId = stringOrNull("toAssetId"),
    received = stringOrNull("received"),
    currency = stringOrNull("currency"),
    paymentName = stringOrNull("paymentName"),
    receipt = optJSONObject("receipt")?.toReceipt(),
    expenseDetails = optJSONObject("expenseDetails")?.toExpenseDetails(getString("date")),
    paymentLocked = optBoolean("paymentLocked"),
    installmentLocked = optBoolean("installmentLocked"),
    operationJson = stringOrNull("operationJson"),
    draftRevision = if (isNull("draftRevision")) null else getInt("draftRevision"),
)

internal fun JSONObject.stringOrNull(key: String): String? = if (isNull(key)) null else getString(key)
