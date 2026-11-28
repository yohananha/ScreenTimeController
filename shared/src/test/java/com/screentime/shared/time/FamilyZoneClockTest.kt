package com.screentime.shared.time

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

class FamilyZoneClockTest {

    // 23:30 UTC on Nov 28: already Nov 29 in Jerusalem, still Nov 28 in New York.
    private val lateEvening = Instant.parse("2026-11-28T23:30:00Z")
    private val newYork = ZoneId.of("America/New_York")

    @Test fun `today is the family's day, not the phone's`() {
        val clock = FamilyZoneClock({ lateEvening }, { newYork })
        assertThat(clock.today()).isEqualTo(LocalDate.of(2026, 11, 28))

        clock.setZone("Asia/Jerusalem")
        assertThat(clock.zone()).isEqualTo(ZoneId.of("Asia/Jerusalem"))
        assertThat(clock.today()).isEqualTo(LocalDate.of(2026, 11, 29))
        assertThat(clock.now()).isEqualTo(lateEvening) // the instant is the device's own
    }

    @Test fun `no zone, or an unknown one, falls back to the device zone`() {
        val clock = FamilyZoneClock({ lateEvening }, { newYork })
        clock.setZone("Asia/Jerusalem")
        clock.setZone(null)
        assertThat(clock.zone()).isEqualTo(newYork)

        clock.setZone("Not/AZone")
        assertThat(clock.zone()).isEqualTo(newYork)
    }

    @Test fun `todayFlow emits again when the family day rolls over`() = runTest {
        // Each read moves the device clock on a minute, starting at 23:58 Jerusalem time.
        val start = Instant.parse("2026-11-28T21:58:00Z")
        var reads = 0L
        val clock = FamilyZoneClock({ start.plusSeconds(60 * reads++) }, { newYork })
            .apply { setZone("Asia/Jerusalem") }

        // Reads: 23:58, 23:59 (same day, dropped by distinctUntilChanged), 00:00.
        val days = clock.todayFlow(tickMillis = 60_000).take(2).toList()

        assertThat(days).containsExactly(LocalDate.of(2026, 11, 28), LocalDate.of(2026, 11, 29)).inOrder()
        assertThat(reads).isEqualTo(3)
    }
}
