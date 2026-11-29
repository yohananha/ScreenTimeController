# Cloud Functions

- `onNewTimeRequest` — triggered when the TV writes a new time-request doc;
  fans out an FCM push to every registered family member.
- `createFamilyInvite` / `joinFamilyWithInvite` — server-side invite issue +
  redemption (joiner is added as a `user`, never a client-side write).
- `createTvPairing` / `claimTvPairing` — server-side TV pairing. `claimTvPairing`
  enforces the one-TV-per-family / one-family-per-TV relationship and only lets
  the family **owner** pair a TV.

These callables exist because the Firestore rules deny clients direct access to
`/invites`, `/pairings`, and cross-member writes to `/families/{id}.roles`.

## Local setup

```bash
cd functions
npm install
firebase login
firebase use <your-firebase-project-id>
```

## Deploy

```bash
npm run deploy
```

## Logs

```bash
npm run logs
```

## Usage stats

Counts how many families, parents and TVs really use the app, for the
"ScreenTime Real Usage" dashboard. Read-only; needs admin credentials:

```bash
gcloud auth application-default login
GCLOUD_PROJECT=<project-id> DEV_EMAIL=<your-google-email> npm run stats
```

Your own family (owned by `DEV_EMAIL`) is excluded, as are families that never
connected a TV and are duplicates of a working family or pre-date the launch. Anonymized JSON files land
in `scripts/usage-stats/` (gitignored); upload them to the dashboard's sources
to refresh it.

## Token storage

- **Per-member**: `/users/{uid}/fcmTokens`, with members discovered via the
  `/families/{familyId}.roles` map (every admin + user). This is the normal path.
- **Legacy fallback**: `/families/{familyId}.fcmTokens` array, or the old
  `/families/{familyId}.admins` array, if no role-based tokens are found.
