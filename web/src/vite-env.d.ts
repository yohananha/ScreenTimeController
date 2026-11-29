/// <reference types="vite/client" />

/** Per-build id injected by vite.config.ts; compared against /version.json. */
declare const __BUILD_ID__: string;
/** tv/build.gradle.kts versionName at build time (null if unreadable). */
declare const __TV_VERSION__: string | null;

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string;
  readonly VITE_FIREBASE_PROJECT_ID: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID: string;
  readonly VITE_FIREBASE_APP_ID: string;
  readonly VITE_FIREBASE_VAPID_KEY: string;
  /** Optional: reCAPTCHA Enterprise site key; App Check is off when unset. */
  readonly VITE_APPCHECK_SITE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
