# Mobile → web parity checklist

`mobile/` (the legacy Android parent app) is removed once `web/` does everything it does. This page is
the gate. It's built from the mobile view models (every action a parent can take) and checked against
what the web app **actually exposes in its nav** (Today, Rules, Family), not just what its repository
can do.

> Status as of **2026-11-28** (v0.1.31). **Not at parity: 3 gaps.** Don't remove `mobile/` yet.

Legend: ✅ reachable on web · ⚠️ implemented but not reachable from the nav · ❌ missing

## Features

| Area | Mobile action | Web | Where on web |
|---|---|---|---|
| Auth | Sign in with Google | ✅ | Sign-in screen |
| Auth | Sign out | ✅ | Family → Account |
| Family | Create family | ✅ | Onboarding |
| Family | Join with invite code | ✅ | Onboarding |
| Family | Generate invite | ✅ | Family |
| Family | Remove member | ✅ | Family |
| Family | **Promote / demote member (admin ↔ user)** | ⚠️ | Only on `/settings` (Sprout-era, not linked) |
| TV | Claim pairing code | ✅ | Family → Pair a TV |
| TV | Rename TV | ✅ | Family |
| TV | Unpair TV | ✅ | Family |
| TV | TV language (family `settings/language`) | ✅ | Family |
| Limits | Per-app limit set / remove | ✅ | Rules |
| Limits | Overall daily limit | ✅ | Rules |
| Limits | Allowed hours (time frame) | ✅ | Rules → Allowed hours |
| Limits | Same-day bonus time | ✅ | Today → Add bonus time |
| Modes | Lock now (instant lock) | ✅ | Today |
| Modes | Allow all day (today) | ✅ | Today |
| Modes | **Keep allowing every day (`allDay.indefinite`)** | ❌ | Web shows it as Allow mode and can switch it off, but can't turn it on |
| Modes | Back to default limits | ✅ | Today |
| Requests | Approve / deny (incl. custom minutes) | ✅ | Today → requests strip |
| Codes | Generate one-time unlock code | ✅ | Unlock sheet |
| Lockout | Lockout duration and mode | ✅ | Rules |
| Lockout | Unlock now | ✅ | Rules |
| Usage | Today's usage per app | ✅ | Today / Rules |
| Usage | **7-day history** | ⚠️ | Only on `/history`, linked only from the unlinked `/limits` |
| Account | Delete account / delete family | ✅ | Family → Account |
| Account | App language (per user) | ✅ | Family |
| Push | Enable notifications | ✅ | Family (web push; iOS needs the home-screen app) |
| App | Update prompt | ✅ | Web: reload prompt on new deploy. Mobile: APK self-update (not needed on web) |
| App | What's new | ✅ | Web: `config/announcement` (different mechanism, same purpose) |

## Gaps to close

1. **Promote / demote member.** Add the role toggle to the Family screen's member rows. Owner stays admin;
   the rules already enforce it.
2. **7-day history.** Link `/history` from Today or Rules, or rebuild it in the redesign.
3. **Keep allowing every day.** Add the toggle to Allow mode (`setAllowAllDay(familyId, today, true)`
   already exists).

Fixed on 2026-11-28 while auditing: web's "back to default limits" deleted only `allDay.date`, leaving
`indefinite` set. A TV that a mobile parent had set to "every day" stayed allowed forever, whatever web
showed. Web now clears both fields (as Kotlin does), and shows an indefinite allow as Allow mode.

## Then, before deleting `mobile/`

- [ ] All gaps above closed (✅)
- [ ] End-to-end pass on the real Firebase project with web only: onboarding, pair, limit → TV blocks,
      request → push → approve → TV unblocks, code → TV unblocks, lock / allow / every-day, history,
      roles, delete account
- [ ] Tell existing mobile users. Once releases stop shipping `mobile-debug.apk`, the mobile app's
      update check reports "No mobile-debug.apk in the latest release" (`UpdateChecker`). Ship one last
      mobile build whose What's New points to the web app first.
- [ ] Removal PR: delete `mobile/`, drop it from `settings.gradle.kts`, the Kover dependencies,
      `release.yml` (mobile UI tests), `publish-release.yml` (version check and APK),
      `scripts/check-hardcoded-strings.sh`, and the README. Delete mobile-only shared code
      (`LimitsRepository`, `AppLimitEntity`, `LimitsDao`, `FamilyZoneClock` if unused). Update the docs.
