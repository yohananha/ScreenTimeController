/**
 * Web port of shared/src/main/java/com/screentime/shared/firestore/FirestoreRepository.kt.
 *
 * Collection paths and field names below are copied verbatim from the Kotlin
 * source. The still-running TV app reads/writes the exact same documents —
 * do not rename a field here without updating FirestoreRepository.kt too.
 *
 * Layout:
 *   families/{familyId}/limits/overall          (single doc)
 *   families/{familyId}/limits/perApp/apps/{pkg}
 *   families/{familyId}/usage/{yyyy-MM-dd}      (single doc per day)
 */
import {
  arrayRemove,
  collection,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  limit as queryLimit,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { FirebaseError } from 'firebase/app';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from './app';
import type { AppLimit } from '../models/Limits';
import { DEFAULT_OVERALL_MINUTES, UNLIMITED } from '../models/Limits';
import type { DayOfWeek, TimeFrameSchedule, TimeFrameWindow } from '../models/TimeFrameSchedule';
import { DEFAULT_TIME_FRAME_SCHEDULE } from '../models/TimeFrameSchedule';
import type { LockoutMode, LockoutSettings } from '../models/LockoutSettings';
import { defaultLockoutSettings } from '../models/LockoutSettings';
import type { UsageSnapshot } from '../models/UsageSnapshot';
import type { OneTimeCode } from '../models/OneTimeCode';
import type { TimeRequest, TimeRequestStatus } from '../models/TimeRequest';
import type { Family, FamilyRole } from '../models/Family';
import type { InstalledApp } from '../models/InstalledApp';
import type { PairedDevice } from '../models/PairedDevice';
import { DEFAULT_DEVICE_NAME } from '../models/PairedDevice';
import type { Announcement } from '../models/Announcement';
import type { LangTag } from '../i18n/i18n';

// ── field/path constants (verbatim from FirestoreRepository.kt's companion object) ──
const FIELD_MINUTES = 'dailyLimitMinutes';
const FIELD_OVERALL_MINUTES = 'overallDailyMinutes';
const FIELD_BONUS_DATE = 'date';
const FIELD_BONUS_MINUTES = 'extraMinutes';
const MAX_BONUS_MINUTES = 1440;
const FIELD_LABEL = 'label';
const FIELD_PER_APP_MILLIS = 'perAppMillis';
const FIELD_DEVICES = 'devices';
const FIELD_DEVICE_NAME = 'name';
const FIELD_LAST_SEEN = 'lastSeen';
const ROLE_ADMIN = 'admin';
const ROLE_USER = 'user';
const CODE_TTL_SECONDS = 5 * 60;
const MAX_CODE_ATTEMPTS = 10;
const FIELD_TF_ENABLED = 'enabled';
const FIELD_TF_WINDOWS_BY_DAY = 'windowsByDay';
const FIELD_TF_START = 'start';
const FIELD_TF_END = 'end';
const FIELD_ALLDAY_DATE = 'date';
const FIELD_ALLDAY_INDEFINITE = 'indefinite';
const FIELD_INSTANT_LOCKED = 'locked';
const FIELD_INSTANT_LOCK_DATE = 'date';

function familyRef(familyId: string) {
  return doc(db, 'families', familyId);
}

/**
 * Reads a Firestore Timestamp field as a Date without trusting its type —
 * a malformed value (string, number, map) must not throw inside a snapshot
 * callback. Duck-typed rather than `instanceof Timestamp` so it also holds
 * for test doubles.
 */
function toDateOrNull(value: unknown): Date | null {
  return typeof (value as { toDate?: unknown } | null)?.toDate === 'function'
    ? (value as Timestamp).toDate()
    : null;
}

// ── limits ──────────────────────────────────────────────────────────────────

export function subscribeOverallLimit(
  familyId: string,
  cb: (minutes: number) => void,
): Unsubscribe {
  const ref = doc(db, 'families', familyId, 'limits', 'overall');
  return onSnapshot(
    ref,
    (snap) => cb((snap.data()?.[FIELD_OVERALL_MINUTES] as number | undefined) ?? DEFAULT_OVERALL_MINUTES),
    () => cb(DEFAULT_OVERALL_MINUTES),
  );
}

export function subscribePerAppLimits(
  familyId: string,
  cb: (perApp: Record<string, AppLimit>) => void,
): Unsubscribe {
  const ref = collection(db, 'families', familyId, 'limits', 'perApp', 'apps');
  return onSnapshot(
    ref,
    (snap) => {
      const entries: Record<string, AppLimit> = {};
      snap.docs.forEach((d) => {
        const minutes = d.data()[FIELD_MINUTES] as number | undefined;
        if (minutes === undefined) return;
        entries[d.id] = { packageName: d.id, dailyLimitMinutes: minutes };
      });
      cb(entries);
    },
    () => cb({}),
  );
}

export async function setLimit(
  familyId: string,
  packageName: string,
  dailyLimitMinutes: number,
): Promise<void> {
  await setDoc(doc(db, 'families', familyId, 'limits', 'perApp', 'apps', packageName), {
    [FIELD_MINUTES]: dailyLimitMinutes,
  });
}

/**
 * Sets the cross-app daily cap: once today's total usage across all apps
 * reaches this many minutes, the TV blocks regardless of per-app limits.
 */
export async function setOverallLimit(familyId: string, minutes: number): Promise<void> {
  await setDoc(doc(db, 'families', familyId, 'limits', 'overall'), {
    [FIELD_OVERALL_MINUTES]: minutes,
  });
}

export async function removeLimit(familyId: string, packageName: string): Promise<void> {
  await deleteDoc(doc(db, 'families', familyId, 'limits', 'perApp', 'apps', packageName));
}

export function subscribeTimeFrame(
  familyId: string,
  cb: (schedule: TimeFrameSchedule) => void,
): Unsubscribe {
  const ref = doc(db, 'families', familyId, 'limits', 'timeFrame');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        cb(DEFAULT_TIME_FRAME_SCHEDULE);
        return;
      }
      const data = snap.data();
      const enabled = (data[FIELD_TF_ENABLED] as boolean | undefined) ?? false;
      const rawDays = (data[FIELD_TF_WINDOWS_BY_DAY] as Record<string, { start: number; end: number }[]> | undefined) ?? {};
      const windowsByDay: TimeFrameSchedule['windowsByDay'] = {};
      for (const [dayName, windows] of Object.entries(rawDays)) {
        if (!Array.isArray(windows)) continue;
        const parsed: TimeFrameWindow[] = windows
          .filter((w) => typeof w?.[FIELD_TF_START] === 'number' && typeof w?.[FIELD_TF_END] === 'number')
          .map((w) => ({ startMinute: w[FIELD_TF_START], endMinute: w[FIELD_TF_END] }));
        windowsByDay[dayName as DayOfWeek] = parsed;
      }
      cb({ enabled, windowsByDay });
    },
    () => cb(DEFAULT_TIME_FRAME_SCHEDULE),
  );
}

