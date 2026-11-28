import { useEffect, useState } from 'react';
import * as repo from '../firebase/firestoreRepository';
import { isoDateInZone } from '../models/localDate';

const TICK_MS = 60_000;

/** The family's IANA time zone (settings/timezone), or null until known / if unset. */
export function useFamilyZone(familyId: string | null): string | null {
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => {
    setZone(null);
    if (!familyId) return;
    return repo.subscribeTimezone(familyId, setZone);
  }, [familyId]);
  return zone;
}

/**
 * Today's `YYYY-MM-DD` in the family's time zone — the "today" the TV
 * enforces against. Use it for every date the parent app writes or compares
 * (today's usage doc, instant lock, allow-all-day, bonus), never the
 * browser's own date: a parent in another zone (travelling, or a co-parent
 * abroad) would otherwise stamp a date the TV treats as yesterday or
 * tomorrow and silently ignores.
 *
 * Re-checked every minute so the value rolls over at the family's midnight.
 * Until the zone has loaded it falls back to the browser's date, which is
 * what AppShell seeds an unset family zone from anyway.
 */
export function useFamilyToday(familyId: string | null): string {
  const zone = useFamilyZone(familyId);
  const [today, setToday] = useState(() => isoDateInZone(zone));

  useEffect(() => {
    const update = () => setToday(isoDateInZone(zone));
    update();
    const id = setInterval(update, TICK_MS);
    return () => clearInterval(id);
  }, [zone]);

  return today;
}
