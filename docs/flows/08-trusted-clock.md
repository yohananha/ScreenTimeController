# Flow 8: Trusted clock

The child controls the TV's clock and time zone. Every rule keyed on "now" or "today" (quota, allowed
hours, instant lock, allow-all-day, bonus expiry) used to move with it. So the TV never uses the device
clock for decisions.

## Interface

[`TrustedClock`](../../shared/src/main/java/com/screentime/shared/time/TrustedClock.kt) provides
`now()`, `zone()`, `today()`, `localNow()` and `wallOffsetMillis()`.

- TV binding: [`TvTrustedClock`](../../tv/src/main/java/com/screentime/tv/time/TvTrustedClock.kt)
- Mobile parent app: [`FamilyZoneClock`](../../shared/src/main/java/com/screentime/shared/time/FamilyZoneClock.kt).
  It uses the device's own instant (nothing is enforced on the phone) but the **family zone**, fed in by
  [`FamilyZoneSync`](../../mobile/src/main/java/com/screentime/mobile/time/FamilyZoneSync.kt).
- Web parent app: no clock object. [`useFamilyToday`](../../web/src/hooks/useFamilyToday.ts) gives today's
  date in the family zone (`isoDateInZone` in [`localDate.ts`](../../web/src/models/localDate.ts)).

## Sources of "now", best first

1. **Server anchor.** [`TvHeartbeat.beat()`](../../tv/src/main/java/com/screentime/tv/time/TvHeartbeat.kt)
   writes `devices/{id}.lastSeen = serverTimestamp` and reads the value back. That server time plus
   `elapsedRealtime` since (monotonic, can't be changed in Settings) is "now". The beat runs on service
   connect and every 5 minutes.
2. **Platform network time** (`SystemClock.currentNetworkTimeClock()`, API 33+).
3. **Lower bound.** The last trusted time is persisted with the boot count. "now" is at least that time
   plus the uptime since. Offline after a reboot, we use `max(device clock, lower bound)`: a clock set
   *back* is caught, but one set *forward* can't be detected offline.

## Zone

`families/{id}/settings/timezone` is the single definition of "today" for the whole family:

- The TV: `TvHeartbeat` mirrors it into `TvTrustedClock`, so changing the TV's own time zone doesn't move
  "today".
- Parent apps: `FamilyZoneSync` (mobile) and `useFamilyToday` (web) use it for every date they write or
  compare: today's usage doc, instant lock, allow-all-day, bonus, and the History range. Both re-check
  every minute so screens roll over at the family's midnight.
- It's seeded from the first parent client that opens the app (`ensureFamilyTimezone` in web `AppShell`
  and mobile `AuthViewModel`). Until it loads, parent clients fall back to their own zone.

Display-only text (the date header, which weekday is highlighted on the schedule screens) still uses the
parent device's own date. Nothing reads it back.

Tests: [`useFamilyToday.test.ts`](../../web/src/hooks/useFamilyToday.test.ts),
[`localDate.test.ts`](../../web/src/models/localDate.test.ts),
[`FamilyZoneClockTest`](../../shared/src/test/java/com/screentime/shared/time/FamilyZoneClockTest.kt).

## How the rest of the code uses it

- [`UsageDay`](../../tv/src/main/java/com/screentime/tv/usage/UsageDay.kt) uses `wallOffsetMillis()` to
  translate the trusted day into wall-clock terms for `UsageStatsManager` (which timestamps events on the
  wall clock), and to detect jumps.
- `BonusStore` expiry, `evaluate()`, and `DailyResetWorker.runIfOverdue` all take trusted time.
- Countdowns (lockout, request cooldown) use `elapsedRealtime`.

## Gotchas

- `DailyResetWorker.schedule()` computes its initial delay from `ZoneId.systemDefault()` and the device
  clock. It only affects *when* the reset job fires. `runIfOverdue` uses trusted time, and `BonusStore`
  expiry is trusted regardless, so in the worst case a stale device bonus is cleared late. Worth fixing for
  consistency ([health.md](../health.md#known-risks)).
- Tests: [`TvTrustedClockTest`](../../tv/src/test/java/com/screentime/tv/time/TvTrustedClockTest.kt),
  [`UsageDayTest`](../../tv/src/test/java/com/screentime/tv/usage/UsageDayTest.kt).
