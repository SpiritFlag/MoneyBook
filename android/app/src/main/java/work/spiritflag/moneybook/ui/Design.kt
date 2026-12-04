package work.spiritflag.moneybook.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import work.spiritflag.moneybook.R

private val Daylight = lightColorScheme(
    primary = Color(0xFF214F3D),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDDECE0),
    onPrimaryContainer = Color(0xFF173B2D),
    secondary = Color(0xFF875A30),
    secondaryContainer = Color(0xFFF3E6D4),
    onSecondaryContainer = Color(0xFF5B391C),
    background = Color(0xFFFAF8F2),
    surface = Color(0xFFFAF8F2),
    surfaceContainerLow = Color(0xFFFFFEFA),
    surfaceContainer = Color(0xFFF0EFE7),
    surfaceContainerHigh = Color(0xFFEAEDE3),
    onSurface = Color(0xFF1E2E26),
    onBackground = Color(0xFF1E2E26),
    onSurfaceVariant = Color(0xFF53635A),
    outline = Color(0xFF697B6E),
    outlineVariant = Color(0xFFD9DFD4),
)

private val Night = darkColorScheme(
    primary = Color(0xFFA6DABD),
    onPrimary = Color(0xFF153B2B),
    primaryContainer = Color(0xFF284A3A),
    onPrimaryContainer = Color(0xFFD3EADF),
    secondary = Color(0xFFEDBD87),
    secondaryContainer = Color(0xFF483722),
    onSecondaryContainer = Color(0xFFFAD6AA),
    background = Color(0xFF161D19),
    surface = Color(0xFF161D19),
    surfaceContainerLow = Color(0xFF1D2721),
    surfaceContainer = Color(0xFF26312A),
    surfaceContainerHigh = Color(0xFF303A32),
    onSurface = Color(0xFFE3EDE4),
    onBackground = Color(0xFFE3EDE4),
    onSurfaceVariant = Color(0xFFB7C6BC),
    outline = Color(0xFF889B8D),
    outlineVariant = Color(0xFF3D4D42),
)

private val defaults = Typography()
private val MoneyTypography = defaults.copy(
    headlineMedium = defaults.headlineMedium.copy(fontWeight = FontWeight.Bold, letterSpacing = (-.6).sp),
    headlineSmall = defaults.headlineSmall.copy(fontWeight = FontWeight.Bold, letterSpacing = (-.45).sp),
    titleLarge = defaults.titleLarge.copy(fontWeight = FontWeight.Bold, letterSpacing = (-.2).sp),
    titleMedium = defaults.titleMedium.copy(fontWeight = FontWeight.SemiBold),
    bodyMedium = defaults.bodyMedium.copy(lineHeight = 22.sp),
    labelMedium = defaults.labelMedium.copy(letterSpacing = .05.sp),
)

internal val PaperShape = RoundedCornerShape(17.dp)
internal val FieldShape = RoundedCornerShape(11.dp)

@Composable
internal fun MoneyTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (isSystemInDarkTheme()) Night else Daylight,
        typography = MoneyTypography,
        content = content,
    )
}

@Composable
internal fun MoneyMark(modifier: Modifier = Modifier, large: Boolean = false) {
    Surface(
        modifier = modifier.size(if (large) 75.dp else 39.dp),
        shape = RoundedCornerShape(if (large) 23.dp else 12.dp),
        color = MaterialTheme.colorScheme.primaryContainer,
    ) {
        Image(
            painter = painterResource(R.drawable.moneybook_mark),
            contentDescription = null,
            contentScale = ContentScale.Crop,
        )
    }
}

@Composable
internal fun MoneyWordmark() {
    Text(
        "MoneyBook",
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Bold,
        fontSize = 25.sp,
        letterSpacing = (-.75).sp,
        maxLines = 1,
    )
}

internal enum class Glyph { Ledger, Wallet, Add, Search, Account, Back, Previous, Next, Calendar, Refresh, Close, Check, ArrowDown, ArrowUp, Transfer, Card, Chevron, Receipt }