export async function setTimeFrame(familyId: string, schedule: TimeFrameSchedule): Promise<void> {
  const windowsByDay: Record<string, { start: number; end: number }[]> = {};
  for (const [day, windows] of Object.entries(schedule.windowsByDay)) {
    windowsByDay[day] = (windows ?? []).map((w) => ({
      [FIELD_TF_START]: w.startMinute,
      [FIELD_TF_END]: w.endMinute,
    })) as { start: number; end: number }[];
  }
  await setDoc(doc(db, 'families', familyId, 'limits', 'timeFrame'), {
    [FIELD_TF_ENABLED]: schedule.enabled,
    [FIELD_TF_WINDOWS_BY_DAY]: windowsByDay,
  });
}

export interface AllowAllDayState {
  /** yyyy-MM-dd the allow applies to, or null. */
  date: string | null;
  /** "Keep allowing every day" (set from the mobile app): the TV allows regardless of date. */
  indefinite: boolean;
}

export function subscribeAllowAllDay(
  familyId: string,
  cb: (state: AllowAllDayState) => void,
): Unsubscribe {
  const ref = doc(db, 'families', familyId, 'limits', 'allDay');
  return onSnapshot(
    ref,
    (snap) => {
      const data = snap.data();
      cb({
        date: (data?.[FIELD_ALLDAY_DATE] as string | undefined) ?? null,
        indefinite: data?.[FIELD_ALLDAY_INDEFINITE] === true,
      });
    },
    () => cb({ date: null, indefinite: false }),
  );
}

