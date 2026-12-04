package work.spiritflag.moneybook.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import coil3.compose.SubcomposeAsyncImage
import coil3.compose.SubcomposeAsyncImageContent

@Composable
fun MoneyBookApp(state: AppState, actions: AppActions, avatarUrl: String? = null) {
    MoneyTheme {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            BookContent(state, actions, avatarUrl)
        }
    }
}

@Composable
private fun BookContent(state: AppState, actions: AppActions, avatarUrl: String?) {
    var assetTab by rememberSaveable { mutableStateOf(false) }
    var searchOpen by rememberSaveable { mutableStateOf(false) }
    var accountOpen by rememberSaveable { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val screens = key(state.signedIn) { rememberSaveableStateHolder() }
    val closeAsset = {
        state.assetId?.let { screens.removeState("asset/$it") }
        actions.closeAsset()
    }
    val closeSearch = {
        screens.removeState("search")
        searchOpen = false
        actions.search("")
    }
    LaunchedEffect(state.notice) {
        state.notice?.let { snackbar.showSnackbar(it, withDismissAction = true) }
    }
    LaunchedEffect(state.signedIn) {
        if (!state.signedIn) {
            searchOpen = false
            accountOpen = false
            assetTab = false
        }
    }

    BackHandler(state.signedIn && (state.editorOpen || state.pendingOpen || state.recordOpen || state.collectionOpen || state.assetId != null || searchOpen)) {
        when {
            state.editorOpen -> if (!state.draftSaving) actions.closeEditor()
            state.pendingOpen -> actions.closePending()
            state.recordOpen -> actions.closeRecord()
            state.collectionOpen -> actions.closeCollection()
            state.assetId != null -> closeAsset()
            searchOpen -> closeSearch()
        }
    }

    val isReading = state.pendingOpen || state.recordOpen || state.assetId != null || state.collectionOpen || searchOpen
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
        if (!state.signedIn) {
            TopBar(state, actions, avatarUrl = null, onAccount = {})
            LoginPage(state, actions)
        } else if (state.editorOpen) {
            if (state.needsLogin) LoginRecovery(state, actions)
            when (state.draft?.kind) {
                in managementKinds -> NativeManagementEditor(state, actions)
                in taskKinds -> NativeTaskEditor(state, actions)
                "operation", "statement-payment" -> NativeOperationEditor(state, actions)
                else -> ExpenseEditor(state, actions)
            }
        } else {
            if (!isReading) TopBar(state, actions, avatarUrl) { accountOpen = true }
            if (!state.pendingOpen) SyncBanner(state, actions.openPending)
            if (state.needsLogin) LoginRecovery(state, actions)
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when {
                    state.pendingOpen -> PendingChangesPage(state, actions)
                    state.recordOpen -> RecordPage(state, actions)
                    state.collectionOpen -> CollectionPage(state, actions)
                    state.assetId != null -> screens.SaveableStateProvider("asset/${state.assetId}") {
                        AssetPage(state, actions.copy(closeAsset = closeAsset))
                    }
                    searchOpen -> screens.SaveableStateProvider("search") { SearchPage(state, actions, closeSearch) }
                    assetTab -> screens.SaveableStateProvider("assets") { AssetsPage(state, actions) }
                    else -> screens.SaveableStateProvider("day") { DayPage(state, actions, openSearch = { searchOpen = true }) }
                }
                SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter))
            }
            if (!isReading) {
                PrimaryNavigation(
                    assetTab = assetTab,
                    pending = state.draft != null,
                    openLedger = { assetTab = false },
                    openAssets = { assetTab = true },
                    record = { actions.openEditor("expense") },
                )
            }
        }
    }

    if (accountOpen && state.signedIn) {
        AlertDialog(
            onDismissRequest = { accountOpen = false },
            title = { Text("MoneyBook 계정") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                    Text(state.accountName ?: "로그인한 장부를 사용 중이에요.")
                    state.accountError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                }
            },
            dismissButton = {
                TextButton(onClick = {
                    actions.signOut()
                }) { Text("로그아웃") }
            },
            confirmButton = { TextButton(onClick = { accountOpen = false }) { Text("닫기") } },
        )
    }
}

