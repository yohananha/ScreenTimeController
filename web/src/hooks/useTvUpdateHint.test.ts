import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { compareVersions, useTvUpdateHint } from './useTvUpdateHint';

const KEY = 'tv_update_hint_seen_version';

describe('compareVersions', () => {
  it('compares numerically and ignores suffixes', () => {
    expect(compareVersions('0.1.32', '0.1.31')).toBeGreaterThan(0);
    expect(compareVersions('0.1.9', '0.1.10')).toBeLessThan(0);
    expect(compareVersions('0.2', '0.1.99')).toBeGreaterThan(0);
    expect(compareVersions('0.1.31-beta', '0.1.31')).toBe(0);
  });
});

describe('useTvUpdateHint', () => {
  beforeEach(() => localStorage.clear());

  it('stays quiet on a first visit and remembers the version', () => {
    const { result } = renderHook(() => useTvUpdateHint('0.1.31'));
    expect(result.current.version).toBeNull();
    expect(localStorage.getItem(KEY)).toBe('0.1.31');
  });

  it('shows once a newer TV version ships, until dismissed', () => {
    localStorage.setItem(KEY, '0.1.31');
    const { result } = renderHook(() => useTvUpdateHint('0.1.32'));
    expect(result.current.version).toBe('0.1.32');

    act(() => result.current.dismiss());
    expect(result.current.version).toBeNull();
    expect(localStorage.getItem(KEY)).toBe('0.1.32');
  });

  it('stays quiet for the same or an older version, or when unknown', () => {
    localStorage.setItem(KEY, '0.1.32');
    expect(renderHook(() => useTvUpdateHint('0.1.32')).result.current.version).toBeNull();
    expect(renderHook(() => useTvUpdateHint('0.1.31')).result.current.version).toBeNull();
    expect(renderHook(() => useTvUpdateHint(null)).result.current.version).toBeNull();
  });
});