/**
 * Mirrors FirestoreRepository.setAllowAllDay (Kotlin). Clearing (null date,
 * not indefinite) deletes BOTH fields: the TV allows while `indefinite` is
 * true whatever the date, so deleting only `date` left a TV allowed forever
 * after a parent switched back to default limits.
 */
export async function setAllowAllDay(familyId: string, date: string | null, indefinite = false): Promise<void> {
  const ref = doc(db, 'families', familyId, 'limits', 'allDay');
  if (date === null && !indefinite) {
    await setDoc(ref, { [FIELD_ALLDAY_DATE]: deleteField(), [FIELD_ALLDAY_INDEFINITE]: deleteField() }, { merge: true });
  } else {
    await setDoc(ref, { [FIELD_ALLDAY_DATE]: date, [FIELD_ALLDAY_INDEFINITE]: indefinite });
  }
}

/**
 * Emits whether an instant lock is active *today*. The TV only honours a lock
 * stamped with today's date (it self-clears at midnight), so a lock with no
 * date — or an older date — is shown as inactive here too.
 *
 * Fail-secure: on a listener error, re-emit the last known value, or default
 * to locked if none was ever received. Defaulting to unlocked would allow a
 * child to bypass an active instant-lock by forcing listener errors.
 */
export function subscribeInstantLock(
  familyId: string,
  today: string,
  cb: (locked: boolean) => void,
): Unsubscribe {
  const ref = doc(db, 'families', familyId, 'limits', 'instantLock');
  let lastKnown: boolean | null = null;
  return onSnapshot(
    ref,
    (snap) => {
      const data = snap.data();
      const value = data?.[FIELD_INSTANT_LOCKED] === true && data?.[FIELD_INSTANT_LOCK_DATE] === today;
      lastKnown = value;
      cb(value);
    },
    () => cb(lastKnown ?? true),
  );
}

/**
 * [locked] = true stamps [today] (the family-zone date, see useFamilyToday)
 * alongside the flag — the TV ignores an instant lock without today's date,
 * so the old `{ locked: true }` write locked nothing. Mirrors
 * FirestoreRepository.setInstantLock (Kotlin).
 */
export async function setInstantLock(familyId: string, locked: boolean, today: string): Promise<void> {
  const ref = doc(db, 'families', familyId, 'limits', 'instantLock');
  if (locked) {
    await setDoc(ref, { [FIELD_INSTANT_LOCKED]: true, [FIELD_INSTANT_LOCK_DATE]: today });
  } else {
    await setDoc(ref, { [FIELD_INSTANT_LOCKED]: false, [FIELD_INSTANT_LOCK_DATE]: deleteField() }, { merge: true });
  }
}

/**
 * Emits today's bonus minutes. The TV only honours a bonus stamped with
 * today's date, so a leftover from an earlier day is shown as 0 here too.
 */
export function subscribeBonus(
  familyId: string,
  today: string,
  cb: (minutes: number) => void,
): Unsubscribe {
  const ref = doc(db, 'families', familyId, 'limits', 'bonus');
  let lastKnown = 0;
  return onSnapshot(
    ref,
    (snap) => {
      const data = snap.data();
      const value = data?.[FIELD_BONUS_DATE] === today ? ((data?.[FIELD_BONUS_MINUTES] as number | undefined) ?? 0) : 0;
      lastKnown = value;
      cb(value);
    },
    () => cb(lastKnown),
  );
}

