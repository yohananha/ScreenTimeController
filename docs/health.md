# Code health

> Size, hotspot and file metrics measured at `370dc28` (v0.1.29, 2026-10-29); 105 commits since
> 2026-06-17. Statuses (fixed items, risks, backlog) updated through **2026-11-29** (v0.1.31).
> Refresh with the commands at the bottom.

## Summary

The core of the product (trusted clock, usage accounting, rules, server-side code redemption) is **in good
shape**. It's pure where it matters, heavily commented with the *why*, and covered by tests. The debt is
mostly **structural**: two parent clients kept in sync by hand, three copies of the theme, an untested
enforcement decision, and docs and CI that have drifted from the code.

## Module map

| Module | Src files | Src LOC | Test files | Test LOC | Notes |
|---|---:|---:|---:|---:|---|
| `tv/` | 34 | 4,416 | 10 | 1,369 | Pure usage/clock logic well tested; service and overlay not |
| `shared/` | 37 | 2,416 | 8 | 471 | `FirestoreRepository.kt` (1,027 LOC) has almost no direct tests |
| `web/` | 92 | 7,516 | 33 | 1,455 | Most components and models tested; screens partially |
| `mobile/` | 62 | 6,842 | 9 | 771 | Legacy; scheduled for removal |
| `functions/` | 5 | 900 | 9 | 1,964 | Best-tested module (test LOC > src LOC) + rules tests |

**Largest files**: `FirestoreRepository.kt` (1,027), `BlockOverlayContent.kt` (837),
`firestoreRepository.ts` (795), `functions/src/index.ts` (642), `SettingsScreen.tsx` (633).

**Hotspots** (changes in the last 90 commits): `EnforcementAccessibilityService.kt` (9),
`FirestoreRepository.kt` (9), `firestoreRepository.ts` (7), `AppShell.tsx` (6), `BlockOverlayContent.kt` (6).
Its decision logic now lives in the pure, tested `EnforcementPolicy` (2026-11-28).

## Duplication / parity debt

| Item | Cost | Ends when |
|---|---|---|
| `firestoreRepository.ts` ↔ `FirestoreRepository.kt` hand port | Every field or transaction change made twice (e.g. `addBonus` overage math) | `mobile/` is removed; then the Kotlin file only needs its TV half |
| Models: `web/src/models/*` ↔ `shared/model/*` | Constants such as `UNLIMITED`, lockout limits and defaults repeated | Same, or generate from a schema |
| Constants repeated across rules, functions and clients (240 min, 5/60 s, package regex) | Silent drift | A shared constants check in CI |
| Theme: web `colors.ts` + mobile and TV `PeachPlumTokens.kt` | Three edits per token change | Generate from `design/i6c-peach-plum/tokens.json` |
| Web Sprout-era screens (`/limits`, `/settings`) next to the redesign | Two UI generations; `SettingsScreen.tsx` is the 5th-largest file. History moved into the redesign chrome on 2026-11-28 | The redesign absorbs their dialogs |

**Mobile phase-out.** The gate is written down in [mobile-parity.md](mobile-parity.md). As of
2026-11-28, web is at parity for everything mobile users can reach. What's left is an end-to-end pass on
the real project and a farewell mobile build. Three features (promote/demote, 7-day history, "every day"
allow) had no screen in either app; web gained them on 2026-11-28, so web is now ahead of mobile.

## Test gaps

| Gap | Why it matters |
|---|---|
| ~~`EnforcementAccessibilityService.evaluate()`: no unit test~~ | **Fixed 2026-11-28.** Extracted into [`EnforcementPolicy`](../tv/src/main/java/com/screentime/tv/service/EnforcementPolicy.kt), with every precedence rule covered in `EnforcementPolicyTest`. The service glue (send home, overlay) is still untested |
| `BlockOverlayController` | WindowManager and lifecycle glue; at least the language-rebuild path deserves an instrumented test |
| `FirestoreRepository.kt` | Only `SnapshotFields` is tested; `addBonus` math is covered indirectly by `LimitsBonusTest` |
| ~~Kover gate is off in CI~~ | **Fixed 2026-11-28.** CI runs `:koverVerifyCi` (merged debug-only variant, so the stub `google-services.json` is enough). The old rule was actually `minBound(0)`, so there was never an 80% gate anywhere. Real merged line coverage is **22.8%**, and the floor is a 20% ratchet. Biggest uncovered areas: `shared/firestore` (1.7%), `mobile/ui/*` (mostly 0%), `tv/service` glue, `shared/update`, `tv/locale` |
| Instrumented UI tests only on `v*` tags | Releases are published by the manual `publish-release.yml`, which doesn't call `release.yml`. Check whether tags are ever pushed separately, or those tests may never run |

## Known risks

