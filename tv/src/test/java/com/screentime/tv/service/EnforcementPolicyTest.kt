package com.screentime.tv.service

import com.google.common.truth.Truth.assertThat
import com.screentime.shared.model.AppLimit
import com.screentime.shared.model.Limits
import com.screentime.shared.model.TimeFrameSchedule
import com.screentime.shared.model.TimeFrameWindow
import com.screentime.tv.service.EnforcementDecision.Allow
import com.screentime.tv.service.EnforcementDecision.Block
import org.junit.Test
import java.time.DayOfWeek
import java.time.LocalDateTime

/** The precedence table in docs/flows/04-enforcement.md, rule by rule. */
class EnforcementPolicyTest {

    private val today = "2026-11-28" // a Saturday
    private val yesterday = "2026-11-27"
    private val afternoon = LocalDateTime.of(2026, 11, 28, 15, 0)
    private val night = LocalDateTime.of(2026, 11, 28, 22, 30)

    private val yt = "com.google.android.youtube.tv"
    private val netflix = "com.netflix.ninja"
    private val launcher = "com.google.android.tvlauncher"

    /** Allowed 08:00–20:00 every day. */
    private val daytimeOnly = TimeFrameSchedule(
        enabled = true,
        windowsByDay = DayOfWeek.entries.associateWith { listOf(TimeFrameWindow(8 * 60, 20 * 60)) },
    )

    private fun minutes(m: Int) = m * 60_000L

    private fun decide(
        limits: Limits,
        pkg: String = yt,
        now: LocalDateTime = afternoon,
        deviceBonus: Boolean = false,
        usage: Map<String, Long> = emptyMap(),
    ) = EnforcementPolicy.decide(
        pkg = pkg,
        limits = limits,
        today = today,
        now = now,
        homeLauncherPackage = launcher,
        deviceBonusActive = deviceBonus,
        usage = { usage },
    )

    private val ytLimit60 = Limits(
        overallDailyMinutes = 120,
        perApp = mapOf(yt to AppLimit(yt, 60)),
    )

    // 1. Instant lock

    @Test fun `instant lock today blocks over everything else`() {
        val limits = ytLimit60.copy(instantLockedDate = today, allowAllDayIndefinite = true)
        assertThat(decide(limits, deviceBonus = true)).isEqualTo(Block(BlockReason.InstantLocked))
        assertThat(decide(limits, pkg = launcher)).isEqualTo(Block(BlockReason.InstantLocked))
    }

    @Test fun `instant lock from an earlier day is ignored`() {
        assertThat(decide(ytLimit60.copy(instantLockedDate = yesterday))).isEqualTo(Allow(AllowReason.WithinLimits))
    }

    // 2. Allow all day

    @Test fun `allow all day today allows over limit and outside hours`() {
        val limits = ytLimit60.copy(allowAllDayDate = today, timeFrame = daytimeOnly)
        assertThat(decide(limits, now = night, usage = mapOf(yt to minutes(500))))
            .isEqualTo(Allow(AllowReason.AllowAllDay))
    }

    @Test fun `allow all day indefinitely ignores the date`() {
        assertThat(decide(ytLimit60.copy(allowAllDayIndefinite = true), usage = mapOf(yt to minutes(500))))
            .isEqualTo(Allow(AllowReason.AllowAllDay))
    }

    @Test fun `allow all day from an earlier day is ignored`() {
        assertThat(decide(ytLimit60.copy(allowAllDayDate = yesterday), usage = mapOf(yt to minutes(60))))
            .isInstanceOf(Block::class.java)
    }

    // 3. Home launcher

    @Test fun `the home launcher is never blocked by limits or schedule`() {
        val limits = ytLimit60.copy(timeFrame = daytimeOnly)
        assertThat(decide(limits, pkg = launcher, now = night, usage = mapOf(yt to minutes(500))))
            .isEqualTo(Allow(AllowReason.HomeLauncher))
    }

    // 4. Always allow

    @Test fun `an always-allowed app runs past the overall limit and outside hours`() {
        val limits = ytLimit60.copy(
            perApp = ytLimit60.perApp + (netflix to AppLimit(netflix, Limits.UNLIMITED)),
            timeFrame = daytimeOnly,
        )
        assertThat(decide(limits, pkg = netflix, now = night, usage = mapOf(yt to minutes(500))))
            .isEqualTo(Allow(AllowReason.AlwaysAllowed))
    }

    // 5. Device bonus (code / approved request)