/** How long history docs are kept; a TTL policy on `expireAt` deletes them. Matches Kotlin RETENTION. */
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const retentionExpiry = () => Timestamp.fromMillis(Date.now() + RETENTION_MS);

/**
 * Adds [minutes] to today's allowance. Same-day grants accumulate; a bonus
 * left over from an earlier date is replaced. Each grant is also logged.
 * Mirrors FirestoreRepository.addBonus (Kotlin).
 */
export async function addBonus(familyId: string, minutes: number, today: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const ref = doc(db, 'families', familyId, 'limits', 'bonus');
  const overallRef = doc(db, 'families', familyId, 'limits', 'overall');
  const usageRef = doc(db, 'families', familyId, 'usage', today);
  const logRef = doc(collection(db, 'families', familyId, 'bonusLog'));
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data();
    const existing = data?.[FIELD_BONUS_DATE] === today ? ((data?.[FIELD_BONUS_MINUTES] as number | undefined) ?? 0) : 0;
    const overallMinutes =
      ((await tx.get(overallRef)).data()?.[FIELD_OVERALL_MINUTES] as number | undefined) ?? DEFAULT_OVERALL_MINUTES;
    const perApp = ((await tx.get(usageRef)).data()?.[FIELD_PER_APP_MILLIS] as Record<string, number> | undefined) ?? {};
    const usedMillis = Object.values(perApp).reduce((sum, v) => sum + (typeof v === 'number' ? v : 0), 0);
    const overage =
      overallMinutes === UNLIMITED ? 0 : Math.min(Math.max(Math.ceil(usedMillis / 60_000) - overallMinutes, 0), MAX_BONUS_MINUTES);
    tx.set(ref, { [FIELD_BONUS_DATE]: today, [FIELD_BONUS_MINUTES]: Math.min(Math.max(existing, overage) + minutes, MAX_BONUS_MINUTES) });
    tx.set(logRef, { minutes, date: today, grantedBy: uid, createdAt: serverTimestamp(), expireAt: retentionExpiry() });
  });
}

// ── installed apps (TV-synced app catalog) ────────────────────────────────
// syncInstalledApps is TV-only (writes tvApps) — not ported; web never syncs local apps.

export function subscribeInstalledApps(
  familyId: string,
  cb: (apps: InstalledApp[]) => void,
): Unsubscribe {
  const ref = collection(db, 'families', familyId, 'tvApps');
  return onSnapshot(
    ref,
    (snap) => {
      const apps = snap.docs
        .map((d) => {
          const label = d.data()[FIELD_LABEL] as string | undefined;
          return label ? { packageName: d.id, label } : null;
        })
        .filter((a): a is InstalledApp => a !== null)
        .sort((a, b) => a.label.localeCompare(b.label));
      cb(apps);
    },
    () => cb([]),
  );
}

// ── lockout ─────────────────────────────────────────────────────────────────

export function subscribeLockout(
  familyId: string,
  cb: (settings: LockoutSettings) => void,
): Unsubscribe {
  const ref = doc(db, 'families', familyId, 'settings', 'lockout');
  return onSnapshot(
    ref,
    (snap) => {
      const data = snap.data();
      const durationMinutes = (data?.durationMinutes as number | undefined) ?? defaultLockoutSettings().durationMinutes;
      const mode: LockoutMode = data?.mode === 'parent' ? 'PARENT_UNLOCK' : 'TIMER';
      const locked = (data?.locked as boolean | undefined) ?? false;
      cb({ durationMinutes, mode, locked, lockedUntil: toDateOrNull(data?.lockedUntil) });
    },
    () => cb(defaultLockoutSettings()),
  );
}

/** Parent-configurable lockout duration/mode (does not change live lock state). */
export async function setLockoutConfig(
  familyId: string,
  durationMinutes: number,
  mode: LockoutMode,
): Promise<void> {
  await setDoc(
    doc(db, 'families', familyId, 'settings', 'lockout'),
    { durationMinutes, mode: mode === 'PARENT_UNLOCK' ? 'parent' : 'timer' },
    { merge: true },
  );
}

