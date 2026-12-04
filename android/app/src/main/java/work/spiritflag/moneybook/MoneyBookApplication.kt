package work.spiritflag.moneybook

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.clerk.api.Clerk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import work.spiritflag.moneybook.data.BookAccount
import work.spiritflag.moneybook.data.BookController
import work.spiritflag.moneybook.data.DraftStore
import work.spiritflag.moneybook.data.MoneyBookApi
import work.spiritflag.moneybook.data.OfflineStore
import java.util.concurrent.TimeUnit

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
        val connectivity = getSystemService(ConnectivityManager::class.java)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val offline = OfflineStore(this)
        book = BookController(
            account,
            base?.let { MoneyBookApi(it, account, offline) },
            DraftStore(this),
            offline,
            scope,
            networkAvailable = {
                connectivity.getNetworkCapabilities(connectivity.activeNetwork)
                    ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
            },
            scheduleSync = {
                val request = OneTimeWorkRequestBuilder<MoneyBookSyncWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                    .build()
                WorkManager.getInstance(this).enqueueUniqueWork("moneybook-sync", ExistingWorkPolicy.KEEP, request)
            },
        )
        runCatching {
            connectivity.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                    scope.launch { book.connectivityChanged() }
                }

                override fun onLost(network: Network) {
                    scope.launch { book.connectivityChanged() }
                }
            })
        }
    }
}
