package work.spiritflag.moneybook.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
internal fun SyncBanner(state: AppState, open: () -> Unit) {
    if (!state.offline && !state.syncing && state.pendingChanges.isEmpty()) return
    val colors = MaterialTheme.colorScheme
    val attention = state.pendingChanges.count { it.state != "queued" }
    val label = when {
        state.syncing -> "장부 동기화 중"
        state.offline -> "오프라인 · 최근 동기화 기준"
        attention > 0 -> "확인할 변경 " + attention + "건"
        else -> "동기화 대기 중"
    }
    Surface(color = colors.secondaryContainer) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f).padding(vertical = 11.dp),
                color = colors.onSecondaryContainer, style = MaterialTheme.typography.bodySmall)
            if (state.pendingChanges.isNotEmpty()) {
                TextButton(onClick = open) { Text("대기·확인 " + state.pendingChanges.size + "건") }
            }
        }
    }
}

@Composable
internal fun PendingChangesPage(state: AppState, actions: AppActions) {
    var discard by rememberSaveable { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize()) {
        ReaderHeader("동기화할 기록", close = actions.closePending) {
            if (state.pendingChanges.any { it.state == "queued" }) {
                TextButton(onClick = actions.retryPending, enabled = !state.syncing && !state.offline) {
                    Text("다시 보내기")
                }
            }
        }
        LazyColumn(
            contentPadding = PaddingValues(16.dp, 16.dp, 16.dp, 24.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            if (state.pendingChanges.isEmpty()) item { StatusCard("대기 중인 기록이 없어요") }
            items(state.pendingChanges, key = { it.id }) { change ->
                val colors = MaterialTheme.colorScheme
                val label = when (change.state) {
                    "conflict" -> "서버에서 바뀐 내용 확인"
                    "duplicate" -> "중복 가능성 확인"
                    "rejected" -> "입력 다시 확인"
                    else -> "기기에 저장 · 동기화 대기"
                }
                Surface(Modifier.fillMaxWidth(), shape = PaperShape, color = colors.surfaceContainerLow) {
                    Column(Modifier.padding(15.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        Text(change.title.ifBlank { "제목 없는 기록" }, style = MaterialTheme.typography.titleMedium)
                        Text(change.date + " · " + label, style = MaterialTheme.typography.bodySmall,
                            color = colors.onSurfaceVariant)
                        change.message?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                        change.localDraft?.let { local ->
                            Text("내가 편집한 내용", style = MaterialTheme.typography.labelLarge)
                            Text(draftSummary(local, state.day), style = MaterialTheme.typography.bodySmall)
                        }
                        if (change.canReview || change.canDiscard) {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (change.canReview) TextButton(onClick = { actions.reviewPending(change.id) }) { Text("내용 확인") }
                                if (change.canDiscard) TextButton(onClick = { discard = change.id }) { Text("변경 버리기") }
                            }
                        }
                    }
                }
            }
        }
    }
    if (discard != null) AlertDialog(
        onDismissRequest = { discard = null },
        title = { Text("기기에 저장한 변경을 버릴까요?") },
        text = { Text("이 화면에서 보관 중인 변경을 삭제해요.") },
        dismissButton = { TextButton(onClick = { discard = null }) { Text("돌아가기") } },
        confirmButton = {
            TextButton(onClick = { discard?.let(actions.discardPending); discard = null }) { Text("버리기") }
        },
    )
}
