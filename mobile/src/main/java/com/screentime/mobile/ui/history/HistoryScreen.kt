package com.screentime.mobile.ui.history

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.screentime.mobile.R
import com.screentime.mobile.ui.components.ProgressBar
import com.screentime.mobile.ui.components.TopHeader
import com.screentime.mobile.ui.theme.LocalFormats
import com.screentime.mobile.ui.theme.PeachPlum
import com.screentime.mobile.ui.theme.rememberScreenPadding
import com.screentime.shared.model.UsageSnapshot
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

@Composable
fun HistoryScreen(viewModel: HistoryViewModel = hiltViewModel()) {
    val snapshots by viewModel.snapshots.collectAsState()
    val today by viewModel.today.collectAsState()
    val nonEmpty = snapshots.filter { it.perAppMillis.isNotEmpty() }
    val hPad = rememberScreenPadding()

    Box(modifier = Modifier.fillMaxSize().background(PeachPlum.colors.background), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            modifier = Modifier.fillMaxWidth().widthIn(max = 600.dp),
            contentPadding = PaddingValues(start = hPad, end = hPad, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { TopHeader(familyName = "Family", parentInitial = "P") }
            item {
                Column(modifier = Modifier.padding(top = 4.dp, bottom = 6.dp)) {
                    Text(stringResource(R.string.history_title), style = PeachPlum.typography.display, color = PeachPlum.colors.ink)
                    Text(
                        stringResource(R.string.history_subtitle),
                        style = PeachPlum.typography.caption,
                        color = PeachPlum.colors.inkMuted,
                        modifier = Modifier.padding(top = 5.dp),
                    )
                }
            }
            if (nonEmpty.isEmpty()) {
                item { EmptyState() }
            } else {
                item { WeeklyBarChartCard(snapshots, today) }
                items(nonEmpty, key = { it.date }) { snapshot -> DayCard(snapshot, today) }
            }
        }
    }
}

@Composable
private fun EmptyState() {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(PeachPlum.colors.surface, PeachPlum.radius.card)
            .padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            modifier = Modifier.size(88.dp).background(PeachPlum.colors.positiveContainer, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.Check, contentDescription = null, tint = PeachPlum.colors.positiveText, modifier = Modifier.size(40.dp))
        }
        Text(stringResource(R.string.history_empty_title), style = PeachPlum.typography.title, color = PeachPlum.colors.ink)
        Text(
            stringResource(R.string.history_empty_subtitle),
            style = PeachPlum.typography.bodyStrong,
            color = PeachPlum.colors.inkMuted,
        )
    }
}

@Composable
private fun WeeklyBarChartCard(snapshots: List<UsageSnapshot>, today: LocalDate) {
    val maxMinutes = (snapshots.maxOfOrNull { it.totalMinutes() } ?: 1).coerceAtLeast(1)
    val limit = 240 // hardcoded 4h reference like the design

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(PeachPlum.colors.surface, PeachPlum.radius.input)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            // Sort oldest-to-newest explicitly rather than relying on
            // .reversed() of whatever order the ViewModel happens to hand
            // back: under RTL a Row already mirrors left-to-right into
            // right-to-left, so reversing here on top of that would double-
            // flip and read newest-to-oldest backwards. Ascending order lets
            // the layout direction do the (correct) visual flip on its own.
            snapshots.sortedBy { it.date }.forEach { snapshot ->
                val date = LocalDate.parse(snapshot.date)
                val isToday = date == today
                val mins = snapshot.totalMinutes()
                val fraction = (mins.toFloat() / maxMinutes).coerceIn(0f, 1f)
                val color = statusColorFor(mins)
                val dayLabel = date.dayOfWeek.getDisplayName(TextStyle.NARROW, Locale.getDefault())
                Column(
                    modifier = Modifier.weight(1f),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(94.dp),
                        contentAlignment = Alignment.BottomCenter,
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .fillMaxHeight(fraction.coerceAtLeast(0.05f))
                                .clip(RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp, bottomStart = 3.dp, bottomEnd = 3.dp))
                                .background(color),
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        dayLabel,
                        style = PeachPlum.typography.label,
                        color = if (isToday) PeachPlum.colors.ink else PeachPlum.colors.inkFaint,
                    )
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            LegendDot(PeachPlum.colors.positiveDisplay, stringResource(R.string.status_on_track))
            LegendDot(PeachPlum.colors.warningDisplay, stringResource(R.string.status_almost_up))
            LegendDot(PeachPlum.colors.overDisplay, stringResource(R.string.history_legend_over_limit))
        }
    }
}

@Composable
private fun LegendDot(color: Color, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Box(modifier = Modifier.size(8.dp).background(color, CircleShape))
        Text(label, style = PeachPlum.typography.caption, color = PeachPlum.colors.inkMuted)
    }
}

private fun statusColorFor(minutes: Int): Color = when {
    minutes > 240 -> Color(0xFFE5483A)
    minutes > 180 -> Color(0xFFF2A93B)
    else -> Color(0xFF4FCFA1)
}

@Composable
private fun DayCard(snapshot: UsageSnapshot, today: LocalDate) {
    val date = LocalDate.parse(snapshot.date)
    val dayLabel = when (date) {
        today -> stringResource(R.string.history_today)
        today.minusDays(1) -> stringResource(R.string.history_yesterday)
        else -> date.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.getDefault())
    }
    val dateLabel = LocalFormats.current.clock.dayAndDate(date)
    val totalMinutes = snapshot.totalMinutes()
    val topApps = snapshot.perAppMillis.entries.sortedByDescending { it.value }.take(5)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(PeachPlum.colors.surface, PeachPlum.radius.card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column {
                Text(dayLabel, style = PeachPlum.typography.headline, color = PeachPlum.colors.ink)
                Text(dateLabel, style = PeachPlum.typography.caption, color = PeachPlum.colors.inkMuted)
            }
            Text(
                LocalFormats.current.duration.minutes(LocalContext.current.resources, totalMinutes),
                style = PeachPlum.typography.headline,
                color = PeachPlum.colors.ink,
            )
        }
        topApps.forEach { (pkg, millis) ->
            AppUsageRow(
                appName = pkg.substringAfterLast('.').replaceFirstChar { it.uppercase() },
                minutes = (millis / 60_000).toInt(),
                fraction = millis.toFloat() / snapshot.perAppMillis.values.sum().coerceAtLeast(1L),
            )
        }
    }
}

@Composable
private fun AppUsageRow(appName: String, minutes: Int, fraction: Float) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(appName, style = PeachPlum.typography.body, color = PeachPlum.colors.ink)
            Text(
                LocalFormats.current.duration.minutes(LocalContext.current.resources, minutes),
                style = PeachPlum.typography.bodyStrong,
                color = PeachPlum.colors.inkMuted,
            )
        }
        ProgressBar(
            progress = fraction.coerceIn(0f, 1f),
            fill = PeachPlum.colors.primary,
            track = PeachPlum.colors.outline,
            height = 6,
        )
    }
}

private fun UsageSnapshot.totalMinutes() = (perAppMillis.values.sum() / 60_000).toInt()
