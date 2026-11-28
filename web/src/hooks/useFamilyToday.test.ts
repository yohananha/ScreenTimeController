import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFamilyToday } from './useFamilyToday';
import * as repo from '../firebase/firestoreRepository';
import { localIsoDate } from '../models/localDate';

vi.mock('../firebase/firestoreRepository');

describe('useFamilyToday', () => {
  let emitZone: (zone: string | null) => void = () => {};

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.mocked(repo.subscribeTimezone).mockImplementation((_familyId, cb) => {
      emitZone = cb;
      return () => {};
    });
  });
  afterEach(() => vi.useRealTimers());

  it('uses the family zone, not the browser zone', () => {
    // 23:30 UTC on Nov 28 is already Nov 29 in Jerusalem.
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 28, 23, 30)));
    const { result } = renderHook(() => useFamilyToday('fam'));
    expect(repo.subscribeTimezone).toHaveBeenCalledWith('fam', expect.any(Function));

    act(() => emitZone('Asia/Jerusalem'));
    expect(result.current).toBe('2026-11-29');

    act(() => emitZone('America/New_York'));
    expect(result.current).toBe('2026-11-28');
  });

  it('falls back to the browser date until a zone is known', () => {
    const now = new Date(Date.UTC(2026, 10, 28, 12, 0));
    vi.setSystemTime(now);
    const { result } = renderHook(() => useFamilyToday('fam'));
    expect(result.current).toBe(localIsoDate(now));
    act(() => emitZone(null));
    expect(result.current).toBe(localIsoDate(now));
  });

  it("rolls over at the family's midnight without a new snapshot", () => {
    // 21:59 UTC = 23:59 in Jerusalem (UTC+2 in November).
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 28, 21, 59)));
    const { result } = renderHook(() => useFamilyToday('fam'));
    act(() => emitZone('Asia/Jerusalem'));
    expect(result.current).toBe('2026-11-28');

    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).toBe('2026-11-29');
  });

  it('does not subscribe without a family', () => {
    renderHook(() => useFamilyToday(null));
    expect(repo.subscribeTimezone).not.toHaveBeenCalled();
  });
});
