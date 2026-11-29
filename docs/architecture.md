# Architecture

## The pieces

```mermaid
flowchart LR
  subgraph TV["Android TV (tv/ + shared/)"]
    A11y[EnforcementAccessibilityService]
    Overlay[BlockOverlayController]
    Usage[UsageTracker / UsageRecorder]
    Room[(Room + SQLCipher)]
  end
  subgraph Parent["Parent clients"]
    Web["web/ (React, primary)"]
    Mobile["mobile/ (Compose, legacy)"]
  end
  subgraph Firebase
    FS[(Firestore)]
    CF[Cloud Functions]
    FCM[FCM]
    Auth[Auth]
  end
  GH[GitHub Releases]

  A11y --> Overlay
  A11y --> Usage --> Room
  Usage -- "usage/{date}" --> FS
  FS -- "limits/*, settings/* (live)" --> A11y
  Overlay -- requests/{id} --> FS
  Overlay -- redeemCode --> CF
  Web -- limits, codes, approvals --> FS
  Mobile -- same as web --> FS
  Web -- invites, pairing, deletion --> CF
  FS -- onCreate requests --> CF --> FCM --> Web
  TV -- update check --> GH
  Mobile -- update check --> GH
```

| Module | What it is | Talks to |
|---|---|---|
| `tv/` | Android TV app: measures usage, enforces limits, shows the block overlay | Firestore, Functions (`createTvPairing`, `redeemCode`), GitHub Releases |
| `shared/` | Android library used by `tv/` and `mobile/`: Firestore repository, models, Room, trusted clock, update checker | — |
| `web/` | Parent app (React + Vite), hosted on Firebase Hosting. **The primary parent client** | Firestore, Functions, FCM web push |
| `mobile/` | Original Android parent app. **Legacy**, kept until `web/` reaches full parity | Same as web |
| `functions/` | Cloud Functions (Node 22, TS): the privileged operations, the push trigger, and the `expireAt` safety-net triggers | Firestore (admin SDK), FCM, Auth |
| `firestore.rules` | The real security boundary: every client write is schema- and role-checked | — |

## Identities

- **Parents** sign in with Google. Their uid is a key in `families/{id}.roles`.
- **The TV** signs in **anonymously**. Its anonymous uid *is* its `deviceId`
  ([`DeviceFamilyIdProvider`](../shared/src/main/java/com/screentime/shared/auth/DeviceFamilyIdProvider.kt)).
  The TV is "paired" when its uid is in `families/{id}.devices` and `devices/{deviceId}.familyId` points
  back at the family.
- Anonymous uids cost nothing to create, so any endpoint someone could brute-force refuses them
  (`requireNonAnonymous` in [`functions/src/codes.ts`](../functions/src/codes.ts)).

## Trust boundaries

The TV is the device being restricted, so **the TV is treated as hostile**: a child can change its clock,
time zone, or (in theory) its Firebase token. So:

- The TV can **read** limits but never write them (rules).
- The TV can **create** a pending time request but never approve one (rules).
- The TV **cannot read unlock codes**. Redemption goes through `redeemCode`, which enforces lockout in a
  transaction.
- "Now" and "today" on the TV come from a server-anchored clock, not the device clock
  ([trusted clock](flows/08-trusted-clock.md)).

Parent clients are trusted to the extent of their role. Anything that would let a user grant themselves
privileges (joining a family, pairing a TV) is a Cloud Function, so the rules can stay closed.

## Two parent clients, one contract

[`web/src/firebase/firestoreRepository.ts`](../web/src/firebase/firestoreRepository.ts) is a port of
[`shared/.../FirestoreRepository.kt`](../shared/src/main/java/com/screentime/shared/firestore/FirestoreRepository.kt).
Field names, defaults and transaction logic (e.g. `addBonus`) must match. A change to one is a change to
both until `mobile/` is removed. See [health.md](health.md#duplication--parity-debt).

## TV process at a glance

```mermaid
flowchart TD
  App[ScreenTimeTvApp.onCreate] --> PCR[register PackageChangeReceiver]
  App --> UW[schedule UsageWorker every 15 min]
  App --> DR[schedule DailyResetWorker + runIfOverdue]
  App --> HB[construct TvHeartbeat: mirrors family zone]
  App --> LC[construct TvLocaleController: mirrors family language]
  Svc[EnforcementAccessibilityService.onServiceConnected] --> Beat[heartbeat.beat + restoreToday]
  Svc --> L1[collect limits → evaluate]
  Svc --> L2[collect foreground pkg → evaluate]
  Svc --> L3[collect BonusStore → evaluate, re-evaluate at expiry]
  Svc --> L4[minute ticker: credit, record, heartbeat every 5, evaluate]
```

Real-time enforcement only runs while the accessibility service is enabled. `UsageWorker` is a 15-minute
backstop for *recording* usage, not for blocking.
