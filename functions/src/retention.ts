import { Timestamp } from "firebase-admin/firestore";
import { onDocumentCreated, FirestoreEvent, QueryDocumentSnapshot } from "firebase-functions/v2/firestore";
import { logger } from "firebase-functions";

/**
 * Server-side safety net for the 90-day retention (firestore.indexes.json TTL
 * policies on `expireAt`). Current clients stamp `expireAt` themselves; TV
 * builds before v0.1.22-beta and older mobile builds don't, and those docs
 * would otherwise be kept forever. Each trigger fills the field in once, on
 * create — merge writes from old clients never remove it afterwards.
 *
 * Mirrors functions/scripts/backfillExpireAt.js and RETENTION in
 * FirestoreRepository.kt / firestoreRepository.ts.
 */
export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** usage/{yyyy-MM-dd}: that date + 90 days (UTC midnight; hours don't matter here). */
export function usageExpiry(docId: string): Timestamp | null {
  if (!ISO_DATE_RE.test(docId)) return null;
  const day = Date.parse(`${docId}T00:00:00Z`);
  return Number.isNaN(day) ? null : Timestamp.fromMillis(day + RETENTION_MS);
}

/** requests/{id}, bonusLog/{id}: createdAt + 90 days, or now + 90 days if missing. */
export function createdAtExpiry(createdAt: unknown, now = Date.now()): Timestamp {
  const from = createdAt instanceof Timestamp ? createdAt.toMillis() : now;
  return Timestamp.fromMillis(from + RETENTION_MS);
}

type CreatedEvent = FirestoreEvent<QueryDocumentSnapshot | undefined, Record<string, string>>;

async function stamp(event: CreatedEvent, expiryFor: (snap: QueryDocumentSnapshot) => Timestamp | null) {
  const snap = event.data;
  if (!snap || snap.get("expireAt") != null) return;
  const expireAt = expiryFor(snap);
  if (!expireAt) return;
  try {
    await snap.ref.update({ expireAt });
    logger.info(`Stamped expireAt on ${snap.ref.path} (client didn't).`);
  } catch (e) {
    // Deleted in the meantime: nothing to keep, nothing to stamp.
    if ((e as { code?: number }).code === 5) return;
    throw e;
  }
}

export const stampUsageExpiry = onDocumentCreated("families/{familyId}/usage/{date}", (event) =>
  stamp(event, (snap) => usageExpiry(snap.id)),
);

export const stampRequestExpiry = onDocumentCreated("families/{familyId}/requests/{requestId}", (event) =>
  stamp(event, (snap) => createdAtExpiry(snap.get("createdAt"))),
);

export const stampBonusLogExpiry = onDocumentCreated("families/{familyId}/bonusLog/{id}", (event) =>
  stamp(event, (snap) => createdAtExpiry(snap.get("createdAt"))),
);
