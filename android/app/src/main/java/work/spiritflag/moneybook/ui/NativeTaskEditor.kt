package work.spiritflag.moneybook.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONObject

internal val taskKinds = setOf("loan-payment", "recurring-end", "restore", "template-copy")

@Composable
internal fun NativeTaskEditor(state: AppState, actions: AppActions) {
    val draft = state.draft ?: return
    val raw = draft.operationJson ?: return
    val value = remember(raw) { JSONObject(raw) }
    val enabled = !state.draftSaving && !state.draftPending
    val title = when (draft.kind) {
        "loan-payment" -> "원리금 납입"
        "recurring-end" -> "반복 거래 종료"
        "restore" -> "휴지통에서 복원"
        else -> "자주 쓰는 거래에 추가"
    }
    val saveText = when {
        state.draftSaving -> "저장 중"
        state.offline -> "기기에 저장"
        draft.kind == "restore" -> "복원"
        draft.kind == "recurring-end" -> "반복 종료"
        else -> "저장"
    }

    fun set(key: String, text: String) {
        val changed = JSONObject(raw)
        if (key == "time") changed.putNullable(key, text) else changed.put(key, text)
        actions.editDraft(draft.copy(title = changed.optString("title", draft.title),
            date = changed.optString("date", draft.date), operationJson = changed.toString()))
    }

    Column(Modifier.fillMaxSize()) {
        ReaderHeader(title, "작성 중인 값은 휴대폰에 저장돼요", actions.closeEditor)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            StatusCard(draft.title)
            state.conflictRecord?.let { StatusCard("현재 서버 기록", it.row.title + " · " + it.row.amount) }
            when (draft.kind) {
                "loan-payment" -> OperationSection("실제 납입") {
                    val accounts = state.day?.choices.orEmpty().filter { it.kind == "account" && it.currency == "KRW" }
                        .mapNotNull { choice -> choice.assetId?.let { it to choice.name } }
                    OperationSelect("출금 계좌", value.optString("assetId"), accounts, enabled) { set("assetId", it) }
                    OperationField("실제 출금일", value.optString("date"), enabled = enabled, placeholder = "YYYY-MM-DD") { set("date", it) }
                    OperationField("시각 (선택)", value.text("time"), enabled = enabled, placeholder = "HH:mm") { set("time", it) }
                    OperationField("원금", value.optString("principal"), numeric = true, enabled = enabled) { set("principal", it) }
                    OperationField("이자", value.optString("interest"), numeric = true, enabled = enabled) { set("interest", it) }
                    OperationField("수수료", value.optString("fee"), numeric = true, enabled = enabled) { set("fee", it) }
                    OperationField("메모", value.optString("memo"), enabled = enabled) { set("memo", it) }
                }
                "recurring-end" -> OperationSection("종료 기준") {
                    Text("입력한 달부터 반복 기록이 종료돼요.")
                    OperationField("종료 월", value.optString("month"), enabled = enabled, placeholder = "YYYY-MM") { set("month", it) }
                }
                "restore" -> StatusCard("연결된 원본 기록을 함께 복원해요.")
                else -> OperationSection("템플릿 이름") {
                    OperationField("템플릿 이름", value.optString("title"), enabled = enabled) { set("title", it) }
                }
            }
            state.draftError?.let { StatusCard(it) }
        }
        Row(Modifier.fillMaxWidth().padding(13.dp), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            if (!state.draftPending) TextButton(onClick = actions.closeEditor, enabled = enabled) { Text("닫기") }
            Button(onClick = actions.saveDraft, enabled = !state.draftSaving, shape = FieldShape,
                modifier = Modifier.weight(1f)) { Text(saveText) }
        }
    }
}