| Risk | Severity | Notes |
|---|---|---|
| ~~Parent-side dates use the parent device's zone; the TV uses the family zone~~ | **Fixed 2026-11-28** | Web `useFamilyToday` and mobile `FamilyZoneClock` now compute "today" in `settings/timezone` for usage, instant lock, allow-all-day, bonus and History, and roll over at the family's midnight. Only display labels still use the device date ([flow 8](flows/08-trusted-clock.md#zone)) |
| Enforcement only while the accessibility service runs | Inherent | Android may kill or disable it; restricted settings block sideloaded builds. Mitigated by the 5-min `lastSeen` heartbeat, which the web shows as "Not responding" ([`DeviceHeartbeat`](../web/src/components/DeviceHeartbeat.tsx)). There's no push when a TV goes stale |
| Offline TV with its clock set forward | Low | Can't be detected until the next heartbeat (documented in `TvTrustedClock`) |
| `DailyResetWorker.schedule` uses the device zone and clock | Low | Only the job's timing; `runIfOverdue` and bonus expiry are trusted |
| ~~`bonusLog` has no TTL~~ | **Fixed 2026-11-29** | Grants carry `expireAt` (90 days) and a TTL policy deletes them. Existing docs were backfilled on 2026-11-29. Two TVs still run a pre-v0.1.22 build that doesn't stamp usage, so the `stamp*Expiry` triggers ([`retention.ts`](../functions/src/retention.ts)) now stamp any usage, request or grant written without it |
| Debug-signed release APKs | Medium | Fine for beta. Release signing and Play distribution would also remove the restricted-settings problem |
| `UpdateChecker` hard-codes the repo slug and ignores the pre-release suffix | Low | Forks self-update from upstream |

## Doc drift

All fixed on 2026-11-28:

- ~~README: invite codes described as "6-digit"~~ → 8 characters, 48 h, single use.
- ~~README role table: members "view limits"~~ → members can edit limits, codes, bonus and lockout settings.
  Admins (not only the owner) can promote.
- ~~README: `redeemCode` lockout without escalation~~ → escalation and parent mode documented.
- ~~README: Cloud Functions table missing `deleteFamily` / `deleteAccount`~~ → added.
- ~~README daily-flow table named Sprout-era tabs (Limits, Requests, Codes)~~ → Rules, Today, Unlock, plus
  the bonus row.
- ~~TESTING.md claimed the Kover gate runs on every PR~~ → the gate was re-enabled the same day
  (backlog #4), so TESTING.md now accurately says CI runs `:koverVerifyCi` on every PR (20% floor).
- ~~`LimitsProvider.kt` "Phase 2 / Phase 4" comment~~ → describes the actual bindings.
- Root `plan.md` (the completed Sprout v4 font plan) moved to `docs/archive/`.

## Cleanup candidates

- ~~`HardcodedLimitsProvider`~~ deleted 2026-11-29.
- `AppLimitEntity` / `LimitsDao` / `LimitsRepository` are used only by `mobile/`; delete them with it.
- ~~Web `--sprout-color-*` CSS variables~~ removed 2026-11-29 (the body uses `--pp-*`). The Sprout-era
  fonts remain: `Nunito Sans` body and `typography.ts` (Fredoka / Nunito Sans) for `/limits` and
  `/settings`. Switching those to Rubik is a visual change, so it waits for the redesign to absorb them.
- `web/package.json` `version` (0.1.3) doesn't track the app version.
- ~~`.claude/` isn't in `.gitignore`~~ ignored 2026-11-29.

## Suggested backlog (impact ÷ effort)

| # | Item | Impact | Effort |
|---|---|---|---|
| ~~1~~ | ~~Extract and unit-test the enforcement decision~~ (done 2026-11-28) | High | S |
| ~~2~~ | ~~Client "today" in the family zone (web + mobile)~~ (done 2026-11-28) | High | S |
| ~~3~~ | ~~Fix README doc drift~~ (done 2026-11-28) | Med | XS |
| ~~4~~ | ~~Re-enable the Kover gate in CI~~ (done 2026-11-28; 20% ratchet) | Med | S |
| 5 | Remove `mobile/` (kills most parity debt). Parity confirmed 2026-11-28; remaining steps in [mobile-parity.md](mobile-parity.md#then-before-deleting-mobile) | High | M |
| 6 | Generate theme tokens from `tokens.json` | Med | M |
| ~~7~~ | ~~TTL on `bonusLog`~~ (done 2026-11-29) | Low | XS |
| ~~8~~ | ~~Delete dead code (`HardcodedLimitsProvider`, Sprout CSS names)~~ (done 2026-11-29) | Low | XS |

## Refreshing this page

```bash
# size per module (src vs test)
for m in tv shared mobile web functions; do
  src=$(git ls-files "$m" | grep -E '\.(kt|ts|tsx)$' | grep -vE '/(test|androidTest|__tests__)/|\.test\.tsx?$|^functions/test/')
  tst=$(git ls-files "$m" | grep -E '\.(kt|ts|tsx)$' | grep -E  '/(test|androidTest|__tests__)/|\.test\.tsx?$|^functions/test/')
  echo "$m $(echo "$src" | wc -l) $(cat $src | wc -l) $(echo "$tst" | grep -c .) $(cat $tst | wc -l)"
done
# largest files
git ls-files | grep -E '\.(kt|ts|tsx|rules)$' | grep -vE '\.test\.|/test/|__tests__' | xargs wc -l | sort -rn | head -12
# hotspots
git log -n 90 --name-only --pretty=format: | grep -E '\.(kt|ts|tsx|rules)$' | sort | uniq -c | sort -rn | head -12
# coverage (same as CI; HTML in build/reports/kover/htmlCi)
./gradlew testDebugUnitTest :koverLogCi :koverHtmlReportCi
```
