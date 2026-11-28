import { useCallback, useEffect, useState } from 'react';
import * as repo from '../firebase/firestoreRepository';
import { describeFunctionsError } from '../i18n/functionsErrors';
import type { AppLimit } from '../models/Limits';
import { DEFAULT_OVERALL_MINUTES } from '../models/Limits';
import type { InstalledApp } from '../models/InstalledApp';
import type { LockoutMode, LockoutSettings } from '../models/LockoutSettings';
import { defaultLockoutSettings } from '../models/LockoutSettings';
import type { TimeFrameSchedule } from '../models/TimeFrameSchedule';
import { DEFAULT_TIME_FRAME_SCHEDULE } from '../models/TimeFrameSchedule';
import { totalMillis } from '../models/UsageSnapshot';
import { useFamilyToday } from './useFamilyToday';

export interface LimitsUiState {
  limits: AppLimit[];
  overallDailyMinutes: number;
  /** Extra minutes granted for today only; 0 when none. */
  bonusMinutes: number;
  availableApps: InstalledApp[];
  lockout: LockoutSettings;
  timeFrame: TimeFrameSchedule;
  allowAllDayActive: boolean;
  /** "Keep allowing every day" is on (set from the mobile app; web shows it as Allow mode). */
  allowAllDayIndefinite: boolean;
  instantLocked: boolean;
  usagePerApp: Record<string, number>;
  totalUsageMillis: number;
}

const initialState: LimitsUiState = {
  limits: [],
  overallDailyMinutes: DEFAULT_OVERALL_MINUTES,
  bonusMinutes: 0,
  availableApps: [],
  lockout: defaultLockoutSettings(),
  timeFrame: DEFAULT_TIME_FRAME_SCHEDULE,
  allowAllDayActive: false,
  allowAllDayIndefinite: false,
  instantLocked: false,
  usagePerApp: {},
  totalUsageMillis: 0,
};

export function useLimits(familyId: string | null) {
  const [state, setState] = useState<LimitsUiState>(initialState);
  const [writeError, setWriteError] = useState<string | null>(null);
  // The family-zone date the TV enforces against (not this browser's date).
  const today = useFamilyToday(familyId);

  useEffect(() => {
    if (!familyId) {
      setState(initialState);
      return;
    }
    const partial: Partial<LimitsUiState> = {};
    const commit = () => setState((prev) => ({ ...prev, ...partial }));
    const unsubs = [
      repo.subscribePerAppLimits(familyId, (perApp) => {
        partial.limits = Object.values(perApp).sort((a, b) => a.packageName.localeCompare(b.packageName));
        commit();
      }),
      repo.subscribeOverallLimit(familyId, (minutes) => {
        partial.overallDailyMinutes = minutes;
        commit();
      }),
      repo.subscribeInstalledApps(familyId, (apps) => {
        partial.availableApps = apps;
        commit();
      }),
      repo.subscribeLockout(familyId, (lockout) => {
        partial.lockout = lockout;
        commit();
      }),
      repo.subscribeTimeFrame(familyId, (timeFrame) => {
        partial.timeFrame = timeFrame;
        commit();
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, [familyId]);

  // Everything that depends on which day "today" is. Re-subscribed when the
  // family's date rolls over (or its zone loads/changes), so the screen
  // follows the TV's day instead of the one it was opened on.
  useEffect(() => {
    if (!familyId) return;
    const partial: Partial<LimitsUiState> = {};
    const commit = () => setState((prev) => ({ ...prev, ...partial }));
    const unsubs = [
      repo.subscribeBonus(familyId, today, (minutes) => {
        partial.bonusMinutes = minutes;
        commit();
      }),
      repo.subscribeAllowAllDay(familyId, ({ date, indefinite }) => {
        // Same test the TV applies (EnforcementPolicy rule 2).
        partial.allowAllDayActive = indefinite || date === today;
        partial.allowAllDayIndefinite = indefinite;
        commit();
      }),
      repo.subscribeInstantLock(familyId, today, (locked) => {
        partial.instantLocked = locked;
        commit();
      }),
      repo.subscribeUsage(familyId, today, (usage) => {
        partial.usagePerApp = usage.perAppMillis;
        partial.totalUsageMillis = totalMillis(usage);
        commit();
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, [familyId, today]);

  const write = useCallback(
    (fn: () => Promise<void>) => {
      fn().catch((e: unknown) => setWriteError(describeFunctionsError(e)));
    },
    [],
  );

  const clearWriteError = useCallback(() => setWriteError(null), []);

  const setLimit = useCallback(
    (packageName: string, minutes: number) => familyId && write(() => repo.setLimit(familyId, packageName, minutes)),
    [familyId, write],
  );
  const removeLimit = useCallback(
    (packageName: string) => familyId && write(() => repo.removeLimit(familyId, packageName)),
    [familyId, write],
  );
  const setOverallLimit = useCallback(
    (minutes: number) => familyId && write(() => repo.setOverallLimit(familyId, minutes)),
    [familyId, write],
  );
  const addBonus = useCallback(
    (minutes: number) => familyId && write(() => repo.addBonus(familyId, minutes, today)),
    [familyId, today, write],
  );
  const setLockoutConfig = useCallback(
    (durationMinutes: number, mode: LockoutMode) =>
      familyId && write(() => repo.setLockoutConfig(familyId, durationMinutes, mode)),
    [familyId, write],
  );
  const unlockNow = useCallback(() => familyId && write(() => repo.clearLockout(familyId)), [familyId, write]);

  // Compound writes: selecting a mode clears the others, same order as LimitsViewModel.kt.
  const selectInstantLock = useCallback(
    () =>
      familyId &&
      write(async () => {
        await repo.setAllowAllDay(familyId, null);
        await repo.setInstantLock(familyId, true, today);
      }),
    [familyId, today, write],
  );
  const selectAllowAllDay = useCallback(
    () =>
      familyId &&
      write(async () => {
        await repo.setInstantLock(familyId, false, today);
        await repo.setAllowAllDay(familyId, today);
      }),
    [familyId, today, write],
  );
  /**
   * "Keep allowing every day" while in Allow mode. Always (re)stamps today's
   * date too, so switching it off stays in Allow mode for the rest of today
   * rather than dropping straight back to limits. Mirrors
   * LimitsViewModel.setAllowAllDayIndefinite (Kotlin).
   */
  const setAllowAllDayIndefinite = useCallback(
    (indefinite: boolean) => familyId && write(() => repo.setAllowAllDay(familyId, today, indefinite)),
    [familyId, today, write],
  );
  const selectDefaultLimits = useCallback(
    () =>
      familyId &&
      write(async () => {
        await repo.setInstantLock(familyId, false, today);
        await repo.setAllowAllDay(familyId, null);
      }),
    [familyId, today, write],
  );

  return {
    state,
    writeError,
    clearWriteError,
    setLimit,
    removeLimit,
    setOverallLimit,
    addBonus,
    setLockoutConfig,
    unlockNow,
    selectInstantLock,
    selectAllowAllDay,
    setAllowAllDayIndefinite,
    selectDefaultLimits,
  };
}
