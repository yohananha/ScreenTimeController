# Testing

Layered test suite covering Android logic, Compose UI, Firebase Cloud Functions,
and Firestore security rules. Designed so the fast PR gate runs in ~5–10 minutes
on GitHub Actions, while slower instrumented UI tests run on release tags.

## Layers

| Layer                       | Tool                                   | Runs on              | Module(s)                   |
| --------------------------- | -------------------------------------- | -------------------- | --------------------------- |
| JVM unit tests + Robolectric | JUnit4, MockK, Turbine, Truth         | Every PR             | `mobile`, `tv`, `shared`    |
| Coverage floor (≥20%, ratchet) | Kotlinx Kover                       | Every PR             | aggregate (debug)           |
| Web unit/component          | Vitest + React Testing Library         | Every PR             | `web`                       |
| Cloud Functions             | Jest + firebase-functions-test + Emulator | Every PR          | `functions`                 |
| Firestore rules             | `@firebase/rules-unit-testing` + Emulator | Every PR          | `firestore.rules`           |
| Android lint                | AGP                                    | Every PR             | `mobile`, `tv`              |
| Compose UI (instrumented)   | androidx.compose.ui.test               | Release tags + local | `mobile`, `tv`              |

## Running locally

### Prerequisites

- JDK 17 (Temurin recommended)
- Node 22 + `npm i -g firebase-tools` (for the web app, Functions, and rules tests)
- An Android SDK install for AndroidTest runs (optional unless you want UI)

### One-shot

```powershell
./scripts/test-all.ps1
```

### Per-layer

```powershell
# Android JVM tests + coverage floor (the same command CI runs)
./gradlew testDebugUnitTest :koverXmlReportCi :koverVerifyCi
# HTML report: ./gradlew :koverHtmlReportCi → build/reports/kover/htmlCi/index.html

# Web app (Vitest)
cd web
npm install
npm test
npm run typecheck

# Cloud Functions (boots Firestore + Auth emulators, then runs Jest with coverage)
cd functions
npm install
npm test

# Firestore rules only
npm run test:rules

# Compose UI on a connected device or emulator (Pixel for mobile, ATV for tv)
./gradlew :mobile:connectedDebugAndroidTest
./gradlew :tv:connectedDebugAndroidTest
```

## What's covered

### Cloud Functions (`functions/src/__tests__`)
- `redeemCode` — happy path, locked, wrong code → counter, window reset,
  parent-mode lockout, time-mode lockout (with `lockedUntil`), expired code
  deletion, transaction atomicity, cross-family safety, auth/pairing checks.
- `createFamilyInvite` — admin allowed, non-admin denied, family-not-found,
  TTL window, auth required.
- `joinFamilyWithInvite` — used/expired/invalid codes, role+user-doc updates,
  invite marked used, concurrent-join atomicity.
- `createTvPairing` / `claimTvPairing` — TTL, owner-only claim, one-to-one
  invariant (family↔TV both directions), expired pairing cleanup.
- `onNewTimeRequest` — multicast fanout, legacy `fcmTokens` fallback, no-token
  no-op, out-of-range minute rejection (with request marked `denied`).

### Firestore rules (`functions/test/rules/firestore.rules.test.ts`)
- `/users/{uid}` owner-only access.
- `/families/{id}` create/read/update/delete role matrix; ownerUid immutability;
  devices array writable only by owner; owner-cannot-be-demoted.
- `/families/{id}/usage`, `/limits`, `/codes`, `/requests`, `/settings` access
  matrix including the TV's narrow "clear lockout only" exception.
- `/invites` / `/pairings` fully server-managed (client read/write denied).
- `/devices/{id}` one-to-one binding, no client create, no family-pointer change,
  owner-only delete, no listing.

### Android (`shared` / `tv` / `mobile` src/test)
- `LockoutSettings` constants (canary that protects the parity with
  `functions/src/index.ts`).
- `BonusStore` — Room-backed extension, stacking, clear.
- `CodeRedeemer` — server success / wrong / locked / no-family branches;
  `clearExpiredLockout` mode + state guards.
- `RequestController` — submit, pending → approved bonus-before-status ordering,
  denied flow.
- `DailyResetWorker.runIfOverdue` — fresh stamp, idempotent re-run, overdue
  catch-up, corrupt-stamp tolerance.
- `CodesViewModel` — generating, success, error, no-family-id, dismiss.
- `RequestsViewModel` — approve/deny/override; no-family no-op.
- `TimeRequest` grant-window math.

