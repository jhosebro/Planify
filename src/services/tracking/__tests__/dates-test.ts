import { toLocalDateString, fromLocalDateString, learnDurationDays, isDueForRestock, nextPayday, lastPayday, averageGapDays } from '../trackingService';
import type { TrackingItem } from '../trackingService';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

describe('tracking local dates', () => {
  it('formats the local calendar day, not the UTC one', () => {
    expect(toLocalDateString(new Date(2026, 11, 11, 23, 30))).toBe('2026-12-11');
    expect(toLocalDateString(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('round-trips a stored DATE', () => {
    expect(toLocalDateString(fromLocalDateString('2026-03-09'))).toBe('2026-03-09');
  });
});

describe('learnDurationDays', () => {
  const today = new Date(2026, 11, 11);
  it('uses the real gap when there is no average yet', () => {
    expect(learnDurationDays(new Date(2026, 11, 1), undefined, today)).toBe(10);
  });
  it('blends the real gap with the previous average', () => {
    expect(learnDurationDays(new Date(2026, 11, 1), 20, today)).toBe(15);
  });
  it('keeps the average on a same-day re-purchase or with no last date', () => {
    expect(learnDurationDays(today, 20, today)).toBe(20);
    expect(learnDurationDays(undefined, 7, today)).toBe(7);
  });
});

describe('isDueForRestock', () => {
  const base = { needsToBuy: false, nextPurchaseDate: new Date(2026, 11, 10) } as TrackingItem;
  const now = new Date(2026, 11, 11);
  it('flags a due item untouched since it became due', () => {
    expect(isDueForRestock({ ...base, updatedAt: new Date(2026, 11, 1) }, now)).toBe(true);
  });
  it('respects a manual uncheck after the due date', () => {
    expect(isDueForRestock({ ...base, updatedAt: new Date(2026, 11, 10, 9) }, now)).toBe(false);
  });
  it('ignores items not yet due', () => {
    expect(isDueForRestock({ ...base, updatedAt: new Date(2026, 11, 1) }, new Date(2026, 11, 9))).toBe(false);
  });
});

describe('pay schedule', () => {
  const day = (m: number, d: number) => toLocalDateString(new Date(2026, m, d));
  it('monthly on the 30th, clamped to February end', () => {
    const s = { frequency: 'monthly' as const, day: 30 };
    expect(toLocalDateString(nextPayday(s, new Date(2026, 11, 11, 15)))).toBe(day(11, 30));
    expect(toLocalDateString(nextPayday(s, new Date(2026, 11, 30)))).toBe('2027-01-30');
    expect(toLocalDateString(nextPayday(s, new Date(2027, 1, 10)))).toBe('2027-02-28');
    expect(toLocalDateString(lastPayday(s, new Date(2026, 11, 11)))).toBe(day(10, 30));
    expect(toLocalDateString(lastPayday(s, new Date(2026, 11, 30, 8)))).toBe(day(11, 30));
  });
  it('biweekly on the 15th and 30th', () => {
    const s = { frequency: 'biweekly' as const, day: 15 };
    expect(toLocalDateString(nextPayday(s, new Date(2026, 11, 11)))).toBe(day(11, 15));
    expect(toLocalDateString(lastPayday(s, new Date(2026, 11, 11)))).toBe(day(10, 30));
  });
  it('weekly on Friday', () => {
    const s = { frequency: 'weekly' as const, day: 5 };
    // 2026-12-11 is a Friday
    expect(toLocalDateString(nextPayday(s, new Date(2026, 11, 11)))).toBe(day(11, 18));
    expect(toLocalDateString(lastPayday(s, new Date(2026, 11, 11)))).toBe(day(11, 11));
  });
});

describe('isDueForRestock with a pay schedule (paid the 30th)', () => {
  const s = { frequency: 'monthly' as const, day: 30 };
  const now = new Date(2026, 11, 11);
  const item = (next: Date, updatedAt: Date) => ({ needsToBuy: false, nextPurchaseDate: next, updatedAt } as TrackingItem);
  it('flags what runs out before the next payday', () => {
    expect(isDueForRestock(item(new Date(2026, 11, 25), new Date(2026, 10, 20)), now, s)).toBe(true);
  });
  it('leaves what lasts past the next payday', () => {
    expect(isDueForRestock(item(new Date(2027, 0, 5), new Date(2026, 10, 20)), now, s)).toBe(false);
  });
  it('respects a purchase or uncheck made in this pay period', () => {
    expect(isDueForRestock(item(new Date(2026, 11, 25), new Date(2026, 11, 5)), now, s)).toBe(false);
  });
  it('without a schedule only flags what already ran out', () => {
    expect(isDueForRestock(item(new Date(2026, 11, 25), new Date(2026, 10, 20)), now, null)).toBe(false);
  });
});

describe('averageGapDays', () => {
  it('averages gaps between distinct purchase days', () => {
    expect(averageGapDays([new Date(2026, 10, 1, 20), new Date(2026, 10, 11), new Date(2026, 10, 11, 9), new Date(2026, 10, 21)])).toBe(10);
  });
  it('needs two distinct days', () => {
    expect(averageGapDays([new Date(2026, 10, 1), new Date(2026, 10, 1, 18)])).toBeUndefined();
  });
});
