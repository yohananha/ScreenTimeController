# Release

A release = **APKs on GitHub Releases** + **web app deployed to Firebase Hosting** (+ rules and
functions if they changed). Shipping one without the other leaves parents on a stale web app: its
"new version" prompt ([flow 10](../flows/10-updates-whatsnew.md)) only fires after hosting is redeployed.

## Checklist

1. **Bump the version** in both `tv/build.gradle.kts` and `mobile/build.gradle.kts`:
   `versionCode += 1`, `versionName = "0.1.N"`. Both modules must match; the publish workflow checks this.
2. Mobile: add a [`WhatsNewRegistry`](../../mobile/src/main/java/com/screentime/mobile/whatsnew/WhatsNewRegistry.kt)
   entry. Web: optionally update `config/announcement` in the console.
3. Update the beta download links to the new tag in **both** `README.md` and `README.ru.md`
   (the Russian README repeats the same `releases/download/v0.1.N-beta/...` links).
4. Merge to `main` with green CI.
5. **Publish APKs**: Actions → *Publish beta release* (`publish-release.yml`) with `tag = v0.1.N-beta`
   and Markdown notes. It checks the tag matches `versionName`, builds both debug APKs with the
   `GOOGLE_SERVICES_JSON` and `DEBUG_KEYSTORE_BASE64` secrets, and creates the release with
   `mobile-debug.apk` and `tv-debug.apk`. The in-app `UpdateChecker` depends on these asset names.
6. **Deploy web** (always):
   ```bash
   cd web && npm ci && npm run build && cd ..
   firebase deploy --only hosting
   ```
   Bumping the TV `versionName` makes the web show parents a one-time "update your TV" hint after
   this deploy ([flow 10](../flows/10-updates-whatsnew.md#4-update-your-tv-hint-web)), so deploy only after
   step 5 has published the APK. Otherwise the TV still reports "latest version".
7. If changed: `firebase deploy --only firestore:rules,firestore:indexes,functions`. A `predeploy` hook in
   `firebase.json` runs `npm run build` in `functions/` first; before 2026-11-29 it didn't, and a deploy
   uploaded whatever stale `functions/lib` was on disk.

## Workflows

| File | Trigger | Does |
|---|---|---|
| [`ci.yml`](../../.github/workflows/ci.yml) | PR, push to `main` | JVM tests, functions tests, rules tests, web typecheck/lint/test/build, Android lint, hardcoded-string guards |
| [`docs-check.yml`](../../.github/workflows/docs-check.yml) | PR to `main` (also re-runs when the description is edited) | Fails if mapped code changed without its docs, unless the description says `Docs: not needed` ([docs/README.md](../README.md#keeping-these-docs-honest)) |
| [`release.yml`](../../.github/workflows/release.yml) | `v*` tag push | CI + instrumented Compose UI tests on emulators (mobile API 34, TV API 34) |
| [`publish-release.yml`](../../.github/workflows/publish-release.yml) | manual | Builds and publishes the APK release (see above) |

The published APKs are **debug-signed** with a shared debug keystore (from a secret), so updates install
over each other. Release signing isn't set up yet.
