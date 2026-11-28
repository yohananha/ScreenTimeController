import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./app', () => ({ db: {}, functions: {} }));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: vi.fn((_db: unknown, ...path: string[]) => path.join('/')),
  setDoc: vi.fn(async () => undefined),
  deleteField: vi.fn(() => 'DELETE'),
  onSnapshot: vi.fn(),
}));

import { onSnapshot, setDoc } from 'firebase/firestore';
import {
  setAllowAllDay,
  setInstantLock,
  subscribeAllowAllDay,
  subscribeBonus,
  subscribeInstantLock,
  subscribeTimezone,
} from './firestoreRepository';

describe('instant lock (web ↔ TV contract)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('locking stamps the given family-zone date, which the TV requires', async () => {
    // The browser clock is deliberately irrelevant: the caller passes the family's today.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 6, 22, 0));
    await setInstantLock('fam', true, '2026-10-07');
    vi.useRealTimers();
    expect(setDoc).toHaveBeenCalledWith('families/fam/limits/instantLock', { locked: true, date: '2026-10-07' });
  });

  it('unlocking clears the date', async () => {
    await setInstantLock('fam', false, '2026-10-07');
    expect(setDoc).toHaveBeenCalledWith(
      'families/fam/limits/instantLock',
      { locked: false, date: 'DELETE' },
      { merge: true },
    );
  });

  it('only a lock dated today reads as active', () => {
    const cb = vi.fn();
    subscribeInstantLock('fam', '2026-10-07', cb);
    const onNext = vi.mocked(onSnapshot).mock.calls[0]![1] as unknown as (snap: { data: () => unknown }) => void;
    onNext({ data: () => ({ locked: true, date: '2026-10-07' }) });
    onNext({ data: () => ({ locked: true }) });
    onNext({ data: () => ({ locked: true, date: '2026-10-06' }) });
    expect(cb.mock.calls.map((c) => c[0])).toEqual([true, false, false]);
  });
});

describe('allow all day (web ↔ TV contract)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('clearing deletes both date and indefinite, so an every-day allow set on mobile really ends', async () => {
    await setAllowAllDay('fam', null);
    expect(setDoc).toHaveBeenCalledWith(
      'families/fam/limits/allDay',
      { date: 'DELETE', indefinite: 'DELETE' },
      { merge: true },
    );
  });

  it('allowing today writes the date and turns indefinite off', async () => {
    await setAllowAllDay('fam', '2026-10-07');
    expect(setDoc).toHaveBeenCalledWith('families/fam/limits/allDay', { date: '2026-10-07', indefinite: false });
  });

  it('emits date and indefinite', () => {
    const cb = vi.fn();
    subscribeAllowAllDay('fam', cb);
    const onNext = vi.mocked(onSnapshot).mock.calls[0]![1] as unknown as (snap: { data: () => unknown }) => void;
    onNext({ data: () => ({ date: '2026-10-07' }) });
    onNext({ data: () => ({ date: '2026-10-01', indefinite: true }) });
    onNext({ data: () => undefined });
    expect(cb.mock.calls.map((c) => c[0])).toEqual([
      { date: '2026-10-07', indefinite: false },
      { date: '2026-10-01', indefinite: true },
      { date: null, indefinite: false },
    ]);
  });
});

describe('bonus (web ↔ TV contract)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('only a bonus dated the family-zone today counts', () => {
    const cb = vi.fn();
    subscribeBonus('fam', '2026-10-07', cb);
    const onNext = vi.mocked(onSnapshot).mock.calls[0]![1] as unknown as (snap: { data: () => unknown }) => void;
    onNext({ data: () => ({ date: '2026-10-07', extraMinutes: 15 }) });
    onNext({ data: () => ({ date: '2026-10-06', extraMinutes: 15 }) });
    onNext({ data: () => undefined });
    expect(cb.mock.calls.map((c) => c[0])).toEqual([15, 0, 0]);
  });
});

describe('subscribeTimezone', () => {
  beforeEach(() => vi.clearAllMocks());

  it('emits the zone, null when unset, and keeps the last zone on error', () => {
    const cb = vi.fn();
    subscribeTimezone('fam', cb);
    const [, onNext, onError] = vi.mocked(onSnapshot).mock.calls[0]! as unknown as [
      unknown,
      (snap: { data: () => unknown }) => void,
      () => void,
    ];
    onNext({ data: () => ({ zone: 'Asia/Jerusalem' }) });
    onError();
    onNext({ data: () => undefined });
    onNext({ data: () => ({ zone: '' }) });
    expect(cb.mock.calls.map((c) => c[0])).toEqual(['Asia/Jerusalem', 'Asia/Jerusalem', null, null]);
  });
});

describe('secureSixDigits', () => {
  it('returns 6 digits from crypto.getRandomValues, never Math.random', async () => {
    const { secureSixDigits } = await import('./firestoreRepository');
    const mathRandom = vi.spyOn(Math, 'random');
    for (let i = 0; i < 200; i++) expect(secureSixDigits()).toMatch(/^\d{6}$/);
    expect(mathRandom).not.toHaveBeenCalled();
  });
});
