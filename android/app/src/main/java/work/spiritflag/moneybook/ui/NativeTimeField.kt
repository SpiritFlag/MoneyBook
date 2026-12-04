package work.spiritflag.moneybook.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.input.KeyboardType
import work.spiritflag.moneybook.data.canonicalLedgerTime
import work.spiritflag.moneybook.data.ledgerTimeHint

@Composable
internal fun NativeTimeField(
    label: String,
    time: String?,
    enabled: Boolean,
    allowSeconds: Boolean = false,
    update: (String?) -> Unit,
) {
    val text = time.orEmpty().replace(":", "")
    val limit = if (allowSeconds) 6 else 4
    var focused by remember { mutableStateOf(false) }
    val invalid = text.isNotEmpty() && canonicalLedgerTime(text, allowSeconds) == null &&
        (!focused || text.length == 4 || text.length == limit)

    OutlinedTextField(
        value = text,
        onValueChange = { input ->
            val edited = input.trim()
            val canonical = canonicalLedgerTime(edited, allowSeconds)
            when {
                edited.isEmpty() -> update(null)
                canonical != null -> update(canonical)
                edited.length <= limit && edited.all { it in '0'..'9' } -> update(edited)
            }
        },
        modifier = Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused },
        label = { Text(label) },
        placeholder = { Text("1704") },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        singleLine = true,
        enabled = enabled,
        shape = FieldShape,
        isError = invalid,
        supportingText = if (invalid) ({ Text(ledgerTimeHint(allowSeconds)) }) else null,
        trailingIcon = if (time != null && enabled) ({
            IconButton(onClick = { update(null) }) { LineIcon(Glyph.Close, label = "시각 지우기") }
        }) else null,
    )
}
