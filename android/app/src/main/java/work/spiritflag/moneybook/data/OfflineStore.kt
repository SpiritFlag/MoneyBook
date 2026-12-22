package work.spiritflag.moneybook.data

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import work.spiritflag.moneybook.ui.PendingChangeSummary
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.security.MessageDigest

internal data class SavedSelection(val owner: String?, val signedOut: Boolean = false)

internal enum class ChangeState(val label: String) {
    QUEUED("queued"),
    CONFLICT("conflict"),
    DUPLICATE("duplicate"),
    REJECTED("rejected"),
}

internal data class QueuedChange(
    val id: String,
    val recordId: String,
    val recordKind: String,
    val title: String,
    val date: String,
    val method: String,
    val payload: String,
    val draftJson: String? = null,
    val attempted: Boolean = false,
    val state: ChangeState = ChangeState.QUEUED,
    val error: String? = null,
) {
    val canDiscard: Boolean get() = !attempted || state != ChangeState.QUEUED

    fun summary() = PendingChangeSummary(
        id = id,
        title = title,
        date = date,
        state = state.label,
        message = error,
        isTrash = method == "DELETE",
        canReview = canDiscard && (draftJson != null || state == ChangeState.CONFLICT),
        canDiscard = canDiscard,
        recordId = recordId,
        // Even a draft already finalized elsewhere must leave local edits visible.
        localDraft = if (state == ChangeState.CONFLICT && draftJson != null) runCatching {
            val raw = JSONObject(draftJson)
            if (!raw.isNull("draftRevision")) raw.toDraft() else null
        }.getOrNull() else null,
    )

    fun json(): JSONObject = JSONObject()
        .put("id", id)
        .put("recordId", recordId)
        .put("recordKind", recordKind)
        .put("title", title)
        .put("date", date)
        .put("method", method)
        .put("payload", payload)
        .put("draft", draftJson ?: JSONObject.NULL)
        .put("attempted", attempted)
        .put("state", state.name)
        .put("error", error ?: JSONObject.NULL)

    companion object {
        fun read(json: JSONObject) = QueuedChange(
            id = json.getString("id"),
            recordId = json.getString("recordId"),
            recordKind = json.getString("recordKind"),
            title = json.getString("title"),
            date = json.getString("date"),
            method = json.getString("method"),
            payload = json.getString("payload"),
            draftJson = json.stringOrNull("draft"),
            attempted = json.optBoolean("attempted"),
            state = ChangeState.valueOf(json.getString("state")),
            error = json.stringOrNull("error"),
        )
    }
}

// A server missing a capability must not block unrelated writes or permanently reject the draft.
internal class SyncPass {
    private val deferred = mutableSetOf<String>()

    fun next(changes: List<QueuedChange>): QueuedChange? =
        changes.firstOrNull { it.state == ChangeState.QUEUED && it.id !in deferred }

    fun defer(change: QueuedChange, error: ExpenseTimeZonesUnavailable): QueuedChange {
        deferred.add(change.id)
        return change.copy(error = error.message)
    }
}

/**
 * The account pointer, pending writes, and server projections are stored in
 * separate namespaces. Cache eviction never touches pending changes.
 */
internal class OfflineStore(context: Context) {
    private val root = File(context.noBackupFilesDir, "moneybook-offline")

    @Synchronized
    fun selection(server: String): SavedSelection? {
        val state = readJson(File(serverDirectory(server), "selection.json")) ?: return null
        return SavedSelection(state.stringOrNull("owner"), state.optBoolean("signedOut"))
    }

    @Synchronized
    fun select(server: String, owner: String?) {
        writeJson(File(serverDirectory(server), "selection.json"), JSONObject()
            .put("owner", owner ?: JSONObject.NULL).put("signedOut", owner == null))
    }

    @Synchronized
    fun queued(server: String, owner: String): List<QueuedChange> =
        readQueue(queueFile(server, owner))