@Composable
internal fun LineIcon(
    glyph: Glyph,
    modifier: Modifier = Modifier,
    tint: Color = MaterialTheme.colorScheme.onSurface,
    label: String? = null,
) {
    val semantics = if (label == null) Modifier else Modifier.semantics { contentDescription = label }
    Canvas(modifier.size(22.dp).then(semantics)) {
        val unit = size.minDimension / 24f
        fun xy(x: Float, y: Float) = Offset(x * unit, y * unit)
        val weight = unit * 1.75f
        fun line(vararg values: Float) {
            val path = Path().apply {
                moveTo(values[0] * unit, values[1] * unit)
                for (index in 2 until values.size step 2) lineTo(values[index] * unit, values[index + 1] * unit)
            }
            drawPath(path, tint, style = Stroke(weight, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        fun rect(left: Float, top: Float, width: Float, height: Float, radius: Float) {
            drawRoundRect(tint, xy(left, top), Size(width * unit, height * unit), CornerRadius(radius * unit), style = Stroke(weight))
        }
        when (glyph) {
            Glyph.Ledger -> {
                rect(5f, 3f, 15f, 18f, 2f); line(8f, 3f, 8f, 21f)
                line(11f, 9f, 16f, 9f); line(11f, 13f, 16f, 13f)
            }
            Glyph.Wallet -> {
                rect(3f, 6f, 18f, 14f, 2.5f); line(5f, 6f, 17f, 3f, 18f, 5.5f)
                line(21f, 10f, 16f, 10f, 14.5f, 12.5f, 16f, 15f, 21f, 15f)
                drawCircle(tint, unit * .8f, xy(17f, 12.5f))
            }
            Glyph.Add -> { line(12f, 5f, 12f, 19f); line(5f, 12f, 19f, 12f) }
            Glyph.Search -> {
                drawCircle(tint, unit * 5.6f, xy(10.4f, 10.4f), style = Stroke(weight))
                line(14.7f, 14.7f, 20f, 20f)
            }
            Glyph.Account -> {
                drawCircle(tint, unit * 3.1f, xy(12f, 8f), style = Stroke(weight))
                drawArc(tint, 190f, 160f, false, xy(5f, 14f), Size(14f * unit, 10f * unit), style = Stroke(weight, cap = StrokeCap.Round))
            }
            Glyph.Back -> { line(19f, 12f, 5f, 12f); line(11f, 6f, 5f, 12f, 11f, 18f) }
            Glyph.Previous -> line(15f, 6f, 9f, 12f, 15f, 18f)
            Glyph.Next -> line(9f, 6f, 15f, 12f, 9f, 18f)
            Glyph.Chevron -> line(7f, 10f, 12f, 15f, 17f, 10f)
            Glyph.Calendar -> {
                rect(4f, 5f, 16f, 15f, 2f)
                line(4f, 10f, 20f, 10f); line(8f, 3f, 8f, 7f); line(16f, 3f, 16f, 7f)
                drawCircle(tint, unit, xy(12f, 15f))
            }
            Glyph.Refresh -> {
                drawArc(tint, -70f, 303f, false, xy(4.5f, 4.5f), Size(15f * unit, 15f * unit), style = Stroke(weight, cap = StrokeCap.Round))
                line(20f, 5f, 20f, 10f, 15f, 10f)
            }
            Glyph.Close -> { line(6f, 6f, 18f, 18f); line(18f, 6f, 6f, 18f) }
            Glyph.Check -> line(5f, 12f, 10f, 17f, 20f, 7f)
            Glyph.ArrowDown -> { line(12f, 5f, 12f, 18f); line(7f, 13f, 12f, 18f, 17f, 13f) }
            Glyph.ArrowUp -> { line(12f, 19f, 12f, 6f); line(7f, 11f, 12f, 6f, 17f, 11f) }
            Glyph.Transfer -> {
                line(4f, 8f, 19f, 8f); line(15f, 4f, 19f, 8f, 15f, 12f)
                line(20f, 16f, 5f, 16f); line(9f, 12f, 5f, 16f, 9f, 20f)
            }
            Glyph.Card -> { rect(3f, 5f, 18f, 14f, 2f); line(3f, 10f, 21f, 10f); line(7f, 15f, 10f, 15f) }
            Glyph.Receipt -> { line(6f, 21f, 6f, 3f, 18f, 3f, 18f, 21f, 15f, 19f, 12f, 21f, 9f, 19f, 6f, 21f); line(9f, 8f, 15f, 8f); line(9f, 12f, 14f, 12f) }
        }
    }
}

@Composable
internal fun StatusCard(
    headline: String,
    message: String? = null,
    action: String? = null,
    onAction: (() -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        shape = PaperShape,
        color = colors.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            Modifier.padding(horizontal = 20.dp, vertical = 18.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(headline, style = MaterialTheme.typography.titleMedium)
            message?.let { Text(it, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium) }
            if (action != null && onAction != null) TextButton(onClick = onAction) { Text(action) }
        }
    }
}

@Composable
internal fun LoadingLedger(label: String = "장부 불러오는 중") {
    Box(Modifier.fillMaxWidth().padding(vertical = 30.dp), contentAlignment = Alignment.Center) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            CircularProgressIndicator(Modifier.size(19.dp), strokeWidth = 2.dp)
            Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
