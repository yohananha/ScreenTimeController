/**
 * `YYYY-MM-DD` for [date] in the browser's LOCAL time zone. Only a fallback
 * for when the family zone isn't known yet: dates the TV compares against
 * (usage docs, instant lock, allow-all-day, bonus) must use [isoDateInZone]
 * with the family zone, because the TV measures "today" there, not in
 * whatever zone this browser happens to be in.
 *
 * Not `toISOString().slice(0, 10)`: that is the UTC date, which east of UTC
 * (e.g. Israel, UTC+2/+3) is still *yesterday* for the first hours after
 * local midnight.
 */
export function localIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * `YYYY-MM-DD` for [date] in the IANA time zone [zone] (the family's
 * `settings/timezone`). Falls back to the browser's local date when [zone]
 * is missing or not a zone this browser knows.
 */
export function isoDateInZone(zone: string | null | undefined, date: Date = new Date()): string {
  if (!zone) return localIsoDate(date);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
    const y = part('year');
    const m = part('month');
    const d = part('day');
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // RangeError: unknown time zone — fall through.
  }
  return localIsoDate(date);
}

/** The `YYYY-MM-DD` calendar date [days] days before [iso] (pure calendar arithmetic, no zone). */
export function isoDateDaysBefore(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}
