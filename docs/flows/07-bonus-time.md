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

- The `date` a parent client writes must be **today in the family time zone** (`settings/timezone`),
  because that's what the TV compares against. Web passes `today` from
  [`useFamilyToday`](../../web/src/hooks/useFamilyToday.ts) into `addBonus`, `subscribeBonus`,
  `setInstantLock` and `subscribeInstantLock`. Mobile gets it from `clock.today()` on
  [`FamilyZoneClock`](../../shared/src/main/java/com/screentime/shared/time/FamilyZoneClock.kt). Never use
  the browser's or phone's own date here. Until 2026-11-28 both clients did, so a parent in another zone
  could grant a bonus the TV ignored as "yesterday". The same rule applies to `allDay.date`,
  `instantLock.date` and the usage doc id.
- The overage calculation uses the overall limit only. A per-app overage isn't covered.
