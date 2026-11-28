import { afterEach, describe, expect, it, vi } from 'vitest';
import { isoDateDaysBefore, isoDateInZone, localIsoDate } from './localDate';

describe('localIsoDate', () => {
  afterEach(() => vi.useRealTimers());

  it('formats the local calendar day, zero-padded', () => {
    expect(localIsoDate(new Date(2026, 0, 5, 12, 0))).toBe('2026-01-05');
  });

  it('uses the local day just after local midnight (where the UTC day may still be yesterday)', () => {
    // 00:30 local on Oct 7. In any zone east of UTC, toISOString() would say Oct 6.
    expect(localIsoDate(new Date(2026, 9, 7, 0, 30))).toBe('2026-10-07');
  });

  it('defaults to now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 7, 1, 15));
    expect(localIsoDate()).toBe('2026-10-07');
  });
});

describe('isoDateInZone', () => {
  // 2026-11-28 23:30 UTC: already Nov 29 in Jerusalem (UTC+2), still Nov 28 in New York (UTC-5).
  const instant = new Date(Date.UTC(2026, 10, 28, 23, 30));

  it('gives the calendar day in the family zone, whatever zone the browser is in', () => {
    expect(isoDateInZone('Asia/Jerusalem', instant)).toBe('2026-11-29');
    expect(isoDateInZone('America/New_York', instant)).toBe('2026-11-28');
    expect(isoDateInZone('UTC', instant)).toBe('2026-11-28');
  });

  it('falls back to the browser-local date when the zone is unknown or missing', () => {
    expect(isoDateInZone(null, instant)).toBe(localIsoDate(instant));
    expect(isoDateInZone(undefined, instant)).toBe(localIsoDate(instant));
    expect(isoDateInZone('Not/AZone', instant)).toBe(localIsoDate(instant));
  });
});

describe('isoDateDaysBefore', () => {
  it('counts back across month and year boundaries', () => {
    expect(isoDateDaysBefore('2026-10-01', 0)).toBe('2026-10-01');
    expect(isoDateDaysBefore('2026-10-01', 1)).toBe('2026-09-30');
    expect(isoDateDaysBefore('2026-01-03', 6)).toBe('2025-12-28');
  });

  it('is unaffected by DST changes', () => {
    // Europe/US DST ends late Oct / early Nov; plain calendar maths must not skip or repeat a day.
    expect(isoDateDaysBefore('2026-11-02', 2)).toBe('2026-10-31');
  });
});
