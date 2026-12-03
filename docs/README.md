# Developer docs

How the code works, flow by flow, and how healthy it is. The root [README](../README.md) is the user-facing
overview and setup guide. [TESTING.md](../TESTING.md) covers the test suite. These docs explain **how the
code implements things** and **where it's fragile**.

## Start here

| Doc | Read it when |
|---|---|
| [architecture.md](architecture.md) | You're new: modules, who talks to whom, trust boundaries |
| [data-model.md](data-model.md) | You're adding or changing a Firestore field or a Room table |
| [health.md](health.md) | You want to know what's risky, duplicated, untested or stale |
| [mobile-parity.md](mobile-parity.md) | You're closing the gap so `mobile/` can be removed |

## Flows

End-to-end walkthroughs across TV ↔ Firestore ↔ Cloud Functions ↔ web/mobile. Each one ends with
**Where to change it** and **Gotchas**.

1. [Family onboarding](flows/01-family-onboarding.md): sign-in, create family, invite and join a co-parent
2. [TV pairing](flows/02-tv-pairing.md): permissions, pairing code, claim, unpair
3. [Usage tracking](flows/03-usage-tracking.md): how watch time is measured and synced
4. [Enforcement](flows/04-enforcement.md): the block decision and its precedence order
5. [Time requests](flows/05-time-requests.md): child asks, parent approves, TV unblocks
6. [Unlock codes](flows/06-unlock-codes.md): one-time codes, server-side lockout and escalation
7. [Bonus time](flows/07-bonus-time.md): the **two** bonus mechanisms and how they differ
8. [Trusted clock](flows/08-trusted-clock.md): why the TV never trusts its own clock
9. [Notifications](flows/09-notifications.md): FCM tokens, fan-out, pruning
10. [Updates and what's new](flows/10-updates-whatsnew.md): APK self-update, web version check, announcements
11. [Account and family deletion](flows/11-account-deletion.md): what gets deleted, and data retention (TTL)

## Cross-cutting

- [Security model](cross-cutting/security-model.md): roles, rules, why privileged writes are Cloud Functions
- [i18n and RTL](cross-cutting/i18n-rtl.md): English/Hebrew/Russian, `values-iw`, bidi, plurals, adding a language
- [Design system](cross-cutting/design-system.md): Peach-Plum tokens across web, mobile and TV

## Operations

- [Release](operations/release.md): version bump, APK release, **web deploy**, README download links (`README.md` and `README.ru.md`)
- [Local development](operations/local-dev.md): emulators, stubs, running each app

## Keeping these docs honest

- Link to files, not line numbers. Line numbers go stale with every edit.
- When a PR changes a flow's behaviour (a new precedence rule, a new field, a new constant), update that
  flow's doc in the same PR.
- **This is enforced.** The *Docs check* workflow ([`docs-check.yml`](../.github/workflows/docs-check.yml))
  runs [`scripts/check-docs-updated.sh`](../scripts/check-docs-updated.sh) on every PR. If the PR changes a
  file listed in [`scripts/doc-map.txt`](../scripts/doc-map.txt) but none of that file's docs, the check
  fails, unless the PR description has a line starting `Docs: not needed` with a reason. The PR template
  asks the same question, and the root [`AGENTS.md`](../AGENTS.md) tells AI agents to do this before
  opening a PR. Run it locally with `bash scripts/check-docs-updated.sh origin/main`.
- When you add code that a doc describes, add a line for it to `scripts/doc-map.txt`, or the check won't
  notice the next time it changes.
- Constants quoted in docs (TTLs, attempt limits) are copied from code. Each doc names the file they
  come from, so check there if in doubt.
- [health.md](health.md) is a dated snapshot. Refresh it with the commands at its bottom every few releases.
