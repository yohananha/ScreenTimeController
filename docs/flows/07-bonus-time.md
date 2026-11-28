# Flow 7: Bonus time

There are **two different things called "bonus"**. Mixing them up is the most common source of confusion
in this codebase.

| | Device bonus (`BonusStore`) | Same-day cap raise (`limits/bonus`) |
|---|---|---|
| Granted by | Redeeming a code; approving a request | Parent taps "+ time" (Bonus sheet) |
| Stored | TV only: Room `BonusEntity` + in-memory flow | Firestore `families/{id}/limits/bonus {date, extraMinutes}` + `bonusLog` |
| Meaning | "Everything is allowed until time *T*" | "Today's per-app and overall limits are each *N* minutes higher, and allowed hours don't apply today" |
| Bypasses time-frame (allowed hours)? | **Yes** | **Yes**, while > 0 today (since v0.1.30) |
| Expires | At *T* (trusted clock); cleared at daily reset | When `date` is no longer today |
| Code | [`BonusStore.kt`](../../shared/src/main/java/com/screentime/shared/limits/BonusStore.kt) | `addBonus` in `FirestoreRepository.kt` / `firestoreRepository.ts` |

## Device bonus

- `addBonus(ms)` extends from **max(now, current expiry)**, so grants stack.
- The enforcement service watches `bonuses`, re-evaluates right away (dismissing the overlay), and
  schedules another evaluation for the expiry instant.
- [`DailyResetWorker`](../../tv/src/main/java/com/screentime/tv/usage/DailyResetWorker.kt) clears it at
  midnight, and `runIfOverdue` at app start catches up if the TV was off.

## Same-day cap raise and the over-limit fix (v0.1.29)

`addBonus` runs as a transaction that reads the current bonus, the overall limit and today's usage:

```
overage  = clamp(ceil(usedMinutes) − overallMinutes, 0, MAX)
newBonus = min(max(existingToday, overage) + minutes, MAX)
```

Before v0.1.29 a +15 grant to a child already 20 minutes over the limit disappeared into the overage, and
nothing visibly changed. Now the stored bonus first covers the overage. The Kotlin and TypeScript versions
must stay in step. Tests: [`LimitsBonusTest`](../../shared/src/test/java/com/screentime/shared/model/LimitsBonusTest.kt),
[`BonusStoreTest`](../../shared/src/test/java/com/screentime/shared/limits/BonusStoreTest.kt).

## Gotchas

- The `date` the parent client writes is **that client's local date**: `localIsoDate()` on web, and
  `SystemTrustedClock` (device zone) on mobile. The TV compares it against today **in the family time
  zone**. If a parent's browser is in a different zone from `settings/timezone`, a bonus granted around
  midnight can be dated "yesterday" from the TV's point of view and silently ignored. The same applies to
  `allDay.date` and `instantLock.date`. Tracked in [health.md](../health.md#known-risks).
- The overage calculation uses the overall limit only. A per-app overage isn't covered.
