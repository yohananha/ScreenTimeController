# i18n and RTL (English / Hebrew / Russian)

Supported languages: **English** (`en`, default and fallback), **Hebrew** (`he`, RTL) and **Russian** (`ru`,
added in [#21](https://github.com/yohananha/ScreenTimeController/pull/21) by an outside contributor).

## Where strings live

| App | Files | Language source |
|---|---|---|
| Web | [`web/src/i18n/locales/en.json`](../../web/src/i18n/locales/en.json), [`he.json`](../../web/src/i18n/locales/he.json), [`ru.json`](../../web/src/i18n/locales/ru.json) | A stored per-user override, else the browser language ([`i18n.ts`](../../web/src/i18n/i18n.ts)); `users/{uid}.language` |
| Mobile | `mobile/src/main/res/values/`, **`values-iw/`**, `values-ru/`; [`locales_config.xml`](../../mobile/src/main/res/xml/locales_config.xml) | Device or app locale |
| TV | `tv/src/main/res/values/`, **`values-iw/`**, `values-ru/` | **Family setting** `settings/language`, via [`TvLocaleController`](../../tv/src/main/java/com/screentime/tv/locale/TvLocaleController.kt) |
| Shared | `shared/src/main/res/values{,-iw,-ru}/` | — |
| Push | [`functions/src/strings.ts`](../../functions/src/strings.ts) | `settings/language`; `resolveLang` knows `he` and `ru`, anything else is English |
| Callable errors | [`web/src/i18n/functionsErrors.ts`](../../web/src/i18n/functionsErrors.ts), [`FunctionsErrors.kt`](../../shared/src/main/java/com/screentime/shared/firestore/FunctionsErrors.kt) | maps the server's `details.reason` to a string |

On web, one picker (Family → Language) sets both the parent's own `users/{uid}.language` and the family's
`settings/language`, which the TV and push follow ([`useLanguage`](../../web/src/hooks/useLanguage.ts)).
Mobile's language section says the same ("Also sets the language on your paired TVs").

## Rules

- **Android Hebrew is `values-iw/`, not `values-he/`.** `values-he` silently doesn't match on many devices.
  This shipped broken in v0.1.0 and v0.1.1-beta. (Russian has no such alias: `values-ru/` is correct.)
- **Wrap embedded values in bidi isolates inside the formatter**
  ([`BidiText.kt`](../../shared/src/main/java/com/screentime/shared/format/BidiText.kt) `bidiWrap()`), never
  at the call site. Durations, clock times, codes and app labels all go through
  `DurationFormat` / `ClockFormat`.
- On the TV, the block overlay is a `ComposeView` attached straight to `WindowManager` with no parent to
  inherit direction from. `BlockOverlayController` provides `LocalLayoutDirection` explicitly and rebuilds
  the view on a language change, because the `Context` (and so `stringResource`) is fixed at construction.
- Directional icons flip with [`RtlIcon`](../../mobile/src/main/java/com/screentime/mobile/ui/components/RtlIcon.kt)
  on mobile.
- **Plurals.** Use `<plurals>` / i18next plural keys, never `"%d minute(s)"`. Russian needs all four
  Android quantities (`one`, `few`, `many`, `other`); Hebrew and English use `one` / `other`.
- **Language names** in pickers are native-script and `translatable="false"` (`settings_language_*` in
  mobile `values/strings.xml`; `settings.language*` keys in every web locale).
- **Russian tone:** child-facing TV text uses informal *ты*, parent-facing text uses *вы*. Keep new strings
  consistent.

## Adding a language

Checklist taken from what #21 had to touch. `firestore.rules` needs no change: language codes are only
checked against `^[a-z]{2,3}$`.

1. **Android:** `values-<tag>/strings.xml` in `mobile/`, `shared/` and `tv/` (watch for legacy aliases like
   `iw`), a `<locale>` in mobile `locales_config.xml`, a `settings_language_<tag>` string and a row in
   mobile `LanguageSection.kt`. The TV needs no code change: `TvLocaleController` uses
   `Locale.forLanguageTag`.
2. **Web:** `locales/<tag>.json`, a `settings.language<Name>` key in **every** locale file, the tag in
   `LangTag`, `detectDeviceLang`, `getStoredLangOverride` and `resources` in `i18n.ts`, the tag checks in
   `subscribeLanguage` / `subscribeUserLanguage` (`firestoreRepository.ts`), and both pickers
   (`FamilyScreen.tsx`, `SettingsScreen.tsx`).
3. **Functions:** the `Lang` type, a `PUSH_TIME_REQUEST` entry and `resolveLang` in `strings.ts`. **Then
   redeploy functions**, or pushes stay in English for that language.
4. If it's RTL, check the bidi and layout-direction rules above.

## Guards

- [`scripts/check-hardcoded-strings.sh`](../../scripts/check-hardcoded-strings.sh) (Compose) and
  [`check-hardcoded-strings-web.sh`](../../scripts/check-hardcoded-strings-web.sh) are line-count
  regression checks for `Text("Literal")`-style copy. If the count goes up, move the string into
  resources.
- Android lint `MissingTranslation` / `ExtraTranslation` catches resource-level drift.
- There's no automated check that the web locale files have the same keys, and no test for `resolveLang("ru")`.

Design references exist in English and Hebrew only: `design/i6c-peach-plum/screens/*-HE.html`. There are no
Russian mock-ups, so check Cyrillic text length on the TV overlay and narrow phone screens by hand.