/** Called by the TV when a timer-based lockout expires, or by a parent unlocking remotely. */
export async function clearLockout(familyId: string): Promise<void> {
  await setDoc(
    doc(db, 'families', familyId, 'settings', 'lockout'),
    { locked: false, lockedUntil: deleteField() },
    { merge: true },
  );
}

// ── language ────────────────────────────────────────────────────────────────
// What the TV (and server-rendered push) render — same families/{id}/settings/language
// doc the mobile app writes. Bare "en"/"he"/"ru" only; see functions/src/strings.ts.

export function subscribeLanguage(familyId: string, cb: (tag: LangTag | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'families', familyId, 'settings', 'language'),
    (snap) => {
      const tag = snap.data()?.code as string | undefined;
      cb(tag === 'en' || tag === 'he' || tag === 'ru' ? tag : null);
    },
    () => cb(null),
  );
}

export async function setLanguage(familyId: string, tag: LangTag): Promise<void> {
  await setDoc(doc(db, 'families', familyId, 'settings', 'language'), { code: tag }, { merge: true });
}

/** The signed-in user's own portable language preference; null = follow device. */
export function subscribeUserLanguage(uid: string, cb: (tag: LangTag | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      const tag = snap.data()?.language as string | undefined;
      cb(tag === 'en' || tag === 'he' || tag === 'ru' ? tag : null);
    },
    () => cb(null),
  );
}

/** null clears the preference (back to "follow device"); always merges so familyId/displayName survive. */
export async function setUserLanguage(uid: string, tag: LangTag | null): Promise<void> {
  await setDoc(doc(db, 'users', uid), { language: tag ?? deleteField() }, { merge: true });
}

// ── usage ───────────────────────────────────────────────────────────────────

export function subscribeUsage(
  familyId: string,
  date: string,
  cb: (snapshot: UsageSnapshot) => void,
): Unsubscribe {
  const ref = doc(db, 'families', familyId, 'usage', date);
  return onSnapshot(
    ref,
    (snap) => {
      const raw = (snap.data()?.[FIELD_PER_APP_MILLIS] as Record<string, number> | undefined) ?? {};
      cb({ date, perAppMillis: raw });
    },
    () => cb({ date, perAppMillis: {} }),
  );
}
// recordUsage is TV-only — not ported.

// ── unlock codes ────────────────────────────────────────────────────────────

/**
 * Generates a random 6-digit code, writes families/{id}/codes/{code}.
 * 1,000,000-code space combined with the server-side lockout (5 wrong / 60s)
 * makes online brute force infeasible. Retries on the (very rare) collision.
 */
/**
 * A uniformly random 6-digit string from the Web Crypto CSPRNG — Math.random
 * is predictable from earlier outputs. Rejection sampling avoids modulo bias.
 */
export function secureSixDigits(): string {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return String(buf[0]! % 1_000_000).padStart(6, '0');
}

export async function createCode(familyId: string, extraMinutes: number): Promise<OneTimeCode> {
  const expiresAt = new Date(Date.now() + CODE_TTL_SECONDS * 1000);
  const codesCollection = collection(db, 'families', familyId, 'codes');
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    const candidate = secureSixDigits();
    const docRef = doc(codesCollection, candidate);
    const snap = await getDoc(docRef);
    if (snap.exists()) continue;
    await setDoc(docRef, {
      extraMinutes,
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromDate(expiresAt),
    });
    return { code: candidate, extraMinutes, expiresAt };
  }
  throw new Error(`Could not allocate a unique 6-digit code after ${MAX_CODE_ATTEMPTS} attempts.`);
}
// redeemCode/createTvPairing are TV-only callables — not ported.

// ── time requests ───────────────────────────────────────────────────────────
// createRequest is TV-only — not ported.

