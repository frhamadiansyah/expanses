import type { ExpenseTemplateRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { billLineEdit, billLineSaved } from './bill-line-form';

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
      fund: { accountId: 'savings', monthlyMinor: null },
    });
  });

  it('every 6 months from March', () => {
    const car = bill({});
    const saved = billLineSaved(car, { ...billLineEdit(car, String), every: 'months-6', month: 3 }, 2_400_000, 'savings');
    expect(saved).toMatchObject({ repeat: 'months', repeatMonth: 3, repeatEvery: 6 });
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
