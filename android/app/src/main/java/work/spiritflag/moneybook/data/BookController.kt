package work.spiritflag.moneybook.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import work.spiritflag.moneybook.ui.AppActions
import work.spiritflag.moneybook.ui.AppState
import work.spiritflag.moneybook.ui.ExpenseDraft
import work.spiritflag.moneybook.ui.LedgerRow
import work.spiritflag.moneybook.ui.RecordDetail
import work.spiritflag.moneybook.ui.nativeOperationDraft
import java.io.IOException
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.UUID

internal enum class SyncResult { DONE, RETRY }

internal interface ControllerAccount {
    val configured: Boolean
    val owner: String?
    val owners: Flow<String?>
    val profile: Flow<BookProfile?>
    suspend fun signIn()
    suspend fun signOut()
}

internal class BookController(
    private val account: ControllerAccount,
    private val api: MoneyBookApi?,
    private val disk: DraftStore,
    private val offlineStore: OfflineStore,
    private val scope: CoroutineScope,
    private val networkAvailable: () -> Boolean,
    private val scheduleSync: () -> Unit,
) {
    private val diskQueue = Dispatchers.IO.limitedParallelism(1)
    private val outbox = Mutex()
    private val model = MutableStateFlow(initialState())
    val state = model.asStateFlow()
    val profile get() = account.profile
    val profileAccount: String? get() = owner
    private var owner: String? = null
    private var locallySignedOut = false
    private var interactiveSignIn = false
    private var dayWork: Job? = null
    private var searchWork: Job? = null
    private var assetWork: Job? = null
    private var recordWork: Job? = null
    private var collectionWork: Job? = null
    private var lastRefresh = 0L
    private var lastLedgerToday = model.value.date
    private var recordKey: Pair<String, String>? = null
    private var activeCollection: String? = null
    private var lastConnected = networkAvailable()

    val actions = AppActions(
        signIn = ::signIn,
        signOut = ::signOut,
        selectDate = ::selectDate,
        refreshDay = ::refreshDay,
        search = ::search,
        setSearchFilters = ::setSearchFilters,
        openAsset = ::openAsset,
        setAssetView = ::setAssetView,
        closeAsset = ::closeAsset,
        openRecord = ::openRecord,
        closeRecord = ::closeRecord,
        openEditor = ::openEditor,
        editRecord = ::editRecord,
        editDraft = ::editDraft,
        closeEditor = ::closeEditor,
        discardDraft = ::discardDraft,
        saveDraft = { saveDraft() },
        confirmDuplicate = { saveDraft(confirmDuplicate = true) },
        openCollection = ::openCollection,
        closeCollection = ::closeCollection,
        trashRecord = ::trashRecord,
        openPending = { model.update { it.copy(pendingOpen = true) } },
        closePending = { model.update { it.copy(pendingOpen = false) } },
        retryPending = ::refreshDay,
        reviewPending = ::reviewPending,
        discardPending = ::discardPending,
    )

    private val boot = scope.async {
        val source = api ?: return@async
        if (!account.configured) return@async
        try {
            val selection = onDisk { offlineStore.selection(source.base) }
            locallySignedOut = selection?.signedOut == true
            if (!locallySignedOut) {
                val existing = account.owner ?: selection?.owner
                if (existing != null) activate(existing)
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            model.update { it.copy(accountError = "기기에 저장된 장부를 확인할 수 없어요.") }
        }
    }

    init {
        scope.launch {
            boot.await()
            account.owners.collectLatest { active ->
                if (active == null || locallySignedOut || interactiveSignIn) return@collectLatest
                if (owner != active) activate(active)
                else if (model.value.needsLogin || model.value.offline) refreshDay()
            }
        }
    }

    private fun initialState(active: String? = null) = AppState(
        date = ledgerToday(),
        signedIn = active != null,
        offline = !networkAvailable() || (active != null && account.owner != active),
        accountError = if (account.configured) null else "이 빌드에 장부 주소와 Clerk 공개 키를 설정해 주세요.",
    )

    private suspend fun activate(active: String) {
        val source = api ?: return
        if (account.owner?.let { it != active } == true) return
        owner = active
        cancelReads()
        model.value = initialState(active).copy(signedIn = false, signingIn = true, dayLoading = true)
        lastLedgerToday = model.value.date
        try {
            val restored = onDisk {
                offlineStore.select(source.base, active)
                val oldDraft = disk.read(source.base, active)
                if (oldDraft?.pending == true) {
                    // Migrate the old single pending draft before exposing a new editor.
                    val oldJob = queueDraft(source, oldDraft.draft, attempted = true)
                    val existing = offlineStore.queued(source.base, active).firstOrNull {
                        it.recordId == oldJob.recordId && it.recordKind == oldJob.recordKind
                    }
                    if (existing == null) offlineStore.enqueue(source.base, active, oldJob)
                    disk.write(source.base, active, null)
                }
                val changes = offlineStore.queued(source.base, active)
                val draft = disk.read(source.base, active)?.draft
                val draftId = draft?.let(::draftRecordId)
                val duplicate = draft != null && changes.any {
                    it.draftJson != null && it.recordId == draftId && it.recordKind == draftRecordKind(draft)
                }
                if (duplicate) disk.write(source.base, active, null)
                (draft.takeUnless { duplicate }) to changes
            }
            if (!isSelected(active)) return
            model.update { it.copy(draft = restored.first, pendingChanges = restored.second.map(QueuedChange::summary)) }
            if (restored.second.any { it.state == ChangeState.QUEUED }) schedule()
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            if (isSelected(active)) model.update { it.copy(accountError = "기기의 초안이나 미전송 변경을 확인할 수 없어요.") }
        }
        if (isSelected(active)) {
            model.update { it.copy(signingIn = false) }
            loadDay(active)
        }
    }

    fun refreshIfStale() {
        if (!model.value.signedIn) return
        if (model.value.pendingChanges.any { it.state == ChangeState.QUEUED.label }) schedule()
        if (dayWork?.isActive != true && System.currentTimeMillis() - lastRefresh >= 20_000) refreshReads()
    }

    fun connectivityChanged() {
        val connected = networkAvailable()
        if (lastConnected == connected) return
        lastConnected = connected
        if (!connected) model.update { it.copy(offline = true) }
        else if (model.value.signedIn) refreshDay()
    }

    private fun signIn() {
        if (model.value.signingIn) return
        scope.launch {
            boot.await()
            interactiveSignIn = true
            model.update { it.copy(signingIn = true, accountError = null) }
            try {
                if ((locallySignedOut || model.value.needsLogin) && account.owner != null) account.signOut()
                account.signIn()
                val active = account.owner ?: throw AccountProblem("로그인한 계정을 확인하지 못했어요.")
                locallySignedOut = false
                activate(active)
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                model.update { it.copy(accountError = display(error)) }
            } finally {
                interactiveSignIn = false
                model.update { it.copy(signingIn = false) }
            }
        }
    }

    private fun signOut() {
        val source = api ?: return
        scope.launch {
            boot.await()
            try {
                onDisk { offlineStore.select(source.base, null) }
                locallySignedOut = true
                owner = null
                cancelReads()
                model.value = initialState()
                // A device can lock its private cache even when Clerk can’t be reached.
                if (networkAvailable()) account.signOut()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                model.update { it.copy(accountError = display(error)) }
            }
        }
    }

    private fun selectDate(date: String) {
        val active = owner ?: return
        if (date == model.value.date || runCatching { LocalDate.parse(date) }.isFailure) return
        model.update { it.copy(date = date) }
        loadDay(active)
    }

    private fun refreshDay() {
        refreshReads()
        schedule()
    }

    private fun refreshReads() {
        val active = owner ?: return
        val today = ledgerToday()
        val previousToday = lastLedgerToday
        lastLedgerToday = today
        model.update { previous ->
            previous.copy(
                date = if (previous.date == previousToday) today else previous.date,
                day = previous.day?.copy(today = today),
            )
        }
        loadDay(active)
        model.value.assetId?.let(::openAsset)
        recordKey?.let { (id, kind) -> loadRecord(id, kind) }
        activeCollection?.let(::openCollection)
        val current = model.value
        if (current.query.isNotBlank() || hasSearchFilters(current)) search(current.query)
    }

    private fun loadDay(active: String) {
        val source = api ?: return
        val date = model.value.date
        dayWork?.cancel()
        model.update { it.copy(dayLoading = true, dayError = null, signedIn = true) }
        dayWork = scope.launch {
            load(active, { source.day(active, date, cachedOnly = true) }, { source.day(active, date) },
                { it, data -> it.copy(day = data.copy(today = ledgerToday()), dayLoading = false,
                    dayError = if (data.date == date) null else "이 날짜의 내역은 아직 기기에 없어요.") },
                { it, error -> it.copy(dayError = error, dayLoading = false) })
            lastRefresh = System.currentTimeMillis()
        }
    }

    private fun setSearchFilters(start: String, end: String, collection: String) {
        val first = start.trim()
        val last = end.trim()
        val dates = listOf(first, last).filter(String::isNotEmpty)
        if (dates.any { runCatching { LocalDate.parse(it) }.isFailure } ||
            (first.isNotEmpty() && last.isNotEmpty() && first > last)) {
            model.update { it.copy(searchError = "조회 시작일과 종료일을 확인해 주세요.") }
            return
        }
        model.update { it.copy(searchStart = first, searchEnd = last, searchCollection = collection) }
        search(model.value.query)
    }

    private fun search(query: String) {
        val active = owner ?: return
        val source = api ?: return
        val current = model.value
        val keyword = query.trim()
        val loading = keyword.isNotBlank() || hasSearchFilters(current)
        val start = current.searchStart
        val end = current.searchEnd
        val collection = current.searchCollection
        searchWork?.cancel()
        model.update {
            it.copy(query = query, searchRows = null, searchError = null, searchLoading = loading)
        }
        if (!loading) return
        searchWork = scope.launch {
            delay(240)
            load(active, { source.search(active, keyword, start, end, collection, cachedOnly = true) },
                { source.search(active, keyword, start, end, collection) },
                { it, rows -> it.copy(searchRows = rows, searchLoading = false) },
                { it, error -> it.copy(searchError = error, searchLoading = false) })
        }
    }

    private fun hasSearchFilters(state: AppState): Boolean =
        state.searchStart.isNotBlank() || state.searchEnd.isNotBlank() || state.searchCollection != "all"

    private fun openAsset(id: String) {
        val active = owner ?: return
        val current = model.value
        val same = current.assetId == id
        val month = current.assetMonth?.takeIf { same } ?: assetCalendarMonth()
        val kind = if (same) current.assetKind else "all"
        loadAsset(active, id, month, kind)
    }

    private fun setAssetView(month: String, kind: String) {
        val active = owner ?: return
        val current = model.value
        val id = current.assetId ?: return
        if ((month != "all" && runCatching { YearMonth.parse(month) }.isFailure) ||
            (current.assetMonth == month && current.assetKind == kind)) return
        loadAsset(active, id, month, kind)
    }

    private fun loadAsset(active: String, id: String, month: String, kind: String) {
        val source = api ?: return
        assetWork?.cancel()
        model.update { state ->
            state.copy(
                assetId = id, assetMonth = month, assetKind = kind,
                asset = state.asset.takeIf { state.assetId == id && state.assetMonth == month && state.assetKind == kind },
                assetError = null, assetLoading = true,
            )
        }
        assetWork = scope.launch {
            load(active, { source.asset(active, id, month, kind, cachedOnly = true) },
                { source.asset(active, id, month, kind) },
                { it, asset -> it.copy(asset = asset, assetLoading = false) },
                { it, error -> it.copy(assetError = error, assetLoading = false) })
        }
    }

    private fun closeAsset() {
        assetWork?.cancel()
        model.update { it.copy(assetId = null, asset = null, assetMonth = assetCalendarMonth(), assetKind = "all",
            assetLoading = false, assetError = null) }
    }

    private fun openCollection(section: String) {
        val active = owner ?: return
        val source = api ?: return
        collectionWork?.cancel()
        val date = model.value.date
        val same = activeCollection == section
        activeCollection = section
        model.update { it.copy(collectionOpen = true, collectionLoading = true, collectionError = null,
            collection = it.collection.takeIf { same }) }
        collectionWork = scope.launch {
            load(active, { source.collection(active, section, date, cachedOnly = true) },
                { source.collection(active, section, date) },
                { it, data -> it.copy(collection = data, collectionLoading = false) },
                { it, error -> it.copy(collectionError = error, collectionLoading = false) })
        }
    }

    private fun closeCollection() {
        collectionWork?.cancel()
        activeCollection = null
        model.update { it.copy(collectionOpen = false, collection = null, collectionLoading = false, collectionError = null) }
    }

    private fun openRecord(row: LedgerRow) = loadRecord(row.id, row.kind)

    private fun loadRecord(id: String, kind: String) {
        val active = owner ?: return
        val source = api ?: return
        val key = id to kind
        val same = recordKey == key
        recordKey = key
        recordWork?.cancel()
        model.update { it.copy(recordOpen = true, record = it.record.takeIf { same },
            recordLoading = true, recordError = null) }
        recordWork = scope.launch {
            load(active, { source.record(active, id, kind, cachedOnly = true) }, { source.record(active, id, kind) },
                { it, record -> it.copy(record = record, recordLoading = false) },
                { it, error -> it.copy(recordError = error, recordLoading = false) })
        }
    }

    private fun closeRecord() {
        recordKey = null
        recordWork?.cancel()
        model.update { it.copy(recordOpen = false, record = null, recordLoading = false, recordError = null) }
    }

    private fun trashRecord(record: RecordDetail) {
        val active = owner ?: return
        val source = api ?: return
        val revision = record.revision ?: return
        if (model.value.recordBusy) return
        val payload = JSONObject().put("id", record.row.id).put("kind", record.row.kind).put("revision", revision).toString()
        val change = QueuedChange(UUID.randomUUID().toString(), record.row.id, record.row.kind,
            record.row.title, record.row.date ?: model.value.date, "DELETE", payload)
        model.update { it.copy(recordBusy = true, recordError = null) }
        scope.launch {
            try {
                onDisk { offlineStore.enqueue(source.base, active, change) }
                if (!isSelected(active)) return@launch
                closeRecord()
                publishQueue(active)
                model.update { it.copy(notice = "휴지통 이동 요청을 기기에 저장했어요.", recordBusy = false) }
                schedule()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                if (isSelected(active)) model.update { it.copy(recordBusy = false, recordError = localError(error)) }
            }
        }
    }

    private fun openEditor(kind: String) {
        if (owner == null) return
        val current = model.value
        if (current.draftSaving) return
        if (current.draft != null) {
            model.update { it.copy(editorOpen = true, notice = null) }
            return
        }
        val date = current.date
        val draft = if (kind.startsWith("full:")) {
            val operationKind = kind.removePrefix("full:")
            try {
                nativeOperationDraft(operationKind, date, current.day?.operationPresets?.get(operationKind))
            } catch (_: Exception) {
                model.update { it.copy(notice = "이 종류의 기록을 시작할 수 없어요. 장부를 새로고침해 주세요.") }
                return
            }
        } else ExpenseDraft(
            id = UUID.randomUUID().toString(), date = date, kind = kind,
            paymentId = current.assetId?.let { "asset:$it" }?.takeIf { id ->
                kind != "expense" || current.day?.choices?.any { it.id == id } == true
            }.orEmpty(),
        )
        model.update { it.copy(draft = draft, editorOpen = true, draftError = null, notice = null, conflictRecord = null) }
    }

    private fun editRecord(draft: ExpenseDraft) {
        if (owner == null) return
        val current = model.value
        if (current.draftSaving) return
        val existing = current.draft
        if (existing != null && existing.id != draft.id) {
            model.update { it.copy(editorOpen = true,
                draftError = "이어서 쓸 거래가 있어요. 먼저 이 거래를 마무리해 주세요.") }
            return
        }
        if (current.pendingChanges.any { it.recordId == draftRecordId(draft) }) {
            model.update { it.copy(pendingOpen = true, notice = "미전송 내역에서 이 거래를 확인해 주세요.") }
            return
        }
        model.update { it.copy(draft = existing ?: draft, editorOpen = true, notice = null, draftError = null) }
    }

    private fun editDraft(draft: ExpenseDraft) {
        val active = owner ?: return
        val current = model.value
        if (current.draftSaving || current.draft?.id != draft.id) return
        model.update { it.copy(draft = draft, draftError = null, duplicateWarning = null) }
        scope.launch {
            try {
                persist(active, StoredDraft(draft))
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                if (isSelected(active) && model.value.draft == draft) {
                    model.update { it.copy(draftError = "기기에 초안을 저장할 수 없어요. 저장 공간을 확인해 주세요.") }
                }
            }
        }
    }

    private fun closeEditor() {
        if (!model.value.draftSaving) model.update { it.copy(editorOpen = false) }
    }

    private fun discardDraft() {
        val active = owner ?: return
        if (model.value.draftSaving) return
        model.update { it.copy(draftSaving = true) }
        scope.launch {
            try {
                persist(active, null)
                if (isSelected(active)) model.update { it.copy(draft = null, editorOpen = false, draftPending = false,
                    draftSaving = false, draftError = null, conflictRecord = null, conflictDraft = null, duplicateWarning = null) }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                if (isSelected(active)) model.update { it.copy(draftSaving = false,
                    draftError = "기기에서 초안을 정리할 수 없어요. 다시 시도해 주세요.") }
            }
        }
    }

    private fun saveDraft(confirmDuplicate: Boolean = false) {
        val active = owner ?: return
        val source = api ?: return
        val current = model.value
        val draft = current.draft ?: return
        if (current.draftSaving) return
        val reviewedRevision = current.conflictRecord?.takeIf { it.row.id == draft.id }?.revision
        val reviewedDraft = current.conflictDraft?.takeIf { it.id == draft.id && draft.draftRevision != null }
        if (confirmDuplicate && (draft.draftRevision == null || current.duplicateWarning == null)) return
        val submitted = when {
            reviewedDraft != null -> draft.copy(draftRevision = reviewedDraft.draftRevision)
            reviewedRevision != null && draft.draftRevision == null -> draft.copy(revision = reviewedRevision)
            else -> draft
        }
        model.update { it.copy(draftSaving = true, draftError = null) }
        scope.launch {
            try {
                onDisk {
                    offlineStore.enqueue(source.base, active, queueDraft(source, submitted, allowDuplicate = confirmDuplicate))
                    // The outbox is already durable. A leftover matching draft is
                    // suppressed when the same account opens again.
                    runCatching { disk.write(source.base, active, null) }
                }
                if (!isSelected(active)) return@launch
                model.update { it.copy(draft = null, editorOpen = false, draftPending = false,
                    draftSaving = false, draftError = null, conflictRecord = null, conflictDraft = null,
                    duplicateWarning = null, offline = !networkAvailable() || it.offline, notice = "기기에 기록을 저장했어요.") }
                publishQueue(active)
                schedule()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                if (isSelected(active)) model.update { it.copy(draftSaving = false, draftError = localError(error)) }
            }
        }
    }

    private fun queueDraft(
        source: MoneyBookApi, draft: ExpenseDraft, attempted: Boolean = false, allowDuplicate: Boolean = false,
    ): QueuedChange {
        val recordId = draftRecordId(draft)
        val payload = source.prepareSave(draft.copy(id = recordId), normalizeTimes = !attempted, allowDuplicate = allowDuplicate)
        return QueuedChange(UUID.randomUUID().toString(), recordId, draftRecordKind(draft),
            draft.title.ifBlank { "이름 없는 기록" }, draft.date, "POST", payload,
            draftJson = draft.toJson().toString(), attempted = attempted)
    }

    private fun draftRecordId(draft: ExpenseDraft): String {
        if (draft.kind != "currency") return draft.id
        return draft.operationJson?.let { runCatching { JSONObject(it).optString("code").trim() }.getOrNull() }
            ?.takeIf(String::isNotBlank) ?: draft.id
    }

    private fun draftRecordKind(draft: ExpenseDraft) = when (draft.kind) {
        "expense", "loan-payment" -> "expense"
        "asset", "asset-visibility" -> "asset"
        "card", "currency", "asset-order", "recurring-end", "restore" -> draft.kind
        else -> "operation"
    }

    private fun reviewPending(id: String) {
        val active = owner ?: return
        val source = api ?: return
        if (model.value.draft != null) {
            model.update { it.copy(notice = "이어서 쓸 거래를 먼저 마무리해 주세요.") }
            return
        }
        scope.launch {
            withQueueFeedback(active) {
                val change = onDisk { offlineStore.queued(source.base, active).firstOrNull { it.id == id } }
                    ?: return@withQueueFeedback
                if (!change.canDiscard) return@withQueueFeedback
                val editable = change.draftJson?.let { JSONObject(it).toDraft() }
                val conflict = change.state == ChangeState.CONFLICT
                if (conflict && (!networkAvailable() || account.owner != active)) {
                    throw QueueProblem("인터넷에 연결한 뒤 장부의 최신 내용을 확인해 주세요.")
                }
                val latestDraft = if (conflict && editable?.draftRevision != null) {
                    source.collection(active, "review", change.date).actions
                        .firstOrNull { it.draft.id == change.recordId }?.draft
                        ?: throw QueueProblem("이미 확정됐거나 없어진 초안이에요. 기기의 변경은 남겨뒀어요. 장부에서 확인해 주세요.")
                } else null
                val latest = if (conflict && latestDraft == null) {
                    if (change.recordKind !in setOf("expense", "operation", "loan")) {
                        throw QueueProblem("장부에서 최신 내용을 확인한 뒤 이 변경을 정리해 주세요. 미전송 입력은 그대로 기기에 있어요.")
                    }
                    source.record(active, change.recordId, change.recordKind)
                } else null
                if (!isSelected(active)) return@withQueueFeedback
                if (editable == null) {
                    if (latest != null) {
                        model.update { it.copy(pendingOpen = false) }
                        loadRecord(latest.row.id, latest.row.kind)
                    }
                    return@withQueueFeedback
                }
                if (latest != null && latest.revision == null) throw QueueProblem("장부의 최신 거래를 수정할 수 없어요.")
                if (latest != null && editable.kind == "statement-payment" && latest.draft?.kind != editable.kind) {
                    throw QueueProblem("웹에서 명세서 검산을 완료한 뒤 다시 확인해 주세요. 납부 입력은 기기에 있어요.")
                }
                // Rebase only when save is tapped with the reviewed server version
                // still displayed. A process restart restores the original revision.
                if (model.value.draft != null || model.value.draftSaving) {
                    throw QueueProblem("이어서 쓸 거래를 먼저 마무리해 주세요.")
                }
                model.update { it.copy(draftSaving = true) }
                try {
                    // Keep the user's exact original input before moving it out of the queue.
                    onDisk {
                        disk.write(source.base, active, StoredDraft(editable))
                        offlineStore.remove(source.base, active, id)
                    }
                    if (isSelected(active)) {
                        model.update { it.copy(pendingOpen = false, editorOpen = true, draft = editable,
                            draftPending = false, conflictRecord = latest, conflictDraft = latestDraft,
                            duplicateWarning = change.error?.takeIf { change.state == ChangeState.DUPLICATE },
                            draftError = change.error) }
                        publishQueue(active)
                    }
                } finally {
                    if (isSelected(active)) model.update { it.copy(draftSaving = false) }
                }
            }
        }
    }

    private fun discardPending(id: String) {
        val active = owner ?: return
        val source = api ?: return
        scope.launch {
            withQueueFeedback(active) {
                onDisk {
                    val change = offlineStore.queued(source.base, active).firstOrNull { it.id == id } ?: return@onDisk
                    if (!change.canDiscard) throw QueueProblem("전송 결과를 확인한 뒤 변경을 지울 수 있어요.")
                    offlineStore.remove(source.base, active, id)
                }
                if (isSelected(active)) publishQueue(active)
            }
        }
    }

    private suspend fun withQueueFeedback(active: String, operation: suspend () -> Unit) =
        outbox.withLock {
            if (!isSelected(active)) return@withLock
            try {
                operation()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                if (isSelected(active)) model.update { it.copy(notice = display(error), needsLogin = it.needsLogin || error.needsLogin()) }
            }
        }

    private fun schedule() {
        if (model.value.pendingChanges.none { it.state == ChangeState.QUEUED.label }) return
        runCatching { scheduleSync() }
        if (networkAvailable() && account.owner == owner && !model.value.needsLogin) {
            scope.launch { syncPending() }
        }
    }

    suspend fun syncPending(): SyncResult = withContext(Dispatchers.Main.immediate) {
        boot.await()
        val source = api ?: return@withContext SyncResult.DONE
        val active = owner ?: return@withContext SyncResult.DONE
        outbox.withLock {
            if (!isSelected(active) || model.value.needsLogin) return@withLock SyncResult.DONE
            if (!networkAvailable() || account.owner != active) return@withLock SyncResult.RETRY
            var refresh = false
            var confirmed = 0
            val pass = SyncPass()
            model.update { it.copy(syncing = true) }
            try {
                while (canConnect(active)) {
                    val queued = onDisk {
                        pass.next(offlineStore.queued(source.base, active))
                    } ?: break
                    if (!canConnect(active)) return@withLock SyncResult.RETRY
                    val next = queued.copy(attempted = true, error = null)
                    onDisk { offlineStore.replace(source.base, active, next) }
                    publishQueue(active)
                    try {
                        val saved = source.saveFrozen(active, next.payload, next.method, fallbackDate = next.date)
                        if (saved.id != next.recordId) throw IOException("unconfirmed ledger change")
                        onDisk { offlineStore.remove(source.base, active, next.id) }
                        confirmed++
                        refresh = true
                    } catch (cancel: CancellationException) {
                        throw cancel
                    } catch (error: Exception) {
                        when {
                            error.needsLogin() -> {
                                if (isSelected(active)) model.update { it.copy(needsLogin = true) }
                                return@withLock SyncResult.DONE
                            }
                            error is ExpenseTimeZonesUnavailable -> {
                                // The preflight did not post this record. Keep its prior retry/discard status.
                                onDisk { offlineStore.replace(source.base, active, pass.defer(queued, error)) }
                            }
                            error is ApiProblem && isRejected(error.status) -> {
                                val state = when {
                                    error.status != 409 -> ChangeState.REJECTED
                                    error.code == "possible_duplicate" -> ChangeState.DUPLICATE
                                    else -> ChangeState.CONFLICT
                                }
                                onDisk { offlineStore.replace(source.base, active, next.copy(state = state, error = display(error))) }
                            }
                            else -> {
                                if (isSelected(active)) model.update { it.copy(offline = true) }
                                return@withLock SyncResult.RETRY
                            }
                        }
                    }
                    if (isSelected(active)) publishQueue(active)
                }
                if (!canConnect(active)) SyncResult.RETRY else SyncResult.DONE
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                if (isSelected(active)) model.update { it.copy(notice = "기기의 미전송 내역을 확인할 수 없어요. 다시 시도해 주세요.") }
                SyncResult.RETRY
            } finally {
                if (isSelected(active)) {
                    model.update {
                        it.copy(syncing = false,
                            notice = if (confirmed > 0) "기록 $confirmed 건을 장부에 반영했어요." else it.notice)
                    }
                    if (refresh) refreshReads()
                }
            }
        }
    }

    private suspend fun publishQueue(active: String) {
        val source = api ?: return
        val summaries = onDisk { offlineStore.queued(source.base, active).map(QueuedChange::summary) }
        if (isSelected(active)) model.update { it.copy(pendingChanges = summaries) }
    }

    private suspend fun persist(active: String, value: StoredDraft?) {
        val server = api?.base ?: return
        onDisk { disk.write(server, active, value) }
    }

    private suspend fun <T> load(
        active: String,
        cached: suspend () -> T,
        read: suspend () -> T,
        success: (AppState, T) -> AppState,
        failure: (AppState, String) -> AppState,
    ) {
        val saved = try {
            cached()
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            null
        }
        if (!isSelected(active)) return
        if (saved != null) model.update { success(it, saved) }
        if (!canConnect(active)) {
            model.update { state ->
                val visible = if (saved == null) failure(state, "기기에 저장된 내역이 없어요. 연결되면 불러와요.") else state
                visible.copy(offline = true)
            }
            return
        }
        try {
            val result = read()
            if (isSelected(active)) {
                val recoveredLogin = model.value.needsLogin
                model.update { success(it, result).copy(needsLogin = false, offline = false) }
                if (recoveredLogin) schedule()
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            if (isSelected(active)) model.update {
                val next = if (saved != null && isConnectionError(error)) it else failure(it, display(error))
                next.copy(needsLogin = it.needsLogin || error.needsLogin(), offline = it.offline || isConnectionError(error))
            }
        }
    }

    private fun isSelected(active: String) =
        !locallySignedOut && owner == active && account.owner?.let { it != active } != true

    private fun canConnect(active: String) = isSelected(active) && account.owner == active && networkAvailable()

    private suspend fun <T> onDisk(block: () -> T): T = withContext(diskQueue) { block() }

    private fun cancelReads() {
        dayWork?.cancel()
        searchWork?.cancel()
        assetWork?.cancel()
        recordWork?.cancel()
        collectionWork?.cancel()
        recordKey = null
        activeCollection = null
    }
}

private val seoul = ZoneId.of("Asia/Seoul")
private fun ledgerToday() = ZonedDateTime.now(seoul).minusHours(5).toLocalDate().toString()
private fun assetCalendarMonth() = YearMonth.now(seoul).toString()
private fun isRejected(status: Int) = status in setOf(400, 403, 404, 409, 413, 415, 422)
private fun isConnectionError(error: Exception) =
    if (error is ApiProblem) error.status >= 500 || error.status in setOf(408, 425, 429) else error is IOException

private fun display(error: Exception): String = when (error) {
    is AccountProblem, is ApiProblem, is QueueProblem -> error.message.orEmpty()
    is IOException -> "연결을 확인한 뒤 다시 시도해 주세요."
    else -> "장부를 열지 못했어요. 잠시 후 다시 시도해 주세요."
}

private fun localError(error: Exception): String = when (error) {
    is QueueProblem, is ApiProblem -> error.message.orEmpty()
    else -> "기기에 변경을 저장하지 못했어요. 입력과 저장 공간을 확인해 주세요."
}

private fun Exception.needsLogin() = this is ApiProblem && status == 401
