package com.screentime.tv.service

import com.screentime.shared.model.Limits
import java.time.LocalDateTime

/** Why [EnforcementPolicy] let an app run — for logs and tests. */
enum class AllowReason { AllowAllDay, HomeLauncher, AlwaysAllowed, DeviceBonus, WithinLimits }

sealed interface EnforcementDecision {
    data class Allow(val because: AllowReason) : EnforcementDecision

    /**
     * @param nextAllowedAt for [BlockReason.OutsideHours], when the schedule
     *   next opens (null if it never does this week).
     * @param canGoHome whether the overlay offers "Go home" — only for a
     *   per-app block, since an exhausted overall limit leaves nowhere to go.
     */
    data class Block(
        val reason: BlockReason,
        val nextAllowedAt: LocalDateTime? = null,
        val canGoHome: Boolean = false,
    ) : EnforcementDecision
}

/**
 * The block-or-allow decision for one foreground app, as a pure function so
 * the precedence order can be unit-tested (docs/flows/04-enforcement.md).
 * [EnforcementAccessibilityService] supplies the inputs and acts on the
 * result; nothing here touches Android.
 *
 * First matching rule wins:
 *  1. instant lock for today → block (nothing pierces it)
 *  2. allow all day (today, or indefinitely) → allow
 *  3. the home launcher → allow (it's where a blocked app was sent)
 *  4. per-app "always allow" (-1) → allow
 *  5. device-wide bonus (code / approved request) active → allow
 *  6. outside allowed hours, unless a same-day parent bonus exists → block
 *  7. per-app or overall daily limit (each raised by the same-day bonus) → block
 *  8. otherwise → allow
 *
 * "today" and "now" must come from the trusted clock, never the device clock.
 */
object EnforcementPolicy {

    /**
     * @param today trusted date as yyyy-MM-dd (the format [Limits] stores).
     * @param now trusted local time in the family zone.
     * @param usage foreground millis per package for today. Only invoked
     *   when the daily limits are actually checked, so callers can defer an
     *   expensive UsageStatsManager query.
     */
    fun decide(
        pkg: String,
        limits: Limits,
        today: String,
        now: LocalDateTime,
        homeLauncherPackage: String?,
        deviceBonusActive: Boolean,
        usage: () -> Map<String, Long>,
    ): EnforcementDecision {
        if (limits.instantLockedDate == today) {
            return EnforcementDecision.Block(BlockReason.InstantLocked)
        }
        if (limits.allowAllDayIndefinite || limits.allowAllDayDate == today) {
            return EnforcementDecision.Allow(AllowReason.AllowAllDay)
        }
        if (pkg == homeLauncherPackage) {
            return EnforcementDecision.Allow(AllowReason.HomeLauncher)
        }
        val perAppLimit = limits.perApp[pkg]
        if (perAppLimit?.dailyLimitMinutes == Limits.UNLIMITED) {
            return EnforcementDecision.Allow(AllowReason.AlwaysAllowed)
        }
        if (deviceBonusActive) {
            return EnforcementDecision.Allow(AllowReason.DeviceBonus)
        }

        // A parent's same-day extra time lifts the allowed-hours schedule and
        // raises both daily caps. A stale-dated bonus counts as 0.
        val bonusMinutesToday = limits.bonusFor(today)
        if (bonusMinutesToday <= 0 && !limits.timeFrame.isAllowedAt(now)) {
            return EnforcementDecision.Block(
                BlockReason.OutsideHours,
                nextAllowedAt = limits.timeFrame.nextAllowedMinute(now),
            )
        }

        val perPackage = usage()
        val bonusMillis = bonusMinutesToday * MILLIS_PER_MINUTE
        val perAppExceeded = perAppLimit != null &&
            (perPackage[pkg] ?: 0L) >= perAppLimit.dailyLimitMinutes * MILLIS_PER_MINUTE + bonusMillis
        val overallExceeded = limits.overallDailyMinutes != Limits.UNLIMITED &&
            perPackage.values.sum() >= limits.overallDailyMinutes * MILLIS_PER_MINUTE + bonusMillis

        return if (perAppExceeded || overallExceeded) {
            EnforcementDecision.Block(
                BlockReason.DailyLimitReached,
                canGoHome = perAppExceeded && !overallExceeded,
            )
        } else {
            EnforcementDecision.Allow(AllowReason.WithinLimits)
        }
    }

    private const val MILLIS_PER_MINUTE = 60_000L
}
