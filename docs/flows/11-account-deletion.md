# Flow 11: Account and family deletion, data retention

Data about a child must not outlive the family that collected it. Code:
[`functions/src/deletion.ts`](../../functions/src/deletion.ts).

## `deleteFamily(familyId)`: owner only

`deleteFamilyData`:

1. Clears `users/{uid}.familyId` for each member still pointing here (their apps fall back to onboarding).
2. Deletes `devices/*` and `invites/*` with this `familyId` (TVs drop back to pairing).
3. `recursiveDelete(families/{id})` removes every subcollection: usage, limits, codes, requests, settings,
   tvApps, bonusLog.

## `deleteAccount()`: any parent

1. For every family the caller belongs to: if they **own** it, the whole family is deleted (for all
   members; the UI warns first). Otherwise the caller is removed from `roles`.
2. Revokes the caller's unused invites.
3. `recursiveDelete(users/{uid})`, including `private/push`.
4. Deletes the Firebase Auth user (ignoring `user-not-found`).

Web entry point: [`useAccountDeletion`](../../web/src/hooks/useAccountDeletion.ts) and
[`AccountSection`](../../web/src/components/AccountSection.tsx).

## Automatic retention

| Data | Expires |
|---|---|
| `usage/{date}`, `requests/{id}` | 90 days, via `expireAt` and a TTL policy |
| `codes`, `invites`, `pairings`, `rateLimits` | Own `expiresAt`, via a TTL policy |
| `bonusLog` | **Never.** Append-only, no TTL ([health.md](../health.md#known-risks)) |

TTL deletion is asynchronous (typically within 24 h of expiry). Code paths must still check `expiresAt`
themselves, and they do.

## Gotchas

- Use `recursiveDelete`. Deleting a doc in Firestore does **not** delete its subcollections.
- Tests: [`deletion.test.ts`](../../functions/src/__tests__/deletion.test.ts).
