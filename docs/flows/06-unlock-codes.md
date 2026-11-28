# Flow 6: Unlock codes

A parent generates a 6-digit one-time code and the child types it on the TV.

```mermaid
sequenceDiagram
  participant P as Parent (web)
  participant FS as Firestore
  participant TV as TV overlay
  participant CF as redeemCode

  P->>FS: codes/{6 digits} {extraMinutes, createdAt, expiresAt: +5 min}
  TV->>CF: redeemCode(familyId, code)
  CF->>FS: one txn: paired? → locked? → code valid? → consume / count failure
  alt ok
    CF-->>TV: extraMinutes → BonusStore.addBonus
  else wrong (5th in 60 s)
    CF->>FS: settings/lockout locked=true, lockedUntil (or none = parent-only)
    CF-->>TV: not-found
  else locked
    CF-->>TV: failed-precondition
  end
  FS-->>TV: CodeRedeemer.lockout flow updates the overlay
```

## Steps in code

1. **Create.** Web `createCode` in [`firestoreRepository.ts`](../../web/src/firebase/firestoreRepository.ts)
   picks a code with `secureSixDigits()` (rejection sampling over `crypto.getRandomValues`) and skips ones
   already in use. Rules require exactly 6 digits, `createdAt == request.time`, and `expiresAt` at most
   1 day away (clients use 5 min). UI: [`UnlockSheet`](../../web/src/components/UnlockSheet.tsx),
   [`useCodes`](../../web/src/hooks/useCodes.ts).
2. **Redeem.** [`CodeRedeemer.redeem`](../../tv/src/main/java/com/screentime/tv/overlay/CodeRedeemer.kt)
   calls the function and, on success, adds a `BonusStore` bonus.
3. **Server.** `redeemCode` in [`functions/src/index.ts`](../../functions/src/index.ts) does everything in
   **one transaction**: is the device paired, is entry locked, is the code valid, then consume it and reset
   the counter, or count the failure.

## Lockout and escalation

| Stage | Rule (from `functions/src/index.ts`) |
|---|---|
| Failure window | 5 wrong codes within 60 s → lock |
| Timer lock | `lockedUntil = now + durationMinutes` (default 15) |
| Escalation | 3rd lock within 24 h → **parent-unlock** lock (no `lockedUntil`) |
| Parent mode | If `settings/lockout.mode == "parent"`, every lock needs a parent |
| Expiry | A timer lock past `lockedUntil` counts as over on the server, even before the TV clears it |

The TV may only *clear* an expired timer lock (`clearExpiredLockout`). The rules check
`lockedUntil <= request.time` on the server's clock, so a child can't clear it early by changing the
device clock. `LockoutSettings.needsParent` is true for parent mode **or** a lock with no `lockedUntil`.

## Where to change it

- Constants: `MAX_WRONG_CODE_ATTEMPTS`, `ATTEMPT_WINDOW_MS`, `DEFAULT_LOCKOUT_MINUTES`,
  `ESCALATE_AFTER_LOCKOUTS`. Mirror changes in
  [`LockoutSettings.kt`](../../shared/src/main/java/com/screentime/shared/model/LockoutSettings.kt) and
  [`web/src/models/LockoutSettings.ts`](../../web/src/models/LockoutSettings.ts).
- Parent lockout settings: [`useLockout`](../../web/src/hooks/useLockout.ts).

## Gotchas

- The TV has **no read access** to `codes/*`. Keep it that way. A compromised TV token must not be able to
  list codes and skip the lockout.
- Every write in `redeemCode` happens inside the transaction. Throwing inside a transaction rolls it
  back, which is why `claimTvPairing` returns a flag and throws *afterwards*. Use the same pattern if you
  add cleanup-on-error.
- A redeemed code grants **device-wide** time from now, like an approved request.
