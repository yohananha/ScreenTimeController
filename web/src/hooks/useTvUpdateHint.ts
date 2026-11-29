import { useCallback, useState } from 'react';

/* global __TV_VERSION__ */

const SEEN_KEY = 'tv_update_hint_seen_version';

/** Numeric compare of dotted versions ("0.1.31" < "0.1.32"); suffixes like "-beta" are ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => (v.split('-')[0] ?? v).split('.').map((n) => parseInt(n, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function writeSeen(version: string) {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch {
    // Storage blocked (private mode etc.): the hint may show again next visit.
  }
}

/**
 * The TV version to tell this parent about, or null. The TV app only updates
 * when someone opens it and installs the update, so when a web deploy carries
 * a newer TV version than this browser last acknowledged, show a one-time hint.
 * A browser seeing the app for the first time records the version silently:
 * someone who just set up has the latest TV build.
 */
export function useTvUpdateHint(current: string | null = __TV_VERSION__) {
  const [seen, setSeen] = useState<string | null>(() => {
    const stored = readSeen();
    if (stored === null && current) writeSeen(current);
    return stored ?? current;
  });

  const dismiss = useCallback(() => {
    if (!current) return;
    writeSeen(current);
    setSeen(current);
  }, [current]);

  const version = current && seen && compareVersions(current, seen) > 0 ? current : null;
  return { version, dismiss };
}
