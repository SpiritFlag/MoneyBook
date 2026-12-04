package work.spiritflag.moneybook.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import work.spiritflag.moneybook.ui.AppActions
import work.spiritflag.moneybook.ui.AppState
import work.spiritflag.moneybook.ui.ExpenseDraft
import work.spiritflag.moneybook.ui.LedgerRow
import work.spiritflag.moneybook.ui.RecordDetail
import java.io.IOException
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.UUID

internal class BookController(
    private val account: BookAccount,
    private val api: MoneyBookApi?,
    private val disk: DraftStore,
    private val scope: CoroutineScope,
) {
    private val diskQueue = Dispatchers.IO.limitedParallelism(1)
    private val model = MutableStateFlow(initialState())
    val state = model.asStateFlow()
    private var owner: String? = null
    private var dayWork: Job? = null
    private var searchWork: Job? = null
    private var assetWork: Job? = null
    private var recordWork: Job? = null
    private var collectionWork: Job? = null
    private var lastRefresh = 0L
    private var recordKey: Pair<String, String>? = null
    private var activeCollection: String? = null

    val actions = AppActions(
        signIn = ::signIn,
        signOut = ::signOut,
        selectDate = ::selectDate,
        refreshDay = ::refreshDay,
        search = ::search,
        openAsset = ::openAsset,
        closeAsset = ::closeAsset,
        openRecord = ::openRecord,
        closeRecord = ::closeRecord,
        openEditor = ::openEditor,
        editRecord = ::editRecord,
        editDraft = ::editDraft,
        closeEditor = ::closeEditor,
        discardDraft = ::discardDraft,
        saveDraft = ::saveDraft,
        openCollection = ::openCollection,
        closeCollection = ::closeCollection,
        trashRecord = ::trashRecord,
    )

    init {
        scope.launch {
            account.owners.collectLatest { active ->
                if (owner == active) return@collectLatest
                owner = active
                cancelReads()
                model.value = initialState(active, signingIn = active != null)
                lastRefresh = 0L
                if (active != null && api != null) {
                    val restored = try {
                        withContext(diskQueue) { disk.read(api.base, active) }
                    } catch (cancel: CancellationException) {
                        throw cancel
                    } catch (_: Exception) {
                        model.update { it.copy(accountError = "기기에 저장된 초안을 불러오지 못했어요.") }
                        null
                    }
                    if (owner != active || account.owner != active) return@collectLatest
                    model.update {
                        it.copy(signingIn = false, draft = restored?.draft, draftPending = restored?.pending == true)
                    }
                    loadDay(active)
                }
            }
        }
    }

    private fun initialState(active: String? = null, signingIn: Boolean = false) = AppState(
        date = ledgerToday(),
        signedIn = active != null && !signingIn,
        signingIn = signingIn,
        accountError = if (account.configured) null else "이 빌드에 장부 주소와 Clerk 공개 키를 설정해 주세요.",
    )

    val workspaceAccount: String? get() = owner?.takeIf { account.owner == it }

    suspend fun workspaceToken(expectedOwner: String, refresh: Boolean): String? {
        if (workspaceAccount != expectedOwner || !model.value.signedIn) return null
        return account.token(expectedOwner, refresh)
    }

    fun refreshIfStale() {
        if (!model.value.signedIn || dayWork?.isActive == true) return
        if (System.currentTimeMillis() - lastRefresh < 20_000) return
        refreshDay()
    }

    private fun signIn() {
        if (model.value.signingIn) return
        scope.launch {
            model.update { it.copy(signingIn = true, accountError = null) }
            try {
                if (model.value.needsLogin && account.owner != null) account.signOut()
                account.signIn()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                model.update { it.copy(accountError = display(error)) }
            } finally {
                if (owner == null || model.value.signedIn) model.update { it.copy(signingIn = false) }
            }
        }
    }

    private fun signOut() {
        scope.launch {
            try {
                account.signOut()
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
        val active = owner ?: return
        val today = ledgerToday()
        model.update { previous ->
            if (previous.date == previous.day?.today) previous.copy(date = today) else previous
        }
        loadDay(active)
        model.value.assetId?.let(::openAsset)
        recordKey?.let { (id, kind) -> loadRecord(id, kind) }
        activeCollection?.let(::openCollection)
        if (model.value.query.isNotBlank()) search(model.value.query)
    }

    private fun loadDay(active: String) {
        val source = api ?: return
        val date = model.value.date
        dayWork?.cancel()
        model.update { it.copy(dayLoading = true, dayError = null, signedIn = true) }
        dayWork = scope.launch {
            load(active, { source.day(active, date) },
                { it, data -> it.copy(day = data, dayLoading = false) },
                { it, error -> it.copy(dayError = error, dayLoading = false) })
            lastRefresh = System.currentTimeMillis()
        }
    }

    private fun search(query: String) {
        val active = owner ?: return
        val source = api ?: return
        searchWork?.cancel()
        model.update {
            it.copy(query = query, searchRows = null, searchError = null, searchLoading = query.isNotBlank())
        }
        if (query.isBlank()) return
        searchWork = scope.launch {
            delay(240)
            load(active, { source.search(active, query.trim()) },
                { it, rows -> it.copy(searchRows = rows, searchLoading = false) },
                { it, error -> it.copy(searchError = error, searchLoading = false) })
        }
    }

    private fun openAsset(id: String) {
        val active = owner ?: return
        val source = api ?: return
        assetWork?.cancel()
        model.update { it.copy(assetId = id, asset = it.asset.takeIf { current -> current?.asset?.id == id },
            assetError = null, assetLoading = true) }
        assetWork = scope.launch {
            load(active, { source.asset(active, id) },
                { it, asset -> it.copy(asset = asset, assetLoading = false) },
                { it, error -> it.copy(assetError = error, assetLoading = false) })
        }
    }

    private fun closeAsset() {
        assetWork?.cancel()
        model.update { it.copy(assetId = null, asset = null, assetLoading = false, assetError = null) }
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
            load(active, { source.collection(active, section, date) },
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
            load(active, { source.record(active, id, kind) },
                { it, record -> it.copy(record = record, recordLoading = false) },
                { it, error -> it.copy(recordError = error, recordLoading = false) })
        }
    }

    private fun trashRecord(record: RecordDetail) {
        val active = owner ?: return
        val source = api ?: return
        if (model.value.recordBusy || record.revision == null) return
        model.update { it.copy(recordBusy = true, recordError = null) }
        scope.launch {
            try {
                source.trash(active, record)
                if (owner != active || account.owner != active) return@launch
                model.update { it.copy(notice = "거래를 휴지통으로 옮겼어요.", recordBusy = false) }
                closeRecord()
                refreshDay()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                if (owner == active) model.update { it.copy(recordBusy = false, recordError = display(error),
                    needsLogin = it.needsLogin || error.needsLogin()) }
            }
        }
    }

    private fun closeRecord() {
        recordKey = null
        recordWork?.cancel()
        model.update { it.copy(recordOpen = false, record = null, recordLoading = false, recordError = null) }
    }

    private fun openEditor(kind: String) {
        if (owner == null) return
        val current = model.value
        if (current.draft != null) {
            model.update { it.copy(editorOpen = true, notice = null) }
            return
        }
        val date = current.date
        val draft = ExpenseDraft(
            id = UUID.randomUUID().toString(), date = date, kind = kind,
            paymentId = if (kind == "expense") "" else current.assetId?.let { "asset:$it" }.orEmpty(),
        )
        // Empty editors become persistent as soon as a field is entered.
        model.update { it.copy(draft = draft, editorOpen = true, draftError = null, notice = null) }
    }

    private fun editRecord(draft: ExpenseDraft) {
        if (owner == null) return
        val existing = model.value.draft
        if (existing != null && existing.id != draft.id) {
            model.update { it.copy(editorOpen = true,
                draftError = "이어서 쓸 거래가 있어요. 먼저 이 거래를 마무리해 주세요.") }
            return
        }
        model.update { it.copy(draft = existing ?: draft, editorOpen = true, notice = null, draftError = null) }
    }

    private fun editDraft(draft: ExpenseDraft) {
        val active = owner ?: return
        val current = model.value
        if (current.draftPending || current.draftSaving || current.draft?.id != draft.id) return
        model.update { it.copy(draft = draft, draftError = null) }
        scope.launch {
            try {
                persist(active, StoredDraft(draft))
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                if (owner == active && model.value.draft == draft) {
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
                if (owner == active) model.update { it.copy(draft = null, editorOpen = false, draftPending = false,
                    draftSaving = false, draftError = null) }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                if (owner == active) model.update { it.copy(draftSaving = false,
                    draftError = "기기에서 초안을 정리할 수 없어요. 다시 시도해 주세요.") }
            }
        }
    }

    private fun saveDraft() {
        val active = owner ?: return
        val source = api ?: return
        val current = model.value
        val draft = current.draft ?: return
        if (current.draftSaving) return
        model.update { it.copy(draftSaving = true, draftError = null) }
        scope.launch {
            try {
                persist(active, StoredDraft(draft, pending = true))
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                if (owner == active) model.update { it.copy(draftSaving = false,
                    draftError = "기기에 입력을 보관하지 못했어요. 저장 공간을 확인해 주세요.") }
                return@launch
            }
            if (owner != active || account.owner != active) return@launch
            model.update { it.copy(draftPending = true) }
            val saved = try {
                source.save(active, draft)
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                val rejected = error is ApiProblem && error.status in setOf(400, 403, 404, 409, 413, 415, 422)
                val stillPending = if (rejected) {
                    try {
                        persist(active, StoredDraft(draft))
                        false
                    } catch (cancel: CancellationException) {
                        throw cancel
                    } catch (_: Exception) {
                        true
                    }
                } else true
                if (owner == active) model.update { it.copy(draftSaving = false, draftPending = stillPending,
                    draftError = display(error), needsLogin = it.needsLogin || error.needsLogin()) }
                return@launch
            }
            val cleared = try {
                persist(active, null)
                true
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                false
            }
            if (owner != active || account.owner != active) return@launch
            model.update { it.copy(
                draft = draft.takeUnless { cleared }, draftPending = !cleared, draftSaving = false,
                editorOpen = false, draftError = null, date = saved.date,
                notice = if (cleared) "기록을 저장했어요." else "기록을 저장했어요. 기기에 남은 초안은 다시 확인할 수 있어요.",
            ) }
            loadDay(active)
            model.value.assetId?.let(::openAsset)
            loadRecord(saved.id, saved.kind)
            if (model.value.query.isNotBlank()) search(model.value.query)
        }
    }

    private suspend fun persist(active: String, value: StoredDraft?) {
        val server = api?.base ?: return
        withContext(diskQueue) { disk.write(server, active, value) }
    }

    private suspend fun <T> load(
        active: String,
        read: suspend () -> T,
        success: (AppState, T) -> AppState,
        failure: (AppState, String) -> AppState,
    ) {
        try {
            val result = read()
            if (owner == active && account.owner == active) model.update { success(it, result).copy(needsLogin = false) }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            if (owner == active && account.owner == active) model.update {
                failure(it, display(error)).copy(needsLogin = it.needsLogin || error.needsLogin())
            }
        }
    }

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
private fun display(error: Exception): String = when (error) {
    is AccountProblem, is ApiProblem -> error.message.orEmpty()
    is IOException -> "연결을 확인한 뒤 다시 시도해 주세요."
    else -> "장부를 열지 못했어요. 잠시 후 다시 시도해 주세요."
}

private fun Exception.needsLogin() = this is ApiProblem && status == 401
