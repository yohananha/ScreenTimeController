# Local development

First-time Firebase project setup is in the root [README](../../README.md#setting-up-from-source). Test
details are in [TESTING.md](../../TESTING.md). This page is the short version.

## Run things

| What | Command |
|---|---|
| Web dev server | `cd web && npm run dev` (needs `web/.env.local` from `.env.example`) |
| TV / mobile | Android Studio → `:tv` / `:mobile` run config (needs `*/google-services.json`) |
| Everything tested | `./scripts/test-all.ps1` |
| JVM tests only | `./gradlew testDebugUnitTest` |
| Coverage (same gate as CI) | `./gradlew testDebugUnitTest :koverVerifyCi` (HTML: `:koverHtmlReportCi`) |
| Functions tests | `cd functions && npm test` |
| Rules tests | `cd functions && npm run test:rules` (Firestore emulator) |
| Web tests | `cd web && npm test` / `npm run typecheck` / `npm run lint` |
| Docs check (same as CI) | `bash scripts/check-docs-updated.sh origin/main` |

## Stubs

- CI copies [`.github/workflows/google-services.stub.json`](../../.github/workflows/google-services.stub.json)
  into `mobile/` and `tv/` so builds work without real credentials. Do the same locally if you only want
  to run unit tests.
- `mobile/src/debug/res/values/google_services_stub.xml` provides placeholder resources for debug builds.

## TV on an emulator

- AVD: *TV → 1080p Android TV*, API 34. Use **Software** GPU if the display driver crashes.
- Grant the three permissions. For a sideloaded build on Android 13+, enable the accessibility service
  with:
  ```bash
  adb shell appops set com.screentime.tv ACCESS_RESTRICTED_SETTINGS allow
  ```
- Useful log tags: `EnforcementSvc`, `UsageRecorder`, `UsageWorker`, `TvHeartbeat`, `RequestController`,
  `CodeRedeemer`.
  ```bash
  adb logcat -s EnforcementSvc UsageRecorder TvHeartbeat
  ```

## Never commit

`google-services.json`, `web/.env.local`, `.firebaserc`, service-account keys.
