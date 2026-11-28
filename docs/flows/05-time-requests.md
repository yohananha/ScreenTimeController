# Flow 5: Time requests

The child asks for more time on the block screen, and a parent approves or denies it.

```mermaid
sequenceDiagram
  participant TV as TV overlay
  participant FS as Firestore
  participant CF as onNewTimeRequest
  participant P as Parent (web)

  TV->>FS: requests/{id} {appPackage, requestedMinutes ≤ 240, status: pending, createdAt}
  FS->>CF: onDocumentCreated
  CF->>CF: validate pkg + minutes, 1 push / family / 60 s
  CF->>P: FCM multicast (localized title/body, app label)
  P->>FS: update {status: approved, approvedMinutes, respondedAt}
  FS-->>TV: RequestController.watch sees first non-pending
  TV->>TV: BonusStore.addBonus(approvedMinutes) → then status = Approved → overlay dismisses
```

## Steps in code

1. **Submit.** [`RequestController.submit`](../../tv/src/main/java/com/screentime/tv/overlay/RequestController.kt):
   reuses a still-pending request, otherwise allows one per 60 s (monotonic clock), then writes the doc
   and starts `watch()`.
2. **Server.** `onNewTimeRequest` in [`functions/src/index.ts`](../../functions/src/index.ts) re-validates
   everything (marking the request `denied` with a `deniedReason` if invalid or rate-limited). It resolves
   the app label from `tvApps/{pkg}` (sanitized: no control or bidi characters, at most 60 chars) and the
   family language, then sends the push ([flow 9](09-notifications.md)).
3. **Respond.** Web `respondToRequest` sets `approved` or `denied`. Rules allow members to change only
   `status`, `respondedAt` and `approvedMinutes`. UI: [`useRequests`](../../web/src/hooks/useRequests.ts),
   [`RequestStrip`](../../web/src/components/RequestStrip.tsx).
4. **Apply.** `watch()` takes the **first** non-pending snapshot only. On approval it adds a device-wide
   bonus *before* flipping the status, so the minute ticker can't re-block in between.

## Where to change it

- Cooldowns: `SUBMIT_COOLDOWN_MS` (TV) and `REQUEST_COOLDOWN_MS` (functions) are both 60 s and should stay
  equal.
- Bounds: 240 min appears in both the rules and `MAX_REQUESTED_MINUTES`.
- Push copy: [`functions/src/strings.ts`](../../functions/src/strings.ts).

## Gotchas

- An approval grants **device-wide** time from *now* (`BonusStore`), not time on the requested app. That
  way the child doesn't need a separate approval for each app they open next.
- `clearDecision()` runs when the overlay hides. Without it, the next block would open on a stale
  "You got N minutes" screen.
- Using `firstOrNull` in `watch()` is deliberate: a cache or metadata re-emit of the same approved doc
  must not add the bonus twice.
