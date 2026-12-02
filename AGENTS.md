# AGENTS.md

Guidance for AI coding agents working in this repo. Humans: start with [README.md](README.md).
This file holds the commands and the non-obvious rules. Details live in [docs/](docs/README.md) and
[TESTING.md](TESTING.md), so follow the links rather than guessing.

## What this is

A parental screen-time system. An Android TV app tracks per-app usage and blocks apps at their daily
limit. Parents manage limits, requests and unlock codes from a web app. Everything syncs through Firebase
(Firestore, Auth, FCM, Cloud Functions, Hosting). New here? Read [docs/architecture.md](docs/architecture.md).

## Repo map

| Path | What |
|---|---|
| `shared/` | Android library: Firestore repository, Room, models. No UI |
| `tv/` | Android TV app (Compose for TV): tracking + enforcement |
| `web/` | Parent web app (React 18 + Vite + TypeScript). Standalone npm project, **not** a Gradle module |
| `mobile/` | Legacy Android parent app. Web is at parity ([docs/mobile-parity.md](docs/mobile-parity.md)); avoid new features here |
| `functions/` | Cloud Functions (TypeScript, Node 22) + Firestore rules tests |
| `firestore.rules`, `firestore.indexes.json`, `firebase.json` | Firebase config |
| `docs/` | Flow-by-flow developer docs, data model, security model, ops |
| `design/` | Design references (Peach-Plum) |
| `scripts/` | Test runner and hardcoded-string guards |

## Commands

Run what CI runs ([.github/workflows/ci.yml](.github/workflows/ci.yml)) for the areas you touched.

```bash
# Android: JVM tests + coverage floor, then lint
./gradlew testDebugUnitTest :koverXmlReportCi :koverVerifyCi
./gradlew lintDebug
bash scripts/check-hardcoded-strings.sh

# Web (from web/)
npm run typecheck && npm run lint && npm test && npm run build
bash scripts/check-hardcoded-strings-web.sh   # from repo root

# Cloud Functions + rules (from functions/; boots Firebase emulators, needs Node 22 + firebase-tools)
npm run build && npm test
npm run test:rules

# Everything except web, locally
./scripts/test-all.ps1
```

- Android builds need `mobile/google-services.json` and `tv/google-services.json`. They're gitignored.
  Without the real ones, copy `.github/workflows/google-services.stub.json` (enough for debug tests and lint).
- The web app needs `web/.env.local` (copy `web/.env.example`). Dev server: `npm run dev` in `web/` (port 5173).
- Instrumented Compose UI tests (`:mobile:connectedDebugAndroidTest`, `:tv:connectedDebugAndroidTest`) need
  an emulator and run in CI only on release tags.

## Invariants and gotchas

- **Two clients, one data layer.** `web/src/firebase/firestoreRepository.ts` is a port of
  `shared/src/main/java/com/screentime/shared/firestore/FirestoreRepository.kt`. Change both together and
  keep collection/field names identical. Data model: [docs/data-model.md](docs/data-model.md).
- **Duplicated constants.** Lockout and request limits live in `functions/src/index.ts`,
  `shared/.../model/LockoutSettings.kt` and `web/src/models/constants.ts`. Canary tests on each side
  (`LockoutSettingsTest.kt`, `web/src/models/constants.test.ts`) fail if they drift. Change all three.
- **Privileged writes are Cloud Functions.** Invite redemption, TV pairing and code redemption are callables,
  so the rules can stay locked. Don't loosen `firestore.rules` to let a client do it. Every rules change needs
  a case in `functions/test/rules/firestore.rules.test.ts`. See [docs/cross-cutting/security-model.md](docs/cross-cutting/security-model.md).
- **The TV never trusts its own clock.** See [docs/flows/08-trusted-clock.md](docs/flows/08-trusted-clock.md).
- **Two different bonus mechanisms** (unlock-for-N-minutes vs. raise today's limits). Read
  [docs/flows/07-bonus-time.md](docs/flows/07-bonus-time.md) before touching either.
- **Hebrew on Android goes in `values-iw/`, never `values-he/`.** `values-he/` compiles and passes lint but is
  silently ignored at runtime. Locale tags passed to APIs stay `he`. In tests, assert localized strings against
  hardcoded literals, not values looked up through the code path under test.
- **No hardcoded UI strings.** Use string resources (Android) or i18next keys (`web/src/i18n/locales`). The
  `check-hardcoded-strings*.sh` guards fail CI if the count rises. See [docs/cross-cutting/i18n-rtl.md](docs/cross-cutting/i18n-rtl.md).
- **Fonts:** mobile and TV use only `RubikFont` from each module's `PeachPlumTypography.kt`. `FredokaFont`,
  `NunitoFont` and `VarelaFont` are retired. See [docs/cross-cutting/design-system.md](docs/cross-cutting/design-system.md).
- **Never commit secrets:** `google-services.json`, `.firebaserc`, service-account keys, `web/.env.local`.

## Releasing

Full checklist: [docs/operations/release.md](docs/operations/release.md). In short:

1. Bump `versionCode` / `versionName` in **both** `tv/build.gradle.kts` and `mobile/build.gradle.kts` (they must match).
2. Merge to `main` with green CI, then run the *Publish beta release* workflow with tag `v0.1.N-beta`.
3. **Always** deploy the web app after the APKs are published: `cd web && npm ci && npm run build && cd .. && firebase deploy --only hosting`.
4. If they changed: `firebase deploy --only firestore:rules,firestore:indexes,functions`.

A release without step 3 is incomplete.

## Conventions

- Commit and PR subjects: short, lowercase area prefix: `web:`, `tv:`, `mobile:`, `functions:`, `docs:`,
  `ci:`, `build:`, `test:`, `chore:`.
- When a change alters a flow's behaviour (new precedence rule, field or constant), update that flow's doc in
  `docs/flows/` in the same PR. Link to files in docs, not line numbers.
