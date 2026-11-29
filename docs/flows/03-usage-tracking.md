# Flow 3: Usage tracking

How the TV measures "minutes watched today" per app and gets it to parents.

```mermaid
flowchart TD
  USM[UsageStatsManager events] --> UT[UsageTracker.millisPerPackage]
  CP[CountablePackages: launcher-visible apps] --> UT
  UT --> UA[UsageAccounting.foregroundMillis<br/>event pairs → ms per pkg]
  UA --> UD[UsageDay.fold<br/>bank across clock jumps, max with observed, high-water mark]
  A11y[A11y minute ticker: active window] -->|creditObservedForeground| UD
  UD --> Eval[evaluate → block decision]
  UD --> UR[UsageRecorder.record]
  UR --> Room[(Room usage table)]
  UR --> FS[("families/{id}/usage/{date}")]
  W[UsageWorker every 15 min] --> UT
  W --> IAR[InstalledAppsReporter → tvApps/*]
```

## The layers

| Class | Job |
|---|---|
| [`CountablePackages`](../../tv/src/main/java/com/screentime/tv/usage/CountablePackages.kt) | Which packages count: anything with a `LEANBACK_LAUNCHER` or `LAUNCHER` activity, **minus** the home launcher and this app. Cached for 1 h and invalidated by [`PackageChangeReceiver`](../../tv/src/main/java/com/screentime/tv/usage/PackageChangeReceiver.kt) |
| [`UsageAccounting`](../../tv/src/main/java/com/screentime/tv/usage/UsageAccounting.kt) | Pure function: events → foreground ms. A RESUMED closes every other open session (only one app is in front on a TV). A PAUSED only closes when it's for the activity in front. STOPPED is ignored on purpose. Screen-off, keyguard or shutdown closes all sessions. An open session is capped at 6 h |
| [`UsageDay`](../../tv/src/main/java/com/screentime/tv/usage/UsageDay.kt) | Pure state for one trusted day: detects wall-clock jumps over 2 min and banks the total so far; merges in directly-observed time (max of the two); never lets the total go down |
| [`UsageTracker`](../../tv/src/main/java/com/screentime/tv/usage/UsageTracker.kt) | Wires the above to Android: builds the query window from the [trusted clock](08-trusted-clock.md), with look-back so a session that started before midnight is still seen. `restoreToday()` seeds from Room after a restart |
| [`UsageRecorder`](../../tv/src/main/java/com/screentime/tv/usage/UsageRecorder.kt) | Writes to Room and Firestore. Skips a sample identical to the last one (so an idle TV costs no writes). Deletes rows for packages that no longer count |
| [`UsageWorker`](../../tv/src/main/java/com/screentime/tv/usage/UsageWorker.kt) | 15-minute WorkManager backstop for when the accessibility service isn't running; also syncs `tvApps` |

## Two independent counts

1. **Event log**: `UsageStatsManager` RESUMED/PAUSED pairs. Accurate when the platform reports
   everything, but OEM builds drop events.
2. **Observed**: every minute the accessibility service reads the active application window. If the same
   app was active at both ends of the minute, it credits the elapsed monotonic time (at most 2 min) to
   that app.

`UsageDay.fold` takes the **max per package**, so missing platform events can't make watch time
disappear.

## Where to change it

- What counts as screen time: `CountablePackages.build()` and the `alwaysCount` argument (packages with an
  explicit per-app limit always count, even without a launcher entry).
- Sampling cadence: the minute ticker in `EnforcementAccessibilityService`, and the `UsageWorker.schedule`
  interval in `ScreenTimeTvApp`.
- Firestore shape: `recordUsage` in `FirestoreRepository.kt` (stamps `expireAt` for the 90-day TTL; for old TV builds that don't, `stampUsageExpiry` in `functions/src/retention.ts` does).

## Gotchas

- `UsageAccounting` and `UsageDay` are pure and well tested
  ([`UsageAccountingTest`](../../tv/src/test/java/com/screentime/tv/usage/UsageAccountingTest.kt),
  [`UsageDayTest`](../../tv/src/test/java/com/screentime/tv/usage/UsageDayTest.kt)). Put new logic there,
  not in `UsageTracker`.
- This app is **never** counted, even if a limit names it. Otherwise the block overlay would feed its own
  quota.
- After a clock jump *back*, over-counting is possible. That's deliberate: errors go toward less screen
  time.
- Both stores **merge**, so removing a package from the countable set needs the explicit stale-row delete
  in `UsageRecorder`.
