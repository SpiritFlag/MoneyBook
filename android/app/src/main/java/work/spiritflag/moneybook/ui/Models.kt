package work.spiritflag.moneybook.ui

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
)

data class AssetData(val asset: AssetSummary, val rows: List<LedgerRow>)

data class DetailField(val label: String, val value: String)

data class RecordDetail(
    val row: LedgerRow,
    val details: List<DetailField>,
    val draft: ExpenseDraft? = null,
    val revision: Int? = null,
)

data class CollectionData(
    val title: String,
    val rows: List<LedgerRow>,
    val total: String? = null,
    val pending: Int = 0,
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
    val searchRows: List<LedgerRow>? = null,
    val searchLoading: Boolean = false,
    val searchError: String? = null,
    val assetId: String? = null,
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
    val openCollection: (String) -> Unit = {},
    val closeCollection: () -> Unit = {},
    val trashRecord: ((RecordDetail) -> Unit)? = null,
    val openFullBook: ((String) -> Unit)? = null,
)
