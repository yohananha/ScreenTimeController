import { useEffect, useState } from 'react';
import * as repo from '../firebase/firestoreRepository';
import type { UsageSnapshot } from '../models/UsageSnapshot';
import { isoDateDaysBefore } from '../models/localDate';
import { useFamilyToday } from './useFamilyToday';

export function useHistory(familyId: string | null) {
  const [snapshots, setSnapshots] = useState<UsageSnapshot[]>([]);
  // The last 7 days as the TV counts them (family zone), ending today.
  const today = useFamilyToday(familyId);

  useEffect(() => {
    if (!familyId) {
      setSnapshots([]);
      return;
    }
    const byDate = new Map<string, UsageSnapshot>();
    const dates = Array.from({ length: 7 }, (_, i) => isoDateDaysBefore(today, i));
    const unsubs = dates.map((date) =>
      repo.subscribeUsage(familyId, date, (snap) => {
        byDate.set(date, snap);
        setSnapshots(dates.map((d) => byDate.get(d)).filter((s): s is UsageSnapshot => s !== undefined).sort((a, b) => (a.date < b.date ? 1 : -1)));
      }),
    );
    return () => unsubs.forEach((u) => u());
  }, [familyId, today]);

  return snapshots;
}
