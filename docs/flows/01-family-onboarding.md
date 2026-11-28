# Flow 1: Family onboarding

Sign in → create a family (becoming its owner), or join one with an invite.

```mermaid
sequenceDiagram
  participant P as Parent A (web)
  participant FS as Firestore
  participant CF as Functions
  participant Q as Parent B (web)

  P->>FS: Google sign-in → AuthGate: needs-family
  P->>FS: batch: families/{new} {ownerUid, roles{A: admin}, devices: []} + users/A.familyId
  Note over FS: rules: create only yourself as sole admin,<br/>users/A.familyId checked with getAfter()
  P->>CF: createFamilyInvite(familyId)   (admins only)
  CF-->>P: 8-char code (48 h TTL)
  Q->>CF: joinFamilyWithInvite(code)
  CF->>FS: txn: roles.B = "user", users/B.familyId, invite.used = true
  CF-->>Q: familyId → AuthGate: authenticated
```

## Steps in code

1. **Auth gate.** [`web/src/app/AuthGate.tsx`](../../web/src/app/AuthGate.tsx) switches on
   [`useAuthState`](../../web/src/hooks/useAuthState.ts): `loading` → `needs-sign-in` → `needs-family` →
   `authenticated`. The family id comes from `users/{uid}.familyId`
   ([`familyIdProvider.ts`](../../web/src/firebase/familyIdProvider.ts)).
2. **Create.** `createFamily` in `firestoreRepository.ts` writes the family doc and the user pointer in one
   batch. The rule `familyIdChangeAllowed` uses `getAfter()` so the batch passes.
3. **Invite.** `createFamilyInvite` ([`functions/src/index.ts`](../../functions/src/index.ts)) checks the
   caller is `admin`, then `allocateCode("invites", inviteCode, …)`. Invite codes are **8 characters from a
   32-symbol alphabet** with no 0/O/1/I ([`codes.ts`](../../functions/src/codes.ts)). The UI shows them as
   `ABCD-EFGH`, and the server normalises case and dashes.
4. **Join.** `joinFamilyWithInvite`: non-anonymous only, rate-limited to 10/hour per uid, all checks in one
   transaction. Every failure returns the same `not-found` (with a `reason`), so wrong guesses learn
   nothing about the code format.
5. **Roles.** Afterwards, admins change `roles` directly through Firestore (`setMemberRole`,
   `removeMember`). On web: Family → tap a parent → *Make admin* / *Make co-parent* / *Remove from family*
   ([`FamilyScreen.tsx`](../../web/src/screens/family/FamilyScreen.tsx)). The owner and yourself can't be
   managed there. Rules keep `ownerUid` immutable and the owner always `admin`.

## Where to change it

- Invite TTL and alphabet: `INVITE_TTL_MS` in `functions/src/index.ts`, `INVITE_ALPHABET` in `codes.ts`.
- Onboarding UI: [`web/src/screens/onboarding/FamilyOnboardingScreen.tsx`](../../web/src/screens/onboarding/FamilyOnboardingScreen.tsx)
  (mobile: `mobile/.../ui/family/FamilyOnboardingScreen.kt`).
- Error strings come from the `reason` codes:
  [`web/src/i18n/functionsErrors.ts`](../../web/src/i18n/functionsErrors.ts),
  [`shared/.../FunctionsErrors.kt`](../../shared/src/main/java/com/screentime/shared/firestore/FunctionsErrors.kt).

## Gotchas

- **Never add members client-side.** Letting a client write itself into `roles` was the original takeover
  hole. Joining is server-only.
- Opening your own invite as an existing member keeps your role and leaves the invite unused. Don't
  "simplify" that branch, or an admin could be demoted to `user`.
- Invite codes are 8 characters, while pairing and unlock codes are 6 digits. Keep error copy and input
  masks distinct.
- Roles in data are `admin` / `user`. "Owner" is `ownerUid`, not a role value.
