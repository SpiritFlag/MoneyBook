package work.spiritflag.moneybook.ui

import work.spiritflag.moneybook.data.KOREA_ZONE

data class LedgerRow(
    val id: String,
    val title: String,
    val subtitle: String,
    val amount: String,
    val tone: String,
    val kind: String,
    val after: String? = null,
    val before: String? = null,
    val date: String? = null,
    val category: String? = null,
)

data class AssetSummary(
    val id: String,
    val name: String,
    val unit: String,
    val balance: String,
    val minor: Long?,
    val precision: Int,
    val kind: String,
)

data class PaymentChoice(
    val id: String,
    val name: String,
    val kind: String,
    val currency: String,
    val assetId: String? = null,
)

data class CategoryChoice(val id: String, val name: String)
data class ManagementEntry(val id: String, val name: String, val raw: String)
data class OperationLinkChoice(
    val id: String,
    val title: String,
    val date: String,
    val revision: Int? = null,
    val paymentKind: String = "",
    val category: String = "",
    val shared: Boolean = false,
    val items: List<Pair<String, String>> = emptyList(),
)
data class CurrencyChoice(val id: String, val name: String, val unit: String, val digits: Int, val fixedRate: String? = null)
data class ExpenseOrderChoice(val id: String, val title: String, val time: String? = null)
data class ExpenseValuationChoice(val id: String, val title: String, val rate: String, val assetId: String)

data class DayData(
    val date: String,
    val total: String,
    val pending: Int,
    val rows: List<LedgerRow>,
    val assets: List<AssetSummary>,
    val choices: List<PaymentChoice>,
    val categories: List<CategoryChoice>,
    val today: String = date,
    val assetDate: String = today,
    val incomeCategories: List<CategoryChoice> = emptyList(),
    val flows: List<LedgerRow> = emptyList(),
    val currencies: List<CurrencyChoice> = emptyList(),
    val orderReferences: List<ExpenseOrderChoice> = emptyList(),
    val valuationChoices: List<ExpenseValuationChoice> = emptyList(),
    val operationPresets: Map<String, String> = emptyMap(),
    val operationExpenseChoices: List<OperationLinkChoice> = emptyList(),
    val operationTollChoices: List<OperationLinkChoice> = emptyList(),
    val rawAssets: List<ManagementEntry> = emptyList(),
    val rawCards: List<ManagementEntry> = emptyList(),
    val gameCurrencies: List<ManagementEntry> = emptyList(),
)

data class AssetData(
    val asset: AssetSummary,
    val rows: List<LedgerRow>,
    val asOf: String? = null,
    val net: String? = null,
    val won: String? = null,
    val opening: String? = null,
    val memo: String? = null,
)

data class DetailField(val label: String, val value: String)
data class NativeActionRow(val label: String, val subtitle: String, val draft: ExpenseDraft)

data class RecordDetail(
    val row: LedgerRow,
    val details: List<DetailField>,
    val draft: ExpenseDraft? = null,
    val revision: Int? = null,
    val actions: List<NativeActionRow> = emptyList(),
)

data class CollectionData(
    val title: String,
    val rows: List<LedgerRow>,
    val total: String? = null,
    val pending: Int = 0,
    val actions: List<NativeActionRow> = emptyList(),
    val cardId: String? = null,
    val start: String = "",
    val end: String = "",
)

data class ReceiptDiscountDraft(val id: String, val name: String = "", val amount: String = "")

data class ReceiptItemDraft(
    val id: String,
    val name: String = "",
    val unitPrice: String = "",
    val quantity: String = "1",
    val category: String? = null,
    val discounts: List<ReceiptDiscountDraft> = emptyList(),
)

data class ReceiptAdjustmentDraft(
    val id: String,
    val kind: String,
    val name: String = "",
    val amount: String = "",
)

data class ReceiptDraft(
    val currency: String,
    val total: String? = null,
    val items: List<ReceiptItemDraft> = emptyList(),
    val adjustments: List<ReceiptAdjustmentDraft> = emptyList(),
)

data class ExpenseTopupDraft(
    val fromId: String = "",
    val cardId: String? = null,
    val debitCardId: String? = null,
    val amount: String = "",
    val received: String = "",
    val sameTime: Boolean = true,
    val date: String,
    val time: String? = null,
    val rate: String = "",
)

