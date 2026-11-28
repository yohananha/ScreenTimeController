import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLimits } from './useLimits';
import * as repo from '../firebase/firestoreRepository';
import type { AllowAllDayState } from '../firebase/firestoreRepository';

vi.mock('../firebase/firestoreRepository');

const noop = () => {};

describe('useLimits — allow all day / every day', () => {
  let emitAllDay: (s: AllowAllDayState) => void = noop;

  beforeEach(() => {
    vi.resetAllMocks();
    // Every subscription returns an unsubscribe; the family zone pins "today".
    for (const fn of [
      'subscribePerAppLimits',
      'subscribeOverallLimit',
      'subscribeInstalledApps',
      'subscribeLockout',
      'subscribeTimeFrame',
      'subscribeBonus',
      'subscribeInstantLock',
      'subscribeUsage',
    ] as const) {
      vi.mocked(repo[fn]).mockReturnValue(noop);
    }
    vi.mocked(repo.subscribeTimezone).mockImplementation((_id, cb) => {
      cb('UTC');
      return noop;
    });
    vi.mocked(repo.subscribeAllowAllDay).mockImplementation((_id, cb) => {
      emitAllDay = cb;
      return noop;
    });
    vi.mocked(repo.setAllowAllDay).mockResolvedValue();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 28, 12, 0)));
  });

  it('treats "every day" as Allow mode even with an old date, like the TV does', () => {
    const { result } = renderHook(() => useLimits('fam'));

    act(() => emitAllDay({ date: '2026-11-01', indefinite: true }));
    expect(result.current.state.allowAllDayActive).toBe(true);
    expect(result.current.state.allowAllDayIndefinite).toBe(true);

    act(() => emitAllDay({ date: '2026-11-01', indefinite: false }));
    expect(result.current.state.allowAllDayActive).toBe(false);

    act(() => emitAllDay({ date: '2026-11-28', indefinite: false }));
    expect(result.current.state.allowAllDayActive).toBe(true);
    expect(result.current.state.allowAllDayIndefinite).toBe(false);
  });

  it('toggling "every day" re-stamps today, so turning it off stays in Allow for today', () => {
    const { result } = renderHook(() => useLimits('fam'));

    act(() => {
      result.current.setAllowAllDayIndefinite(true);
    });
    expect(repo.setAllowAllDay).toHaveBeenLastCalledWith('fam', '2026-11-28', true);

    act(() => {
      result.current.setAllowAllDayIndefinite(false);
    });
    expect(repo.setAllowAllDay).toHaveBeenLastCalledWith('fam', '2026-11-28', false);
  });
});