@Composable
private fun TopBar(state: AppState, actions: AppActions, avatarUrl: String?, onAccount: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(start = 19.dp, end = 8.dp, top = 5.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        MoneyMark()
        Column(Modifier.weight(1f)) {
            MoneyWordmark()
            if (state.dayLoading) Text("장부 갱신 중", color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            else if (state.accountError != null && state.signedIn) Text("계정 상태 확인", color = colors.error,
                style = MaterialTheme.typography.labelSmall)
        }
        if (state.signedIn) {
            IconButton(onClick = actions.refreshDay) { LineIcon(Glyph.Refresh, label = "새로고침") }
            IconButton(onClick = onAccount, modifier = Modifier.semantics { contentDescription = "계정" }) {
                if (avatarUrl == null) {
                    LineIcon(Glyph.Account)
                } else {
                    SubcomposeAsyncImage(
                        model = avatarUrl,
                        contentDescription = null,
                        modifier = Modifier.size(32.dp).clip(CircleShape),
                        contentScale = ContentScale.Crop,
                        success = { SubcomposeAsyncImageContent(Modifier.testTag("clerk-profile-photo")) },
                        loading = { LineIcon(Glyph.Account) },
                        error = { LineIcon(Glyph.Account) },
                    )
                }
            }
        }
    }
    HorizontalDivider(color = colors.outlineVariant)
}

@Composable
private fun LoginRecovery(state: AppState, actions: AppActions) {
    val colors = MaterialTheme.colorScheme
    Surface(color = colors.secondaryContainer, modifier = Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(state.accountError ?: "로그인을 다시 확인해 주세요.", Modifier.weight(1f),
                color = colors.onSecondaryContainer, style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = actions.signIn, enabled = !state.signingIn) { Text("다시 로그인") }
        }
    }
}

@Composable
private fun LoginPage(state: AppState, actions: AppActions) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxHeight().verticalScroll(rememberScrollState()).padding(horizontal = 26.dp, vertical = 52.dp),
        verticalArrangement = Arrangement.spacedBy(17.dp),
    ) {
        MoneyMark(large = true)
        Text("내 장부 열기", style = MaterialTheme.typography.headlineMedium)
        Text("기존 MoneyBook 계정으로 로그인하면\n휴대폰에서도 같은 장부를 사용할 수 있어요.", color = colors.onSurfaceVariant)
        state.accountError?.let { StatusCard("로그인을 확인해 주세요", it) }
        Button(
            onClick = actions.signIn,
            enabled = !state.signingIn,
            shape = FieldShape,
            modifier = Modifier.heightIn(min = 48.dp),
        ) {
            Text(if (state.signingIn) "로그인 연결 중" else "MoneyBook 로그인", fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun PrimaryNavigation(
    assetTab: Boolean,
    pending: Boolean,
    openLedger: () -> Unit,
    openAssets: () -> Unit,
    record: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    HorizontalDivider(color = colors.outlineVariant)
    Row(
        Modifier.fillMaxWidth().background(colors.surface).padding(horizontal = 14.dp, vertical = 8.dp).selectableGroup(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        NavTab("내역", Glyph.Ledger, !assetTab, openLedger, Modifier.weight(1f))
        NavTab("자산", Glyph.Wallet, assetTab, openAssets, Modifier.weight(1f))
        Button(
            onClick = record,
            modifier = Modifier.weight(1.46f).heightIn(min = 52.dp),
            shape = RoundedCornerShape(15.dp),
            contentPadding = ButtonDefaults.ButtonWithIconContentPadding,
        ) {
            LineIcon(if (pending) Glyph.Receipt else Glyph.Add, Modifier.padding(end = 4.dp), tint = colors.onPrimary)
            Text(if (pending) "이어서 쓰기" else "기록", fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun NavTab(label: String, glyph: Glyph, selected: Boolean, open: () -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val color = if (selected) colors.onPrimaryContainer else colors.onSurfaceVariant
    Column(
        modifier.clip(FieldShape)
            .background(if (selected) colors.primaryContainer else colors.surface)
            .selectable(selected = selected, role = Role.Tab, onClick = open)
            .heightIn(min = 48.dp).padding(vertical = 5.dp, horizontal = 5.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        LineIcon(glyph, tint = color)
        Text(label, color = color, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
internal fun ReaderHeader(title: String, hint: String? = null, close: () -> Unit, action: @Composable (() -> Unit)? = null) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(start = 7.dp, end = 14.dp, top = 7.dp, bottom = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = close) { LineIcon(Glyph.Back, label = "뒤로") }
        Column(Modifier.weight(1f).padding(start = 3.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge)
            hint?.let { Text(it, style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant) }
        }
        action?.invoke()
    }
    HorizontalDivider(color = colors.outlineVariant)
}
