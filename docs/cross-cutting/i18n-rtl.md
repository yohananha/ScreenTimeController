# i18n and RTL (English / Hebrew)

## Where strings live

| App | Files | Language source |
|---|---|---|
| Web | [`web/src/i18n/locales/en.json`](../../web/src/i18n/locales/en.json), [`he.json`](../../web/src/i18n/locales/he.json) | A stored per-user override, else the browser language ([`i18n.ts`](../../web/src/i18n/i18n.ts)); `users/{uid}.language` |
| Mobile | `mobile/src/main/res/values/` and **`values-iw/`** | Device or app locale |
| TV | `tv/src/main/res/values/` and **`values-iw/`** | **Family setting** `settings/language`, via [`TvLocaleController`](../../tv/src/main/java/com/screentime/tv/locale/TvLocaleController.kt) |
| Shared | `shared/src/main/res/values{,-iw}/` | — |
| Push | [`functions/src/strings.ts`](../../functions/src/strings.ts) | `settings/language` |
| Callable errors | [`web/src/i18n/functionsErrors.ts`](../../web/src/i18n/functionsErrors.ts), [`FunctionsErrors.kt`](../../shared/src/main/java/com/screentime/shared/firestore/FunctionsErrors.kt) | maps the server's `details.reason` to a string |

## Rules

- **Android Hebrew is `values-iw/`, not `values-he/`.** `values-he` silently doesn't match on many devices.
  This shipped broken in v0.1.0 and v0.1.1-beta.
- **Wrap embedded values in bidi isolates inside the formatter**
  ([`BidiText.kt`](../../shared/src/main/java/com/screentime/shared/format/BidiText.kt) `bidiWrap()`), never
  at the call site. Durations, clock times, codes and app labels all go through
  `DurationFormat` / `ClockFormat`.
- On the TV, the block overlay is a `ComposeView` attached straight to `WindowManager` with no parent to
  inherit direction from. `BlockOverlayController` provides `LocalLayoutDirection` explicitly and rebuilds
  the view on a language change, because the `Context` (and so `stringResource`) is fixed at construction.
- Directional icons flip with [`RtlIcon`](../../mobile/src/main/java/com/screentime/mobile/ui/components/RtlIcon.kt)
  on mobile.

## Guards

- [`scripts/check-hardcoded-strings.sh`](../../scripts/check-hardcoded-strings.sh) (Compose) and
  [`check-hardcoded-strings-web.sh`](../../scripts/check-hardcoded-strings-web.sh) are line-count
  regression checks for `Text("Literal")`-style copy. If the count goes up, move the string into
  resources.
- Android lint `MissingTranslation` / `ExtraTranslation` catches resource-level drift.

Design references for every screen exist in both languages: `design/i6c-peach-plum/screens/*-HE.html`.