function snapToRequest(snap: QueryDocumentSnapshot<DocumentData>): TimeRequest | null {
  const data = snap.data();
  const appPackage = data.appPackage as string | undefined;
  const requestedMinutes = data.requestedMinutes as number | undefined;
  if (appPackage === undefined || requestedMinutes === undefined) return null;
  const status: TimeRequestStatus =
    data.status === 'approved' ? 'Approved' : data.status === 'denied' ? 'Denied' : 'Pending';
  const approvedMinutes = (data.approvedMinutes as number | undefined) ?? null;
  const createdAt = toDateOrNull(data.createdAt) ?? new Date(0);
  const respondedAt = toDateOrNull(data.respondedAt);
  return { id: snap.id, appPackage, requestedMinutes, status, approvedMinutes, createdAt, respondedAt };
}

export function subscribeRecentRequests(
  familyId: string,
  cb: (requests: TimeRequest[]) => void,
  limitCount = 20,
): Unsubscribe {
  const q = query(
    collection(db, 'families', familyId, 'requests'),
    orderBy('createdAt', 'desc'),
    queryLimit(limitCount),
  );
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map(snapToRequest).filter((r): r is TimeRequest => r !== null)),
    () => cb([]),
  );
}

export async function respondToRequest(
  familyId: string,
  requestId: string,
  approvedMinutes: number | null,
): Promise<void> {
  const status = approvedMinutes === null ? 'denied' : 'approved';
  const update: Record<string, unknown> = { status, respondedAt: serverTimestamp() };
  if (approvedMinutes !== null) update.approvedMinutes = approvedMinutes;
  await updateDoc(doc(db, 'families', familyId, 'requests', requestId), update);
}

// ── family ──────────────────────────────────────────────────────────────────

function snapToFamily(snap: QueryDocumentSnapshot<DocumentData> | DocumentData): Family | null {
  const data = 'data' in snap && typeof snap.data === 'function' ? snap.data() : (snap as DocumentData);
  const ownerUid = data?.ownerUid as string | undefined;
  if (!ownerUid) return null;
  const rawRoles = (data.roles as Record<string, string> | undefined) ?? {};
  const members: Record<string, FamilyRole> = {};
  for (const [uid, role] of Object.entries(rawRoles)) {
    members[uid] = role === ROLE_ADMIN ? 'ADMIN' : 'USER';
  }
  const devices = (data[FIELD_DEVICES] as string[] | undefined) ?? [];
  const id = 'id' in snap ? (snap.id as string) : '';
  return { id, ownerUid, members, deviceIds: devices };
}

/**
 * Creates families/{newId} with uid as the owner (the single main admin) and
 * sole member, and sets users/{uid}.familyId. Returns the new familyId.
 */
export async function createFamily(uid: string): Promise<string> {
  const newFamilyRef = doc(collection(db, 'families'));
  const userRef = doc(db, 'users', uid);
  const batch = writeBatch(db);
  batch.set(newFamilyRef, { ownerUid: uid, roles: { [uid]: ROLE_ADMIN }, [FIELD_DEVICES]: [] });
  batch.set(userRef, { familyId: newFamilyRef.id }, { merge: true });
  await batch.commit();
  return newFamilyRef.id;
}

export function subscribeFamily(familyId: string, cb: (family: Family | null) => void): Unsubscribe {
  return onSnapshot(
    familyRef(familyId),
    (snap) => cb(snap.exists() ? snapToFamily(snap) : null),
    () => cb(null),
  );
}

/**
 * Resolves each family member's Google account display name from
 * users/{uid}, for showing a real name in place of "Co-parent" in the member
 * list. Members who never signed in since this shipped are simply absent
 * from the map — callers fall back to the generic label.
 */
export function subscribeMemberDisplayNames(
  uids: string[],
  cb: (names: Record<string, string>) => void,
): Unsubscribe {
  if (uids.length === 0) {
    cb({});
    return () => {};
  }
  const q = query(collection(db, 'users'), where(documentId(), 'in', uids));
  return onSnapshot(
    q,
    (snap) => {
      const names: Record<string, string> = {};
      snap.docs.forEach((d) => {
        const name = d.data().displayName as string | undefined;
        if (name) names[d.id] = name;
      });
      cb(names);
    },
    () => cb({}),
  );
}