    @Synchronized
    fun enqueue(server: String, owner: String, change: QueuedChange) {
        val file = queueFile(server, owner)
        val current = readQueue(file)
        val matching = current.firstOrNull { it.recordId == change.recordId && it.recordKind == change.recordKind }
        if (matching != null) {
            if (matching.id == change.id && matching.method == change.method && matching.payload == change.payload) return
            throw QueueProblem("이 거래는 기기에 저장된 변경이 있어요. 미전송 내역에서 확인해 주세요.")
        }
        writeQueue(file, current + change)
    }

    @Synchronized
    fun replace(server: String, owner: String, change: QueuedChange) {
        val file = queueFile(server, owner)
        val current = readQueue(file)
        if (current.none { it.id == change.id }) throw IOException("missing queued change")
        writeQueue(file, current.map { if (it.id == change.id) change else it })
    }

    @Synchronized
    fun remove(server: String, owner: String, id: String) {
        val file = queueFile(server, owner)
        val current = readQueue(file)
        val remaining = current.filter { it.id != id }
        if (remaining.size != current.size) writeQueue(file, remaining)
    }

    @Synchronized
    fun readProjection(server: String, owner: String, key: String): JSONObject? =
        readJson(projectionFile(server, owner, key))

    @Synchronized
    fun writeProjection(server: String, owner: String, key: String, value: JSONObject) {
        val file = projectionFile(server, owner, key)
        writeJson(file, value)
        if (value.has("choices") && value.has("categories") && value.has("date")) {
            writeJson(projectionFile(server, owner, "latest-day"), value)
        }
        val cached = file.parentFile?.listFiles { candidate -> candidate.name.endsWith(".json") }.orEmpty()
        if (cached.size <= maxProjections) return
        cached.sortedByDescending(File::lastModified)
            .drop(maxProjections - projectionReserve)
            .filter { it.name != hash("latest-day") + ".json" }
            .forEach { AtomicFile(it).delete() }
    }

    @Synchronized
    fun forgetProjection(server: String, owner: String, key: String) {
        AtomicFile(projectionFile(server, owner, key)).delete()
    }

    private fun serverDirectory(server: String) = File(root, hash(server))
    private fun ownerDirectory(server: String, owner: String) = File(serverDirectory(server), hash(owner))
    private fun queueFile(server: String, owner: String) = File(ownerDirectory(server, owner), "queue.json")
    private fun projectionFile(server: String, owner: String, key: String) =
        File(File(ownerDirectory(server, owner), "projections"), hash(key) + ".json")

    private fun readQueue(file: File): List<QueuedChange> {
        val changes = readJson(file)?.getJSONArray("changes") ?: return emptyList()
        return List(changes.length()) { QueuedChange.read(changes.getJSONObject(it)) }
    }

    private fun writeQueue(file: File, changes: List<QueuedChange>) {
        val json = JSONArray()
        changes.forEach { json.put(it.json()) }
        writeJson(file, JSONObject().put("changes", json))
    }

    private fun readJson(file: File): JSONObject? {
        val bytes = try {
            AtomicFile(file).readFully()
        } catch (error: FileNotFoundException) {
            if (file.exists()) throw error
            return null
        }
        return JSONObject(bytes.toString(Charsets.UTF_8))
    }

    private fun writeJson(file: File, json: JSONObject) {
        val atomicFile = AtomicFile(file)
        val stream = atomicFile.startWrite()
        try {
            stream.write(json.toString().toByteArray(Charsets.UTF_8))
            stream.fd.sync()
            atomicFile.finishWrite(stream)
        } catch (error: Exception) {
            atomicFile.failWrite(stream)
            throw error
        }
    }

    private fun hash(value: String) = MessageDigest.getInstance("SHA-256")
        .digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
}

internal class QueueProblem(message: String) : Exception(message)

private const val maxProjections = 480
private const val projectionReserve = 32
