# Flow 9: Notifications

Parents get a push when the TV creates a time request.

## Token lifecycle

| Event | Web ([`push.ts`](../../web/src/firebase/push.ts)) | Mobile (legacy) |
|---|---|---|
| Opt-in (user gesture) | `enableNotifications` → `requestPermission` → `getToken` (VAPID + SW) | install-time grant |
| App load | `syncNotificationToken` (no prompt; picks up rotated tokens) | [`PushTokenRegistrar`](../../mobile/src/main/java/com/screentime/mobile/fcm/PushTokenRegistrar.kt) |
| Sign-out | `disableNotifications`: remove the token and `deleteToken`, **before** Firebase sign-out | registrar |
| Storage | `users/{uid}/private/push.tokens[]` (only that user can read it) | same |

The service worker is [`web/public/firebase-messaging-sw.js`](../../web/public/firebase-messaging-sw.js),
registered with the Firebase config as query params. Messages that arrive while the app is open don't
show a system notification on web. They appear in-app as a [`ForegroundToast`](../../web/src/components/ForegroundToast.tsx).

## Fan-out (`onNewTimeRequest`)

1. `loadMemberTokens`: every uid in `roles` **whose own `users/{uid}.familyId` still points at this
   family**. A removed member, or one who switched families, stops getting pushes.
2. Sends in batches of 500, with `android.priority = high`. Title and body are localized from
   `settings/language` ([`strings.ts`](../../functions/src/strings.ts)): English, Hebrew or Russian, and
   English for any other code.
3. `pruneTokens`: removes tokens FCM reports as `registration-token-not-registered` or
   `invalid-registration-token`.
4. Clean-up of an old layout: `families/{id}.fcmTokens` is deleted if present (tokens used to live there,
   readable by everyone).

## Gotchas

- `disableNotifications` needs the user's credentials, so call it before signing out.
- iOS Safari supports web push only for a home-screen-installed PWA. The prompt is
  [`NotificationsPrompt`](../../web/src/components/NotificationsPrompt.tsx).
