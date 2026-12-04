package work.spiritflag.moneybook

import android.app.Application
import com.clerk.api.Clerk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import work.spiritflag.moneybook.data.BookAccount
import work.spiritflag.moneybook.data.BookController
import work.spiritflag.moneybook.data.DraftStore
import work.spiritflag.moneybook.data.MoneyBookApi

class MoneyBookApplication : Application() {
    internal lateinit var book: BookController
        private set

    override fun onCreate() {
        super.onCreate()
        val base = MoneyBookApi.baseUrl(BuildConfig.MONEYBOOK_BASE_URL)
        val key = BuildConfig.CLERK_PUBLISHABLE_KEY.trim()
        val configured = base != null && key.isNotBlank() && runCatching {
            Clerk.initialize(this, key)
        }.isSuccess
        val account = BookAccount(configured)
        book = BookController(
            account,
            base?.let { MoneyBookApi(it, account) },
            DraftStore(this),
            CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
        )
    }
}
