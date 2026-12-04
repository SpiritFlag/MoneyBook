package work.spiritflag.moneybook

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import work.spiritflag.moneybook.ui.MoneyBookApp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val book = (application as MoneyBookApplication).book
        setContent {
            val state by book.state.collectAsStateWithLifecycle()
            val profile by book.profile.collectAsStateWithLifecycle(initialValue = null)
            MoneyBookApp(state, book.actions, avatarUrl = profile?.imageFor(book.profileAccount))
        }
    }

    override fun onResume() {
        super.onResume()
        (application as MoneyBookApplication).book.refreshIfStale()
    }
}
