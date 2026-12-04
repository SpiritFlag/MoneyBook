package work.spiritflag.moneybook

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import work.spiritflag.moneybook.data.MoneyBookApi
import work.spiritflag.moneybook.ui.MoneyBookApp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val book = (application as MoneyBookApplication).book
        val base = MoneyBookApi.baseUrl(BuildConfig.MONEYBOOK_BASE_URL)
        setContent {
            val state by book.state.collectAsStateWithLifecycle()
            val workspaceAccount = if (state.signedIn) book.workspaceAccount else null
            val nativeScreens = key(workspaceAccount) { rememberSaveableStateHolder() }
            var workspacePath by rememberSaveable { mutableStateOf<String?>(null) }
            var workspaceOwner by rememberSaveable { mutableStateOf<String?>(null) }

            LaunchedEffect(workspaceAccount) {
                if (workspaceAccount != null && workspaceOwner != null && workspaceOwner != workspaceAccount) {
                    workspacePath = null
                    workspaceOwner = null
                }
            }

            val path = workspacePath
            if (path != null && base != null && workspaceAccount != null && workspaceAccount == workspaceOwner) {
                key(workspaceAccount) {
                    FullBookScreen(
                        base = base,
                        initialPath = path,
                        owner = workspaceAccount,
                        token = book::workspaceToken,
                        onClose = {
                            workspacePath = null
                            workspaceOwner = null
                            book.actions.refreshDay()
                        },
                        onPathChanged = { workspacePath = it },
                    )
                }
            } else {
                nativeScreens.SaveableStateProvider("native-ledger") {
                    MoneyBookApp(state, book.actions.copy(
                        openFullBook = if (base != null && workspaceAccount != null) {
                            { next ->
                                workspaceOwner = workspaceAccount
                                workspacePath = next
                            }
                        } else null,
                    ))
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        (application as MoneyBookApplication).book.refreshIfStale()
    }
}
