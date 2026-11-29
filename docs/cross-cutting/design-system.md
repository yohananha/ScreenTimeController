# Design system: Peach & Plum (I6c)

Source of truth: [`design/i6c-peach-plum/`](../../design/i6c-peach-plum/README.md). It contains
`tokens.json` (colours, type, spacing, radii, shadows, motion, RTL rules) and 35 static HTML reference
screens (phone, TV 1920×1080, desktop; each in English and Hebrew). It **supersedes** the earlier Sprout
system (cream/coral, Fredoka + Nunito Sans, 4-tab nav).

## Where tokens land

| App | Tokens | Typography |
|---|---|---|
| Web | [`web/src/theme/colors.ts`](../../web/src/theme/colors.ts), [`index.css`](../../web/src/theme/index.css), [`breakpoints.ts`](../../web/src/theme/breakpoints.ts) | Rubik, set per component |
| Mobile | [`PeachPlumTokens.kt`](../../mobile/src/main/java/com/screentime/mobile/ui/theme/PeachPlumTokens.kt) | [`PeachPlumTypography.kt`](../../mobile/src/main/java/com/screentime/mobile/ui/theme/PeachPlumTypography.kt): `RubikFont` |
| TV | [`PeachPlumTokens.kt`](../../tv/src/main/java/com/screentime/tv/ui/theme/PeachPlumTokens.kt) | [`PeachPlumTypography.kt`](../../tv/src/main/java/com/screentime/tv/ui/theme/PeachPlumTypography.kt): `RubikFont` only |

The TV uses **1920-px reference pixels as-is**: `ScreenTimeTvTheme` remaps density so 1 dp = 1 design
pixel on the real panel ([`ReferenceDensityTest`](../../tv/src/test/java/com/screentime/tv/ui/theme/ReferenceDensityTest.kt)).

## Conventions

- Rubik is the only family on mobile and TV, exported as `RubikFont`. Inline references must use it, not
  the retired `FredokaFont` / `NunitoFont`.
- Web routes `/today`, `/rules`, `/family` and `/history` (linked from Today) use `RedesignLayout`
  (NavPill/SideRail). History's cards are still the Sprout-era layout on Peach-Plum surfaces.
  `/limits` and `/settings` are Sprout-era screens. They're still routable and reused for edit dialogs,
  but aren't linked from the nav (`AppShell.tsx`).
- On/off settings use [`Switch`](../../web/src/components/Switch.tsx) (`role="switch"`, RTL-aware).

## Known leftovers

- `web/src/theme/index.css` still sets `body { font-family: 'Nunito Sans' }`, and `theme/typography.ts`
  (Fredoka / Nunito Sans) styles the Sprout-era screens. Colors are all `--pp-*`; the `--sprout-*`
  variables were removed on 2026-11-29.
- Theme files are copied three times (web, mobile, tv) with no generator from `tokens.json`. See
  [health.md](../health.md#duplication--parity-debt).
