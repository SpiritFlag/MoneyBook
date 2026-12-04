package work.spiritflag.moneybook.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import org.json.JSONArray
import org.json.JSONObject

internal val managementKinds = setOf("asset", "asset-visibility", "asset-order", "card", "currency")

@Composable
internal fun NativeManagementMenu(day: DayData?, date: String, close: () -> Unit, actions: AppActions) {
    var section by rememberSaveable { mutableStateOf<String?>(null) }
    val heading = when (section) {
        "asset" -> "자산 관리"
        "card" -> "카드 관리"
        "card-ledger" -> "카드 승인·명세서"
        "currency" -> "재화 관리"
        else -> "장부 관리"
    }
    fun edit(kind: String, raw: String? = null) {
        close()
        actions.editRecord(nativeManagementDraft(kind, date, raw))
    }
    fun browse(target: String) {
        close()
        actions.openCollection(target)
    }

    AlertDialog(
        onDismissRequest = close,
        title = { Text(heading) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (section == null) {
                    ManagementAction("자산 관리") { section = "asset" }
                    ManagementAction("카드 관리") { section = "card" }
                    ManagementAction("재화 관리") { section = "currency" }
                    ManagementAction("카드 승인·명세서") { section = "card-ledger" }
                    ManagementAction("정리할 일") { browse("review") }
                    ManagementAction("반복 거래") { browse("recurring") }
                    ManagementAction("원리금 납입") { browse("loan-payments") }
                    ManagementAction("휴지통") { browse("trash") }
                } else {
                    when (section) {
                        "asset" -> {
                            ManagementAction("자산 추가") { edit("asset") }
                            val assets = day?.rawAssets.orEmpty()
                            if (assets.size >= 2) {
                                ManagementAction("자산 순서 변경") {
                                    val ids = JSONArray(assets.map { it.id })
                                    val raw = JSONObject().put("ids", ids).put("expectedIds", ids)
                                        .put("names", JSONObject(assets.associate { it.id to it.name }))
                                    edit("asset-order", raw.toString())
                                }
                            }
                            assets.forEach { row ->
                                val hidden = JSONObject(row.raw).optBoolean("hidden")
                                ManagementAction(if (hidden) row.name + " · 숨김" else row.name) { edit("asset", row.raw) }
                                ManagementAction(if (hidden) "표시 · " + row.name else "숨김 · " + row.name) {
                                    edit("asset-visibility", row.raw)
                                }
                            }
                        }
                        "card" -> {
                            ManagementAction("카드 추가") { edit("card") }
                            day?.rawCards.orEmpty().forEach { ManagementAction(it.name) { edit("card", it.raw) } }
                        }
                        "card-ledger" -> {
                            ManagementAction("전체 카드 내역") { browse("cards") }
                            day?.rawCards.orEmpty().forEach { card ->
                                ManagementAction(card.name) { browse("card/" + card.id) }
                            }
                        }
                        "currency" -> {
                            ManagementAction("재화 추가") { edit("currency") }
                            day?.gameCurrencies.orEmpty().forEach { ManagementAction(it.name) { edit("currency", it.raw) } }
                        }
                    }
                }
            }
        },
        dismissButton = if (section != null) ({ TextButton(onClick = { section = null }) { Text("관리 목록") } }) else null,
        confirmButton = { TextButton(onClick = close) { Text("닫기") } },
    )
}

@Composable
private fun ManagementAction(text: String, open: () -> Unit) {
    TextButton(onClick = open, modifier = Modifier.fillMaxWidth()) { Text(text) }
}