/** Admin-only: promote/demote a member. Rules forbid touching the owner. */
export async function setMemberRole(familyId: string, uid: string, role: FamilyRole): Promise<void> {
  await updateDoc(familyRef(familyId), { [`roles.${uid}`]: role === 'ADMIN' ? ROLE_ADMIN : ROLE_USER });
}

/** Admin-only: remove a member from the family (revokes their access). */
export async function removeMember(familyId: string, uid: string): Promise<void> {
  await updateDoc(familyRef(familyId), { [`roles.${uid}`]: deleteField() });
}

// ── devices / TV pairing ─────────────────────────────────────────────────────
// createPairing (createTvPairing callable) is TV-only — not ported.

/**
 * Watches families/{id}.devices and each device doc live — a one-shot read
 * would freeze lastSeen, making a healthy TV look "not responding" after
 * 15 minutes. Mirrors FirestoreRepository.pairedDevicesFlow (Kotlin).
 */
export function subscribePairedDevices(
  familyId: string,
  cb: (devices: PairedDevice[]) => void,
): Unsubscribe {
  let ids: string[] = [];
  const known = new Map<string, PairedDevice>();
  const deviceUnsubs = new Map<string, Unsubscribe>();
  const emit = () => {
    if (ids.every((id) => known.has(id))) cb(ids.map((id) => known.get(id)!));
  };

  const unsubFamily = onSnapshot(
    familyRef(familyId),
    (snap) => {
      ids = ((snap.data()?.[FIELD_DEVICES] as unknown[] | undefined) ?? []).filter(
        (id): id is string => typeof id === 'string',
      );
      for (const [id, unsub] of deviceUnsubs) {
        if (!ids.includes(id)) {
          unsub();
          deviceUnsubs.delete(id);
          known.delete(id);
        }
      }
      for (const id of ids) {
        if (deviceUnsubs.has(id)) continue;
        deviceUnsubs.set(
          id,
          onSnapshot(
            doc(db, 'devices', id),
            (deviceSnap) => {
              const data = deviceSnap.data();
              const name = typeof data?.[FIELD_DEVICE_NAME] === 'string' ? (data[FIELD_DEVICE_NAME] as string) : DEFAULT_DEVICE_NAME;
              known.set(id, { id, name, lastSeen: toDateOrNull(data?.[FIELD_LAST_SEEN]) });
              emit();
            },
            () => {
              known.set(id, { id, name: DEFAULT_DEVICE_NAME, lastSeen: null });
              emit();
            },
          ),
        );
      }
      emit();
    },
    () => cb([]),
  );

  return () => {
    unsubFamily();
    deviceUnsubs.forEach((u) => u());
  };
}

/**
 * Sets families/{id}/settings/timezone to this browser's zone if no parent
 * has yet — the TV measures "today" and allowed hours in the family zone,
 * not its own (which the child can change).
 */
export async function ensureFamilyTimezone(familyId: string, zone: string): Promise<void> {
  const ref = doc(db, 'families', familyId, 'settings', 'timezone');
  if (!(await getDoc(ref)).exists()) await setDoc(ref, { zone });
}

/**
 * Emits the family's IANA time zone (settings/timezone), or null if none is
 * set. The TV measures "today" in this zone, so every date the parent app
 * writes or compares (usage day, instant lock, allow-all-day, bonus) must
 * too — see useFamilyToday. On a listener error, keeps the last known zone.
 */
export function subscribeTimezone(familyId: string, cb: (zone: string | null) => void): Unsubscribe {
  let lastKnown: string | null = null;
  return onSnapshot(
    doc(db, 'families', familyId, 'settings', 'timezone'),
    (snap) => {
      const zone = snap.data()?.zone;
      lastKnown = typeof zone === 'string' && zone ? zone : null;
      cb(lastKnown);
    },
    () => cb(lastKnown),
  );
}

