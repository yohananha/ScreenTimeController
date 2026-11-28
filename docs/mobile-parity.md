# Mobile → web parity checklist

`mobile/` (the legacy Android parent app) is removed once `web/` does everything it does. This page is
the gate. It compares what a parent can **reach** in each app's screens: mobile's nav (Today, Rules,
Family, Allowed hours) against web's nav (Today, Rules, Family). It doesn't compare what each repository
or view model can do, because both apps carry code that no screen uses.

> Status as of **2026-11-28** (v0.1.31). **At parity for everything mobile users can reach.** What's
> left before removal is the checklist at the bottom.

*Correction:* the first version of this page (#28) compared web with mobile's **view models** and listed
three gaps. Checking mobile's screens showed none of the three is reachable on mobile either, so they
aren't parity gaps. They're under [Not in either app](#not-in-either-app).

## Features

| Area | Mobile action | Web | Where on web |
|---|---|---|---|
| Auth | Sign in with Google | ✅ | Sign-in screen |
| Auth | Sign out | ✅ | Family → Account |
| Family | Create family | ✅ | Onboarding |
| Family | Join with invite code | ✅ | Onboarding |
| Family | Generate invite | ✅ | Family |
| Family | Remove member | ✅ | Family |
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
| Modes | Allow mode set to "every day" by an older mobile build | ✅ | Shown as Allow mode; switching back to default limits clears it |
| Modes | Back to default limits | ✅ | Today |
| Requests | Approve / deny (incl. custom minutes) | ✅ | Today → requests strip |
| Codes | Generate one-time unlock code | ✅ | Unlock sheet |
| Lockout | Lockout duration and mode | ✅ | Rules |
| Lockout | Unlock now | ✅ | Rules |
| Usage | Today's usage per app | ✅ | Today / Rules |
| Account | Delete account / delete family | ✅ | Family → Account |
| Account | App language (per user) | ✅ | Family |
| Push | Enable notifications | ✅ | Family (web push; iOS needs the home-screen app) |
| App | Update prompt | ✅ | Web: reload prompt on new deploy. Mobile: APK self-update (not needed on web) |
| App | What's new | ✅ | Web: `config/announcement` (different mechanism, same purpose) |

## Not in either app (now web-only)

These had code in both apps but no screen in either one. Since 2026-11-28 the **web** app has them;
mobile still doesn't, so web is ahead here:

| Feature | Mobile | Web |
|---|---|---|
| Promote / demote member | `FamilyMembersSection` takes an `onSetRole` callback, but the row only offers Remove | ✅ Family → tap a parent → *Make admin* / *Make co-parent* (admins only; never the owner or yourself) |
| 7-day history | `HistoryScreen` exists but isn't in the nav graph (`MainActivity`) | ✅ Today → *History*, inside the redesign nav |
| Keep allowing every day | `setAllowAllDayIndefinite` has no caller (the toggle from #3 was removed) | ✅ Today → Allow → *Keep allowing every day* switch |

Fixed on 2026-11-28 while auditing: web's "back to default limits" deleted only `allDay.date`, leaving
`indefinite` set. A TV that an older mobile build had set to "every day" stayed allowed forever, whatever
web showed. Web now clears both fields (as Kotlin does), and shows an indefinite allow as Allow mode.

## Then, before deleting `mobile/`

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
