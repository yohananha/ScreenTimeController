# Flow 4: Enforcement

The decision "block this app now?" is a pure function,
[`EnforcementPolicy.decide()`](../../tv/src/main/java/com/screentime/tv/service/EnforcementPolicy.kt). It returns
`Allow(reason)` or `Block(reason, nextAllowedAt, canGoHome)`.
[`EnforcementAccessibilityService.evaluate()`](../../tv/src/main/java/com/screentime/tv/service/EnforcementAccessibilityService.kt)
supplies the inputs (trusted today and now, limits, home launcher, whether the device bonus is active, a
lazy usage read) and acts on the result. Every rule below is tested in
[`EnforcementPolicyTest`](../../tv/src/test/java/com/screentime/tv/service/EnforcementPolicyTest.kt).

## When evaluation runs

- the foreground package changes (`TYPE_WINDOW_STATE_CHANGED`)
- limits change in Firestore (so "block now" takes effect immediately)
- `BonusStore` changes, **and again at the bonus expiry instant**
- every minute (the time-frame window opening or closing, quota crossed while watching)

## Precedence (first match wins)

```mermaid
flowchart TD
  S([evaluate pkg]) --> IL{instantLockedDate == today?}
  IL -- yes --> B1[BLOCK: InstantLocked]
  IL -- no --> AA{allowAllDayIndefinite<br/>or allowAllDayDate == today?}
  AA -- yes --> U1[unblock]
  AA -- no --> HL{pkg is home launcher?}
  HL -- yes --> U2[unblock]
  HL -- no --> AL{per-app limit == -1<br/>'always allow'?}
  AL -- yes --> U3[unblock]
  AL -- no --> BS{BonusStore active?<br/>code / approved request}
  BS -- yes --> U4[unblock]
  BS -- no --> TF{inside allowed hours<br/>or same-day bonus > 0?}
  TF -- no --> B2[BLOCK: OutsideHours + next window]
  TF -- yes --> Q{used ≥ perApp + bonus<br/>or total ≥ overall + bonus?}
  Q -- yes --> B3[BLOCK: DailyLimitReached<br/>Go home only if per-app-only]
  Q -- no --> U5[unblock]
```

"today" and "now" are always from `TrustedClock` ([flow 8](08-trusted-clock.md)). "Same-day bonus" and
"bonus" in the last two steps are the `limits/bonus` cap raise. Since v0.1.30, any same-day bonus also
lifts the allowed-hours block, while still being added to both daily caps. `BonusStore` is the *other*
bonus ([flow 7](07-bonus-time.md)).

Usage is only read (one `UsageStatsManager` query, or the minute tick's own sample) when the decision
reaches the daily-limit step.

## Blocking mechanics

- `block()` fires `GLOBAL_ACTION_HOME` **once per blocked package**, so playback actually stops, then
  shows the overlay. `sentHomeFor` suppresses the launcher's own window event. Without that, the launcher
  (never over limit) would immediately evaluate as "unblock".
- [`BlockOverlayController`](../../tv/src/main/java/com/screentime/tv/overlay/BlockOverlayController.kt)
  adds a full-screen `TYPE_APPLICATION_OVERLAY` `ComposeView` through `WindowManager`, always on the main
  thread. It supplies its own lifecycle and SavedState owners, intercepts Back, and rebuilds the view when
  the family language changes.
- The UI is [`BlockOverlayContent.kt`](../../tv/src/main/java/com/screentime/tv/ui/BlockOverlayContent.kt):
  the block screen, keypad (codes), request flow, waiting, approved, denied and locked states.

## Where to change it

- A new limit type: add it to [`Limits`](../../shared/src/main/java/com/screentime/shared/model/Limits.kt),
  `limitsFlow` (Kotlin), the web repository plus [`useLimits`](../../web/src/hooks/useLimits.ts), and a
  rule block in `firestore.rules`. If it's date-stamped, the parent clients must stamp it with the
  family-zone today ([flow 8](08-trusted-clock.md#zone)). Then give it a place in
  `EnforcementPolicy.decide()`, add test rows, and update the diagram above.
- A new block reason: `BlockReason` enum, `EnforcementPolicy`, and `BlockOverlayContent`.

## Gotchas

- Keep `EnforcementPolicy` free of Android and I/O. Anything stateful (sending the app home, overlay,
  logging) belongs in the service.
- The overall limit leaves "nowhere to go", so "Go home" is only offered for a per-app block.
- `limits/allDay.indefinite` allows whatever the date. Any client that ends Allow mode must delete
  **both** `date` and `indefinite` (`setAllowAllDay(id, null)` in Kotlin and web). Until 2026-11-28 web
  only deleted `date`, so a TV set to "every day" from mobile stayed allowed.
- The minute ticker uses `LocalDateTime.now()` for *cadence only*. That's fine, because no decision uses
  it.
- Enforcement only exists while the accessibility service is on. Parents see a stale `devices/{id}.lastSeen`
  (the heartbeat runs every 5 min) if it gets disabled.