    @Test fun `an active device bonus allows over limit and outside hours`() {
        val limits = ytLimit60.copy(timeFrame = daytimeOnly)
        assertThat(decide(limits, now = night, deviceBonus = true, usage = mapOf(yt to minutes(500))))
            .isEqualTo(Allow(AllowReason.DeviceBonus))
    }

    // 6. Allowed hours

    @Test fun `outside allowed hours blocks and reports when the schedule reopens`() {
        val decision = decide(ytLimit60.copy(timeFrame = daytimeOnly), now = night)
        assertThat(decision).isEqualTo(
            Block(BlockReason.OutsideHours, nextAllowedAt = LocalDateTime.of(2026, 11, 29, 8, 0)),
        )
    }

    @Test fun `a same-day parent bonus lifts the allowed-hours schedule`() {
        val limits = ytLimit60.copy(timeFrame = daytimeOnly, bonusDate = today, bonusMinutes = 15)
        assertThat(decide(limits, now = night)).isEqualTo(Allow(AllowReason.WithinLimits))
    }

    @Test fun `a stale parent bonus does not lift the schedule`() {
        val limits = ytLimit60.copy(timeFrame = daytimeOnly, bonusDate = yesterday, bonusMinutes = 15)
        assertThat(decide(limits, now = night)).isInstanceOf(Block::class.java)
    }

    @Test fun `a same-day bonus lifts the schedule but daily limits still apply`() {
        val limits = ytLimit60.copy(timeFrame = daytimeOnly, bonusDate = today, bonusMinutes = 15)
        assertThat(decide(limits, now = night, usage = mapOf(yt to minutes(75))))
            .isEqualTo(Block(BlockReason.DailyLimitReached, canGoHome = true))
    }

    // 7. Daily limits

    @Test fun `reaching the per-app limit blocks and offers go home`() {
        assertThat(decide(ytLimit60, usage = mapOf(yt to minutes(60))))
            .isEqualTo(Block(BlockReason.DailyLimitReached, canGoHome = true))
    }

    @Test fun `just under the per-app limit is allowed`() {
        assertThat(decide(ytLimit60, usage = mapOf(yt to minutes(60) - 1)))
            .isEqualTo(Allow(AllowReason.WithinLimits))
    }

    @Test fun `reaching the overall limit blocks without go home`() {
        val usage = mapOf(yt to minutes(30), netflix to minutes(90))
        assertThat(decide(ytLimit60, usage = usage))
            .isEqualTo(Block(BlockReason.DailyLimitReached, canGoHome = false))
        // An app with no per-app limit is blocked by the overall limit too.
        assertThat(decide(ytLimit60, pkg = netflix, usage = usage))
            .isEqualTo(Block(BlockReason.DailyLimitReached, canGoHome = false))
    }

    @Test fun `both limits reached means no go home`() {
        assertThat(decide(ytLimit60, usage = mapOf(yt to minutes(120))))
            .isEqualTo(Block(BlockReason.DailyLimitReached, canGoHome = false))
    }

    @Test fun `a same-day bonus raises both caps`() {
        val limits = ytLimit60.copy(bonusDate = today, bonusMinutes = 10)
        assertThat(decide(limits, usage = mapOf(yt to minutes(65)))).isEqualTo(Allow(AllowReason.WithinLimits))
        assertThat(decide(limits, usage = mapOf(yt to minutes(70))))
            .isEqualTo(Block(BlockReason.DailyLimitReached, canGoHome = true))
        assertThat(decide(limits, pkg = netflix, usage = mapOf(netflix to minutes(125))))
            .isEqualTo(Allow(AllowReason.WithinLimits))
    }

    @Test fun `unlimited overall with no per-app limit never blocks`() {
        val limits = Limits(overallDailyMinutes = Limits.UNLIMITED)
        assertThat(decide(limits, usage = mapOf(yt to minutes(1_000)))).isEqualTo(Allow(AllowReason.WithinLimits))
    }

    // Usage is only read when the limits are actually checked.

    @Test fun `usage is not queried when an earlier rule decides`() {
        var queried = false
        val usage = { queried = true; emptyMap<String, Long>() }
        EnforcementPolicy.decide(yt, ytLimit60.copy(timeFrame = daytimeOnly), today, night, launcher, false, usage)
        EnforcementPolicy.decide(yt, ytLimit60, today, afternoon, launcher, deviceBonusActive = true, usage = usage)
        assertThat(queried).isFalse()

        EnforcementPolicy.decide(yt, ytLimit60, today, afternoon, launcher, false, usage)
        assertThat(queried).isTrue()
    }
}
