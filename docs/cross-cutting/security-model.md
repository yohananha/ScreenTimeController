# Security model

## Principles

1. **Rules are the boundary.** Clients are untrusted code. [`firestore.rules`](../../firestore.rules)
   checks role, field list and type on every write. Updates are checked on the keys they *change*
   (`touchesOnly`), so old docs carrying retired fields stay writable.
2. **Privilege escalation only happens server-side.** Joining a family, pairing a TV, redeeming a code and
   deletion are callable Cloud Functions using the admin SDK. The matching collections (`invites`,
   `pairings`, `rateLimits`) are `allow read, write: if false`.
3. **The TV is hostile.** It reads limits, writes usage, `tvApps` and pending requests, stamps `lastSeen`,
   and clears an *already expired* timer lock. Nothing else.
4. **Default deny.** A catch-all under `families/{id}` allows reads to members and devices and denies all
   writes. A new doc type needs its own rule block. (A blanket member-write catch-all used to override
   narrower denies, because rules are a union.)

## Roles

| Role | How you get it | Notable powers |
|---|---|---|
| Owner | `families.ownerUid` (the creator), immutable | Pair and unpair TVs, delete the family. Always `admin` |
| `admin` | Promoted by an admin | Invite, change roles, delete requests |
| `user` | Joined with an invite | Edit limits, create codes, approve or deny requests, lockout settings |
| TV device | uid in `families.devices` | See principle 3 |

## Anti-abuse

| Threat | Defence | Where |
|---|---|---|
| Guessing invite or pairing codes | 8-char invites (~10¹²); per-uid rate limits; anonymous refused | `functions/src/index.ts`, `rateLimit.ts` |
| Guessing unlock codes | 5/60 s lock, escalates to parent-only lock on the 3rd within 24 h; TV can't read `codes` | `redeemCode` |
| Notification spam | 1 push per family per 60 s; TV-side 60 s cooldown | `onNewTimeRequest`, `RequestController` |
| Spoofed notification text | App label stripped of control and bidi characters, max 60 chars | `sanitizeLabel` |
| Clock or zone tampering on the TV | Trusted clock; server-time checks on lock expiry | [flow 8](../flows/08-trusted-clock.md) |
| Wrong-typed data breaking the TV parser | Typed schema checks in the rules | `optInt`, `optBool`, … |
| Doc bloat | Bounded maps (`perAppMillis` ≤ 500 keys, `windowsByDay` ≤ 7), string lengths | rules |
| Predictable codes | `crypto.randomInt` (functions), rejection-sampled `getRandomValues` (web) | `codes.ts`, `secureSixDigits` |
| Local data at rest on the TV | SQLCipher, Keystore-wrapped passphrase | `DbKeyProvider` |
| FCM token exposure | Tokens in `users/{uid}/private/push`, owner-only | rules |

## Tests

- Rules: [`functions/test/rules/firestore.rules.test.ts`](../../functions/test/rules/firestore.rules.test.ts) (emulator)
- Functions: [`securityHardening.test.ts`](../../functions/src/__tests__/securityHardening.test.ts) and the per-function tests

**Any rule change needs a rules test.** CI runs them on every PR (`rules` job).
