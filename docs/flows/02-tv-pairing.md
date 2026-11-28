# Flow 2: TV pairing

Binding a TV to a family. A family can have many TVs, and a TV belongs to exactly one family.

```mermaid
sequenceDiagram
  participant TV
  participant CF as Functions
  participant FS as Firestore
  participant O as Owner (web)

  TV->>TV: grant Usage access, Draw over apps, Accessibility (PermissionState)
  TV->>FS: signInAnonymously → uid = deviceId
  TV->>CF: createTvPairing()   (5 / 10 min per device)
  CF->>FS: pairings/{6 digits} {deviceId, expiresAt: +10 min}
  CF-->>TV: code shown on PairingScreen
  O->>CF: claimTvPairing(code, familyId)   (owner only, 10 / 10 min)
  CF->>FS: txn: devices/{deviceId}{familyId, name}, families.devices ∪= deviceId, delete pairing
  FS-->>TV: DeviceFamilyIdProvider sees devices/{deviceId}.familyId → paired
```

## Steps in code

1. **Permissions.** [`tv/.../PermissionState.kt`](../../tv/src/main/java/com/screentime/tv/PermissionState.kt)
   reads all three permissions. [`MainActivity`](../../tv/src/main/java/com/screentime/tv/MainActivity.kt)
   walks the child or parent through each one. The accessibility step shows the `adb appops` fix for
   *restricted settings* (see root README).
2. **Identity.** [`DeviceFamilyIdProvider`](../../shared/src/main/java/com/screentime/shared/auth/DeviceFamilyIdProvider.kt)
   signs in anonymously and exposes `deviceId` and `familyId` (a live flow on `devices/{deviceId}`).
   `familyId == null` means "show the pairing screen".
3. **Code.** [`PairingViewModel`](../../tv/src/main/java/com/screentime/tv/ui/pairing/PairingViewModel.kt)
   waits for a `deviceId` (or an auth error) and calls `createTvPairing`.
4. **Claim.** `claimTvPairing` in [`functions/src/index.ts`](../../functions/src/index.ts) checks
   `ownerUid == caller`, then in one transaction: checks expiry (deleting an expired code *after* the
   transaction commits), returns early if the TV is already in this family, and refuses
   `tv_already_paired` if the device doc points at another family.
5. **Unpair.** `unpairDevice` (web) removes the device from `families.devices` **and** deletes
   `devices/{id}` in one batch. The TV loses its family pointer and drops back to pairing.

## Where to change it

- TTL and limits: `PAIRING_TTL_MS`, `CREATE_PAIRING_LIMIT`, `CLAIM_LIMIT` in `functions/src/index.ts`.
- Web UI: [`web/src/screens/family/FamilyScreen.tsx`](../../web/src/screens/family/FamilyScreen.tsx).
  TV UI: [`tv/.../ui/pairing/PairingScreen.kt`](../../tv/src/main/java/com/screentime/tv/ui/pairing/PairingScreen.kt).
- Device rename and heartbeat: the `devices/{deviceId}` rule.

## Gotchas

- Unpair **must** stay a single batch. If only the `devices[]` write landed, the TV would keep its
  pointer but lose read access: it would look paired while enforcing nothing.
- Pairing codes are 6 digits from `crypto.randomInt`, never `Math.random()`, because `createTvPairing`
  hands codes to any caller.
- `allocateCode` treats an *expired* doc as free and overwrites it. Expired pairings are otherwise only
  deleted by the TTL policy.
- Only the **owner** can pair or unpair. Admins can't, even though they can do most other things.
