# Flow 4: Enforcement

The decision "block this app now?" lives in `evaluate()` in
[`EnforcementAccessibilityService`](../../tv/src/main/java/com/screentime/tv/service/EnforcementAccessibilityService.kt).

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
  BS -- no --> TF{inside allowed hours?}
  TF -- no --> B2[BLOCK: OutsideHours + next window]
  TF -- yes --> Q{used ≥ perApp + bonus<br/>or total ≥ overall + bonus?}
  Q -- yes --> B3[BLOCK: DailyLimitReached<br/>Go home only if per-app-only]
  Q -- no --> U5[unblock]
```

"today" and "now" are always from `TrustedClock` ([flow 8](08-trusted-clock.md)). "bonus" in the last
step is the same-day `limits/bonus` cap raise. `BonusStore` is the *other* bonus
([flow 7](07-bonus-time.md)).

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
  `limitsFlow` (Kotlin) **and** `subscribeLimits` (web), a rule block in `firestore.rules`, then pick its
  place in the precedence above.
- A new block reason: `BlockReason` enum and `BlockOverlayContent`.

## Gotchas

- `evaluate()` has **no unit test**. The logic is inline in an `AccessibilityService`
  ([health.md](../health.md#test-gaps)). Be careful there, or extract it into a pure function first.
- The overall limit leaves "nowhere to go", so "Go home" is only offered for a per-app block.
- The minute ticker uses `LocalDateTime.now()` for *cadence only*. That's fine, because no decision uses
  it.
- Enforcement only exists while the accessibility service is on. Parents see a stale `devices/{id}.lastSeen`
  (the heartbeat runs every 5 min) if it gets disabled.