data class ExpenseDetailsDraft(
    val useKind: String = "once",
    val useDate: String,
    val useDateFollowsPayment: Boolean = true,
    val useTime: String? = null,
    val useTimeFollowsPayment: Boolean = true,
    val paymentTimeZone: String = KOREA_ZONE,
    val useTimeZone: String = paymentTimeZone,
    val useEnd: String? = null,
    val allocation: String = "start",
    val shared: Boolean = false,
    val ownAmount: String? = null,
    val krwAmount: String? = null,
    val installmentMonths: String? = null,
    val monthlyRecurring: Boolean = false,
    val recurringSeriesId: String? = null,
    val recurringSourceId: String? = null,
    val valuationRate: String? = null,
    val valuationSource: String? = null,
    val topup: ExpenseTopupDraft? = null,
    val orderReference: String? = null,
    val orderSide: String = "after",
)

data class ExpenseDraft(
    val id: String,
    val title: String = "",
    val amount: String = "",
    val category: String = "",
    val paymentId: String = "",
    val date: String,
    val time: String? = null,
    val memo: String = "",
    val revision: Int? = null,
    val kind: String = "expense",
    val toAssetId: String? = null,
    val received: String? = null,
    val currency: String? = null,
    val paymentName: String? = null,
    val receipt: ReceiptDraft? = null,
    val expenseDetails: ExpenseDetailsDraft? = null,
    val paymentLocked: Boolean = false,
    val installmentLocked: Boolean = false,
    val operationJson: String? = null,
    // A server draft has its own revision. It never grants an edit of a posted expense.
    val draftRevision: Int? = null,
)

data class PendingChangeSummary(
    val id: String,
    val title: String,
    val date: String,
    val state: String,
    val message: String? = null,
    val isTrash: Boolean = false,
    val canReview: Boolean = true,
    val canDiscard: Boolean = true,
    val recordId: String = id,
    val localDraft: ExpenseDraft? = null,
)

data class AppState(
    val date: String,
    val signedIn: Boolean = false,
    val signingIn: Boolean = false,
    val accountName: String? = null,
    val accountError: String? = null,
    val needsLogin: Boolean = false,
    val day: DayData? = null,
    val dayLoading: Boolean = false,
    val dayError: String? = null,
    val query: String = "",
    val searchStart: String = "",
    val searchEnd: String = "",
    val searchCollection: String = "all",
    val searchRows: List<LedgerRow>? = null,
    val searchLoading: Boolean = false,
    val searchError: String? = null,
    val assetId: String? = null,
    val assetMonth: String? = null,
    val assetKind: String = "all",
    val asset: AssetData? = null,
    val assetLoading: Boolean = false,
    val assetError: String? = null,
    val recordOpen: Boolean = false,
    val record: RecordDetail? = null,
    val recordLoading: Boolean = false,
    val recordBusy: Boolean = false,
    val recordError: String? = null,
    val collectionOpen: Boolean = false,
    val collection: CollectionData? = null,
    val collectionLoading: Boolean = false,
    val collectionError: String? = null,
    val editorOpen: Boolean = false,
    val draft: ExpenseDraft? = null,
    val draftSaving: Boolean = false,
    val draftPending: Boolean = false,
    val draftError: String? = null,
    val notice: String? = null,
    val offline: Boolean = false,
    val syncing: Boolean = false,
    val pendingChanges: List<PendingChangeSummary> = emptyList(),
    val pendingOpen: Boolean = false,
    val conflictRecord: RecordDetail? = null,
    val conflictDraft: ExpenseDraft? = null,
    val duplicateWarning: String? = null,
)

data class AppActions(
    val signIn: () -> Unit,
    val signOut: () -> Unit,
    val selectDate: (String) -> Unit,
    val refreshDay: () -> Unit,
    val search: (String) -> Unit,
    val openAsset: (String) -> Unit,
    val closeAsset: () -> Unit,
    val openRecord: (LedgerRow) -> Unit,
    val closeRecord: () -> Unit,
    val openEditor: (String) -> Unit,
    val editRecord: (ExpenseDraft) -> Unit,
    val editDraft: (ExpenseDraft) -> Unit,
    val closeEditor: () -> Unit,
    val discardDraft: () -> Unit,
    val saveDraft: () -> Unit,
    val setSearchFilters: (String, String, String) -> Unit = { _, _, _ -> },
    val setAssetView: (String, String) -> Unit = { _, _ -> },
    val openCollection: (String) -> Unit = {},
    val closeCollection: () -> Unit = {},
    val trashRecord: ((RecordDetail) -> Unit)? = null,
    val openPending: () -> Unit = {},
    val closePending: () -> Unit = {},
    val retryPending: () -> Unit = {},
    val reviewPending: (String) -> Unit = {},
    val discardPending: (String) -> Unit = {},
    val confirmDuplicate: () -> Unit = {},
)
