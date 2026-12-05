import type { ExpenseTemplateRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { asideLineWords, billLineEdit, billLineSaved } from './bill-line-form';

/* T4 (owner, 5 Dec 2026): the bill's own values, saved on the bill. Invented bills. */

const bill = (over: Partial<ExpenseTemplateRow>): ExpenseTemplateRow => ({
  id: 'b1',
  name: 'Car tax',
  categoryAccountId: 'cat',
  moneyAccountId: 'bank',
  amountMinor: 2_400_000,
  dayOfMonth: 10,
  active: true,
  payByDay: null,
  startsMonth: '2026-09',
  currency: null,
  repeat: 'yearly',
  repeatMonth: 9,
  repeatEvery: null,
  ...over,
});

describe('the T4 sheet', () => {
  it('saves nothing when nothing changed', () => {
    const car = bill({});
    expect(billLineSaved(car, billLineEdit(car, String), 2_400_000, 'savings')).toBeNull();
  });

  it('a new amount for a bill saving up keeps its repeat and sends its fund to be worked out again', () => {
    const car = bill({});
    expect(billLineSaved(car, billLineEdit(car, String), 2_600_000, 'savings')).toEqual({
      id: 'b1',
      name: 'Car tax',
      categoryAccountId: 'cat',
      moneyAccountId: 'bank',
      amountMinor: 2_600_000,
      dayOfMonth: 10,
      payByDay: null,
      repeat: 'yearly',
      repeatMonth: 9,
      repeatEvery: null,
      repeatSide: null,
      fund: { accountId: 'savings', monthlyMinor: null },
    });
  });

  it('twice a year from March is the Yearly budget’s; every 3 months the Monthly budget’s (P4)', () => {
    const car = bill({});
    expect(billLineSaved(car, { ...billLineEdit(car, String), every: 't-2', month: 3 }, 2_400_000, 'savings')).toMatchObject({ repeat: 'months', repeatMonth: 3, repeatEvery: 6, repeatSide: null });
    expect(billLineSaved(car, { ...billLineEdit(car, String), every: 'm-3', month: 3 }, 2_400_000, 'savings')).toMatchObject({ repeat: 'months', repeatEvery: 3, repeatSide: 'monthly' });
    // Every bill set before reads as times a year where it fits.
    expect(billLineEdit(bill({ repeat: 'months', repeatEvery: 6 }), String).every).toBe('t-2');
    expect(billLineEdit(bill({ repeat: 'months', repeatEvery: 5 }), String).every).toBe('months');
  });

  it('refuses a bill saving up with no amount', () => {
    const car = bill({});
    expect(() => billLineSaved(car, { ...billLineEdit(car, String), amount: '' }, null, 'savings')).toThrow('A sinking fund needs a fixed amount');
  });

  it('a monthly bill moves its pay-by day when it has one, else the day it comes out; never its repeat', () => {
    const net = bill({ name: 'Internet', repeat: 'monthly', repeatMonth: null, amountMinor: 400_000, dayOfMonth: 5, payByDay: 20 });
    expect(billLineEdit(net, String).day).toBe(20);
    expect(billLineSaved(net, { ...billLineEdit(net, String), day: 22 }, 400_000, null)).toEqual({ id: 'b1', name: 'Internet', categoryAccountId: 'cat', moneyAccountId: 'bank', amountMinor: 400_000, dayOfMonth: 5, payByDay: 22 });
    const power = bill({ repeat: 'monthly', repeatMonth: null, dayOfMonth: 22 });
    expect(billLineSaved(power, { ...billLineEdit(power, String), day: 25 }, 2_400_000, null)).toMatchObject({ dayOfMonth: 25, payByDay: null });
  });
});

describe('the grey line of a bill saving up (review fix 2)', () => {
  it('says the fund’s own month by the plan, never what this month carries from months not put by', () => {
    // 2.400.000 by September, 200.000 a month; three months begun, one put by: Spending carries 400.000, the line 200.000.
    const fund = { planSavedMinor: 600_000, closedMinor: 400_000, targetMinor: 2_400_000, dueMonth: '2027-09', accountName: 'City Savings' };
    expect(asideLineWords(fund, (minor) => minor.toLocaleString('de-DE'))).toBe('200.000 a month until September · into City Savings');
  });
});
