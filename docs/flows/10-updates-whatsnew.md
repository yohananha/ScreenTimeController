# Flow 10: Updates, what's new, announcements

Three separate mechanisms with different scopes.

## 1. Android self-update (TV + mobile)

[`UpdateChecker`](../../shared/src/main/java/com/screentime/shared/update/UpdateChecker.kt) calls
`GET api.github.com/repos/<repo>/releases/latest`, strips the `v` and `-beta` from `tag_name`, and does a
numeric semver compare against `versionName`. It then looks for the app's asset (`tv-debug.apk` or
`mobile-debug.apk`). [`UpdateInstaller`](../../shared/src/main/java/com/screentime/shared/update/UpdateInstaller.kt)
downloads the APK and hands it to the package installer.

- TV: [`tv/.../update/UpdateViewModel.kt`](../../tv/src/main/java/com/screentime/tv/update/UpdateViewModel.kt)
- Mobile: [`UpdateViewModel`](../../mobile/src/main/java/com/screentime/mobile/ui/settings/UpdateViewModel.kt),
  [`UpdatePromptDialog`](../../mobile/src/main/java/com/screentime/mobile/ui/settings/UpdatePromptDialog.kt)

This depends on the release workflow's asset names and tag format ([release.md](../operations/release.md)).
The repo slug is hard-coded as a default parameter.

## 2. Web "new version available"

[`useVersionCheck`](../../web/src/hooks/useVersionCheck.ts) compares the compiled-in `__BUILD_ID__` with
`/version.json` (fetched with `no-store`) on load and whenever the tab becomes visible.
[`UpdateAvailableModal`](../../web/src/components/UpdateAvailableModal.tsx) offers a reload. This only
works if hosting is actually redeployed, which is why every release must include
`firebase deploy --only hosting`.

## 3. What's new (mobile) and announcements (web)

- Mobile: [`WhatsNewRegistry`](../../mobile/src/main/java/com/screentime/mobile/whatsnew/WhatsNewRegistry.kt)
  holds per-version release notes, and a dialog shows them once per version.
- Web: `config/announcement` is a single doc **edited by hand in the Firebase console**
  (`{id, active, title, body, ctaEmail?, emailSubject?}`). [`useAnnouncement`](../../web/src/hooks/useAnnouncement.ts)
  shows it until this browser dismisses that `id` (stored in `localStorage`). Change `id` to show it again.

## 4. "Update your TV" hint (web)

The TV only updates when someone opens it and installs the update (section 1), so parents need telling.
`vite.config.ts` reads `versionName` from `tv/build.gradle.kts` at build time into `__TV_VERSION__` (and
`/version.json` as `tvVersion`, for checking a deploy). [`useTvUpdateHint`](../../web/src/hooks/useTvUpdateHint.ts)
compares it with the version this browser last acknowledged (`localStorage`), and
[`TvUpdateModal`](../../web/src/components/TvUpdateModal.tsx) shows the steps once, only to families with
a paired TV, linking to the README's [Updating the TV app](../../README.md#updating-the-tv-app). A
browser's first visit records the version silently. Nothing to do per release: bumping `versionName` and
deploying hosting is enough.

The TVs don't report their own version, so the hint goes to every family with a TV, including ones
already up to date.

## Gotchas

- `UpdateChecker` treats `0.1.29-beta` and `0.1.29` as the same version. Pre-release suffixes aren't
  ordered.
- `web/package.json`'s `version` (0.1.3) is not used for anything user-visible and has drifted from the
  Android `versionName`.
