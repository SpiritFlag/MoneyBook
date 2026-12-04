package work.spiritflag.moneybook

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import work.spiritflag.moneybook.data.SyncResult

class MoneyBookSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val book = (applicationContext as MoneyBookApplication).book
        return if (book.syncPending() == SyncResult.RETRY && runAttemptCount < 5) Result.retry() else Result.success()
    }
}