/** Renames a paired TV as shown on the pairing screen. */
export async function renameDevice(deviceId: string, name: string): Promise<void> {
  await setDoc(doc(db, 'devices', deviceId), { [FIELD_DEVICE_NAME]: name }, { merge: true });
}

/**
 * Removes deviceId from the family and deletes its device doc, in one batch:
 * if only the first write landed, the TV would keep its familyId pointer but
 * lose read access — unenforced while still looking paired. The TV falls
 * back to the pairing screen.
 */
export async function unpairDevice(familyId: string, deviceId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.update(familyRef(familyId), { [FIELD_DEVICES]: arrayRemove(deviceId) });
  batch.delete(doc(db, 'devices', deviceId));
  await batch.commit();
}

// ── Cloud Functions callables ────────────────────────────────────────────────

/** Cloud Function error codes we treat as "code invalid/expired/used". */
function isInvalidCodeError(e: unknown): boolean {
  return e instanceof FirebaseError && (e.code === 'functions/not-found' || e.code === 'functions/failed-precondition');
}

/** Admins only; the code is written server-side so /invites stays closed to clients. */
export async function generateInvite(familyId: string): Promise<string> {
  const call = httpsCallable<{ familyId: string }, { code?: string }>(functions, 'createFamilyInvite');
  const result = await call({ familyId });
  const code = result.data?.code;
  if (!code) throw new Error('Invite creation failed: no code returned.');
  return code;
}

/** Adds the caller to the family as a "user". Returns the joined familyId, or null if invalid/expired/used. */
export async function joinFamilyByInvite(code: string): Promise<string | null> {
  const call = httpsCallable<{ code: string }, { familyId?: string }>(functions, 'joinFamilyWithInvite');
  try {
    const result = await call({ code });
    return result.data?.familyId ?? null;
  } catch (e) {
    if (isInvalidCodeError(e)) return null;
    throw e;
  }
}

/**
 * The family OWNER claims a pairing code, binding the TV (one-TV-per-family
 * is enforced server-side) and deleting the pairing doc.
 */
export async function claimPairing(code: string, familyId: string): Promise<boolean> {
  const call = httpsCallable<{ code: string; familyId: string }, { success?: boolean }>(functions, 'claimTvPairing');
  try {
    const result = await call({ code, familyId });
    return result.data?.success ?? false;
  } catch (e) {
    if (isInvalidCodeError(e)) return false;
    throw e;
  }
}

/** Deletes the caller's account (and any family they own) server-side. Sign out locally afterwards. */
export async function deleteAccount(): Promise<void> {
  await httpsCallable(functions, 'deleteAccount')({});
}

/** Owner-only: deletes the family and all its data, for every member. */
export async function deleteFamily(familyId: string): Promise<void> {
  await httpsCallable<{ familyId: string }>(functions, 'deleteFamily')({ familyId });
}

// ── announcement ────────────────────────────────────────────────────────────

/**
 * config/announcement — a single doc edited by hand in the console (clients
 * can only read it). Emits null when the doc is missing, inactive, or lacks
 * an id/body, so a half-filled draft never shows up.
 */
export function subscribeAnnouncement(cb: (announcement: Announcement | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'config', 'announcement'),
    (snap) => {
      const data = snap.data();
      const id = data?.id;
      const body = data?.body;
      if (!data || data.active !== true || typeof id !== 'string' || !id || typeof body !== 'string' || !body) {
        cb(null);
        return;
      }
      cb({
        id,
        title: typeof data.title === 'string' ? data.title : '',
        body,
        ctaEmail: typeof data.ctaEmail === 'string' && data.ctaEmail ? data.ctaEmail : null,
        emailSubject: typeof data.emailSubject === 'string' && data.emailSubject ? data.emailSubject : null,
      });
    },
    () => cb(null),
  );
}
