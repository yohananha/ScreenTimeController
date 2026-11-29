# Data model

The source of truth is [`firestore.rules`](../firestore.rules). Every writable doc has its own match block
with an exact field list and types. If you add a field, **you must add it to the rule**, or writes fail.
The catch-all under `families/{id}` denies writes.

## Firestore tree

```
users/{uid}                      displayName, familyId, language          — owner rw; family members read
  private/push                   tokens[]                                 — owner only (FCM tokens)

families/{familyId}              ownerUid, roles{uid: admin|user}, devices[]
  usage/{yyyy-MM-dd}             perAppMillis{pkg: ms}, updatedAt, expireAt   — TV (or admin) writes
  limits/overall                 overallDailyMinutes  (-1 = unlimited, default 120)
  limits/perApp/apps/{pkg}       dailyLimitMinutes    (-1 = "always allow")
  limits/timeFrame               enabled, windowsByDay{…}
  limits/allDay                  date | null, indefinite
  limits/instantLock             locked, date
  limits/bonus                   date, extraMinutes   — same-day cap raise
  bonusLog/{id}                  minutes, date, grantedBy, createdAt, expireAt  — append-only
  tvApps/{pkg}                   label                — TV publishes launchable apps
  codes/{6 digits}               extraMinutes, createdAt, expiresAt   — parents only; TV can't read
  requests/{id}                  appPackage, requestedMinutes, status, createdAt, expireAt,
                                 respondedAt, approvedMinutes, deniedReason (server-set)
  settings/lockout               durationMinutes, mode(timer|parent), locked, lockedUntil,
                                 failureCount, failureWindowStart, lockedAt,
                                 lockoutCount, lockoutWindowStart   — counters are server-only
  settings/language              code ("en" | "he")
  settings/timezone              zone (IANA)          — defines "today" on the TV

devices/{deviceId}               familyId, name, lastSeen   — created only by claimTvPairing
invites/{code}                   familyId, createdBy, createdAt, expiresAt, used, usedBy — server-only
pairings/{code}                  deviceId, createdAt, expiresAt             — server-only
rateLimits/{key}                 count, windowStart, expiresAt              — server-only
config/announcement              id, active, title, body, ctaEmail, emailSubject — console-edited
```

## Who writes what

| Doc | Parent (member) | Parent (admin) | Owner | TV | Functions |
|---|---|---|---|---|---|
| `families/{id}` roles | — | ✓ (owner stays admin) | ✓ | — | ✓ (join) |
| `families/{id}` devices | — | — | shrink only (unpair) | — | ✓ (claim) |
| `limits/*` | ✓ | ✓ | ✓ | read only | — |
| `usage/{date}` | — | ✓ | ✓ | ✓ | — |
| `codes/*` | create/list/delete | ✓ | ✓ | **no access** | consume |
| `requests/*` | approve/deny | + delete | + delete | create pending | deny (validation) |
| `settings/lockout` | config + unlock | ✓ | ✓ | clear an *expired timer* lock only | set lock / counters |
| `devices/{id}` | rename | rename | rename + delete | stamp `lastSeen` | create |

Note that "member" (`user` role) can already edit limits. The rules use `isMemberOf` for limits, not
`isAdminOf`. The README's role table under-describes this.

## Room (TV, encrypted)

[`AppDatabase`](../shared/src/main/java/com/screentime/shared/room/AppDatabase.kt) is a SQLCipher database
(`screen_time_enc.db`). Its passphrase is wrapped by an Android Keystore key
([`DbKeyProvider`](../shared/src/main/java/com/screentime/shared/room/DbKeyProvider.kt)).

| Table | Used for |
|---|---|
| `UsageEntity` (date, package, millis) | Local copy of the day's usage; floors the count after a process restart |
| `BonusEntity` | The device-wide bonus expiry, so an active grant survives a reboot |
| `AppLimitEntity` | Used only by the legacy mobile `LimitsRepository` |

`fallbackToDestructiveMigration` is on, which is fine because everything in Room can be rebuilt from
Firestore or is short-lived. If the Keystore key is lost, the DB is recreated.

## Retention (TTL)

[`firestore.indexes.json`](../firestore.indexes.json) defines TTL policies on `expiresAt` (`invites`,
`pairings`, `codes`, `rateLimits`) and on `expireAt` (`usage`, `requests`, `bonusLog`, 90 days). Note the two
different spellings. Clients stamp `expireAt` when they write. TV builds before v0.1.22-beta and older
mobile builds don't, so the `stamp*Expiry` triggers in
[`functions/src/retention.ts`](../functions/src/retention.ts) fill it in on create for any doc that
arrives without it. Docs older than the triggers were stamped by
[`functions/scripts/backfillExpireAt.js`](../functions/scripts/backfillExpireAt.js) (last run
2026-11-29; it's safe to re-run).

## Shared constants that must agree

| Constant | Places |
|---|---|
| Max requested minutes (240) | `firestore.rules` `requests` create, `MAX_REQUESTED_MINUTES` in `functions/src/index.ts` |
| Wrong-code attempts (5 / 60 s), lockout 15 min | `functions/src/index.ts`, `LockoutSettings.kt`, web `LockoutSettings.ts` |
| `UNLIMITED = -1`, default overall 120 | `Limits.kt`, web `models/constants.ts` |
| Package-name regex | `isPackageName` in rules, `PACKAGE_NAME_RE` in functions |