### Compose UI (instrumented; release-tag CI)
Existing tests in `mobile/src/androidTest`:
`CodesScreenTest`, `LimitsScreenTest`, `ComponentsTest`, `ResponsiveLayoutTest`,
`SproutThemeTest`. Extend the same pattern for new screens.

### Web (`web/src`)
Ports of the mobile test suite above, same cases/assertions translated to
Vitest + React Testing Library:
- `hooks/useCodes.test.ts` — generating, success, error, no-family-id
  (asserts `firestoreRepository.createCode` is never called), dismiss.
- `hooks/useRequests.test.ts` — approve default/override minutes, deny,
  no-family-id no-op.
- `models/TimeRequest.test.ts` — grant-window math (pending/approved/denied/
  expired, `approvedMinutes` overriding `requestedMinutes`).
- `models/LockoutSettings.test.ts` + `models/constants.test.ts` — defaults and
  the cross-repo canary constants (`DEFAULT_LOCKOUT_DURATION_MINUTES=15`,
  `MAX_LOCKOUT_ATTEMPTS=5`, `LOCKOUT_ATTEMPT_WINDOW_SECONDS=60`,
  `MAX_REQUESTED_MINUTES=240`) that must stay numerically in sync with both
  `functions/src/index.ts` and the Kotlin `LockoutSettingsTest.kt` — a future
  backend constant change must now break two canaries, not one.
- `models/TimeFrameSchedule.test.ts` — `isAllowedAt`/`nextAllowedMinute`
  parity, plus the JS `Date.getDay()` → Kotlin `DayOfWeek` name mapping (the
  riskiest part of the web port, no Kotlin precedent).
- `models/Family.test.ts`, `models/UsageSnapshot.test.ts` — pure-logic parity.
- `theme/colors.test.ts`, `theme/breakpoints.test.ts` — token-drift guard and
  responsive-padding tiers (16/32/64px), same intent as `SproutThemeTest`/
  `ResponsiveLayoutTest`.
- `components/*.test.tsx`, `screens/**/*.test.tsx` — render assertions for
  shared components and screens (`CodesScreen`, `LimitsScreen`), same intent
  as `ComponentsTest`/`CodesScreenTest`/`LimitsScreenTest`.

## Coverage threshold

CI runs `./gradlew :koverVerifyCi` on every PR. It fails when the **merged
line coverage of `tv`, `shared` and `mobile` (debug variant)** drops below the
floor in the root `build.gradle.kts`.

- **The floor is a ratchet, not a target.** Coverage was 22.8% lines / 24.8%
  branches on 2026-11-28, so the floor is 20%. When you raise coverage, raise
  `minBound` too, keeping a couple of points of headroom. Removing `mobile/`
  (about 2% covered) will lift the number noticeably.
- **Why the `ci` variant:** each module declares a Kover variant `ci` that
  wraps its `debug` build type, and the root merges them. The default
  `koverXmlReport` / `koverVerify` cover *every* variant, so they compile
  `release`. That needs a real OAuth client id from `google-services.json`,
  which fails against CI's stub. This is why the gate used to be off in CI.
- Cloud Functions' Jest config enforces 80% lines / 70% branches / 80%
  functions in CI (`functions/jest.config.js`).

To inspect what's not covered:

```powershell
./gradlew testDebugUnitTest :koverHtmlReportCi
start build/reports/kover/htmlCi/index.html
```

CI also uploads the merged XML report as the `android-coverage` artifact.

## Troubleshooting

- **Emulator already running** — kill leftover `firebase emulators:exec` with
  `taskkill /im node.exe /f` (PowerShell) and re-run.
- **Native sqlcipher in unit tests** — the Robolectric tests build Room
  in-memory without SQLCipher; production code path is exercised by
  `androidTest` only.
- **`google-services.json` missing** — CI provides a stub
  (`.github/workflows/google-services.stub.json`). Locally, drop the real file
  into `mobile/` and `tv/`.
- **`koverVerifyCi` fails unexpectedly** — make sure you ran
  `testDebugUnitTest` first; verify only reads the IC dumps from prior runs.
  If it reports a real drop below the floor, add tests rather than lowering
  `minBound`.

## Adding a new test

1. Pick the layer (JVM unit, Compose UI, Web Vitest, Functions Jest, rules).
2. Mirror an existing file as a starting point (same directory conventions).
3. Run that single layer locally before pushing.
4. If you add a new public branch to Cloud Functions / rules / a ViewModel /
   web hook, add a test in the same PR — the coverage gate will refuse
   otherwise for the Android/Functions layers (the web layer doesn't yet
   enforce a coverage gate, but should still get a test per new branch).
