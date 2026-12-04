import { parseMajor, parsePercentBp } from '@expanses/core';
import type { BudgetRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { withAmounts } from './test-rows';
import { monthPeriod } from '@expanses/core';
import {
  type BillForSuggestion,
  billSuggestionsOf,
  type CapForm,
  lineFigures,
  openForm,
  openingOf,
  openLine,
  repeatWords,
  savedOf,
  setFund,
  setOpening,
  shownOpening,
  setStartsIn,
  setUnit,
  switchMode,
  switchMonth,
  takesFund,
  takeBill,
  typeFigure,
} from './cap-sheet-state';

const base = { basis: 'take-home' as const, label: 'take-home', minor: 10_000_000 };

// Food: 30% of a Rp 10.000.000 take-home, Rp 3.000.000 a month; with `month`, this month asks for that instead.
const shareRow = (month?: number): BudgetRow => withAmounts({
  id: 'b-food',
  categoryAccountId: 'food',
  planMinor: 3_000_000,
  amountMinor: month ?? 3_000_000,
  overridden: month !== undefined,
  frequency: 'monthly',
  amountAsSetMinor: 3_000_000,
  everyWeeks: null,
  startsOn: null,
  share: { basis: 'take-home', bp: 3000 },
});

// The field always reads as what is shown: a % while the plan is a % and Just this month is off, else Rp.
const fieldMatchesMode = (form: CapForm) => {
  if (form.mode === 'share' && !form.thisMonthOnly) expect(() => parsePercentBp(form.amount)).not.toThrow();
  else expect(() => parseMajor(form.amount, 'IDR')).not.toThrow();
};

describe('Just this month on a % budget', () => {
  it('leaves the plan a % when Just this month is turned off, on a budget opened with a month of its own', () => {
    const row = shareRow(4_000_000);
    const opened = openForm(row, 'IDR');
    expect(opened).toMatchObject({ thisMonthOnly: true, amount: '4.000.000', mode: 'share' });
    const off = switchMonth(opened, false, row, base, 'IDR');
    expect(off).toMatchObject({ thisMonthOnly: false, amount: '30', mode: 'share' });
    fieldMatchesMode(off);
    expect(savedOf(off, base, 'IDR')).toEqual({ kind: 'plan', amount: { id: 'b-food', copiedFromTemplateId: null, amountMinor: 3_000_000, frequency: 'monthly', share: { basis: 'take-home', bp: 3000 } } });
  });

  it('shows the month’s figure when turned on and the plan’s % when turned off again, so ✓ saves what was stored', () => {
    const row = shareRow();
    const on = switchMonth(openForm(row, 'IDR'), true, row, base, 'IDR');
    expect(on).toMatchObject({ thisMonthOnly: true, amount: '3.000.000', mode: 'share' });
    fieldMatchesMode(on);
    expect(savedOf(on, base, 'IDR')).toEqual({ kind: 'month', amountMinor: 3_000_000 });
    const off = switchMonth(on, false, row, base, 'IDR');
    expect(off).toMatchObject({ thisMonthOnly: false, amount: '30', mode: 'share' });
    expect(savedOf(off, base, 'IDR')).toEqual({ kind: 'plan', amount: { id: 'b-food', copiedFromTemplateId: null, amountMinor: 3_000_000, frequency: 'monthly', share: { basis: 'take-home', bp: 3000 } } });
  });

  it('turns a typed % into its month’s figure, and back to that % when the month’s figure was not changed', () => {
    const row = shareRow();
    const typed = typeFigure(openForm(row, 'IDR'), '25');
    const on = switchMonth(typed, true, row, base, 'IDR');
    expect(on).toMatchObject({ amount: '2.500.000', mode: 'share' });
    expect(switchMonth(on, false, row, base, 'IDR')).toMatchObject({ amount: '25', mode: 'share' });
  });

  it('carries a month’s figure typed while it was on back to the plan as its %', () => {
    const row = shareRow();
    const on = typeFigure(switchMonth(typeFigure(openForm(row, 'IDR'), '25'), true, row, base, 'IDR'), '2.000.000');
    const off = switchMonth(on, false, row, base, 'IDR');
    expect(off).toMatchObject({ amount: '20', mode: 'share' });
    fieldMatchesMode(off);
  });
});

describe('Amount ↔ % on the sheet', () => {
  it('gives back the figure exactly when switched back without typing', () => {
    const amount = typeFigure(openForm(undefined, 'IDR'), '1.234.567');
    const share = switchMode(amount, 'share', base, 'IDR');
    expect(share.amount).toBe('12,35');
    expect(switchMode(share, 'amount', base, 'IDR')).toMatchObject({ amount: '1.234.567', mode: 'amount', frequency: 'monthly' });
  });

  it('gives back the figure in its unit, and a % exactly too', () => {
    const quarterly = { ...typeFigure(openForm(undefined, 'IDR'), '3.600.000'), frequency: 'months-3' as const };
    expect(switchMode(switchMode(quarterly, 'share', base, 'IDR'), 'amount', base, 'IDR')).toMatchObject({ amount: '3.600.000', frequency: 'months-3' });
    const share = openForm(shareRow(), 'IDR');
    const odd = typeFigure(share, '12,34');
    expect(switchMode(switchMode(odd, 'amount', base, 'IDR'), 'share', base, 'IDR').amount).toBe('12,34');
  });

  it('converts afresh once something was typed after the switch', () => {
    const share = switchMode(typeFigure(openForm(undefined, 'IDR'), '1.234.567'), 'share', base, 'IDR');
    expect(switchMode(typeFigure(share, '15'), 'amount', base, 'IDR').amount).toBe('1.500.000');
  });
});

describe('a budget by days or weeks on the sheet (Budget C)', () => {
  const { amounts: _amounts, averageMinor: _average, ...plain } = shareRow();
  const weeks: BudgetRow = withAmounts({ ...plain, share: null, frequency: 'weekly', everyWeeks: 3, startsOn: '2026-11-03', amountAsSetMinor: 1_000_000, planMinor: 2_000_000, amountMinor: 2_000_000, overridden: false });

  it('opens on its gap and start, and saves them back', () => {
    const form = openForm(weeks, 'IDR', '2026-11-25');
    expect(form).toMatchObject({ amount: '1.000.000', frequency: 'weeks-3', startsOn: '2026-11-03' });
    expect(savedOf(form, base, 'IDR')).toEqual({ kind: 'plan', amount: { id: 'b-food', copiedFromTemplateId: null, amountMinor: 1_000_000, frequency: 'weekly', every: 3, startsOn: '2026-11-03' } });
  });

  it('a new budget every few weeks starts on the day the sheet opened; every week and a day keep no start', () => {
    const form = { ...typeFigure(openForm(undefined, 'IDR', '2026-11-25'), '100.000'), frequency: 'weeks-2' as const };
    const plain = { copiedFromTemplateId: null, amountMinor: 100_000 };
    expect(savedOf(form, base, 'IDR')).toEqual({ kind: 'plan', amount: { ...plain, frequency: 'weekly', every: 2, startsOn: '2026-11-25' } });
    expect(savedOf({ ...form, frequency: 'weekly' }, base, 'IDR')).toEqual({ kind: 'plan', amount: { ...plain, frequency: 'weekly', every: 1 } });
    expect(savedOf({ ...form, frequency: 'daily' }, base, 'IDR')).toEqual({ kind: 'plan', amount: { ...plain, frequency: 'daily' } });
  });
});

describe('an amount every few months (owner, 27 Nov 2026)', () => {
  const at = (month: string) => ({ month, calendar: { period: monthPeriod(month), bills: {} }, categoryId: 'club' });

  it('starts in the month on screen, is due in its months, and saves its Starts in', () => {
    const form = setUnit(typeFigure(openLine(undefined, 'IDR', '2026-11', '2026-11-25'), '1.500.000'), 'months-6');
    expect(form.startsIn).toBe('2026-11');
    const jan = setStartsIn(form, '2026-01');
    expect(savedOf(jan, base, 'IDR')).toEqual({ kind: 'plan', amount: { copiedFromTemplateId: null, amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2026-01', fund: null } });
    expect(lineFigures(jan, base, 'IDR', at('2026-11'))).toEqual({ monthMinor: 0, averageMinor: 250_000 });
    expect(lineFigures(jan, base, 'IDR', at('2027-01'))).toEqual({ monthMinor: 1_500_000, averageMinor: 250_000 });
    expect(savedOf(setUnit(jan, 'yearly'), base, 'IDR')).toMatchObject({ amount: { frequency: 'months', every: 12, startsIn: '2026-01' } });
  });

  it('keeps a Year from before amounts spread over the months until a month is chosen', () => {
    const kept = openLine({ id: 'a1', amountMinor: 1_200_000, share: null, frequency: 'months', every: 12, startsOn: null, startsIn: null, copiedFromTemplateId: null, fund: null }, 'IDR', '2026-11');
    expect(kept).toMatchObject({ frequency: 'yearly', spread: true });
    expect(savedOf(kept, base, 'IDR')).toMatchObject({ amount: { id: 'a1', every: 12, startsIn: null } });
    expect(lineFigures(kept, base, 'IDR', at('2026-11')).monthMinor).toBe(100_000);
    expect(savedOf(setStartsIn(kept, '2027-03'), base, 'IDR')).toMatchObject({ amount: { startsIn: '2027-03' } });
  });
});

describe('the category’s bills over the keyboard', () => {
  const bill = (patch: Partial<BillForSuggestion>): BillForSuggestion => ({
    id: 'futsal',
    name: 'Futsal',
    categoryAccountId: 'club',
    moneyAccountId: 'bank',
    amountMinor: 1_500_000,
    active: true,
    dayOfMonth: 8,
    startsMonth: '2026-01',
    currency: null,
    repeat: 'months',
    repeatMonth: 1,
    repeatEvery: 6,
    ...patch,
  });
  const bills = [
    bill({ id: 'swim', name: 'Swimming lessons', amountMinor: 250_000, repeat: 'monthly', repeatMonth: null, repeatEvery: null }),
    bill({}),
    bill({ id: 'power', name: 'Token', repeat: 'weeks', repeatEvery: 3, repeatMonth: null, startsMonth: '2026-11', dayOfMonth: 3 }),
    bill({ id: 'odd', name: 'Every 4 months', repeatEvery: 4 }),
    bill({ id: 'fees', name: 'Club fees', repeat: 'months', repeatEvery: 6, repeatMonth: 3, startsMonth: '2027-03' }),
    bill({ id: 'loose', name: 'Electricity', amountMinor: null }),
    bill({ id: 'usd', name: 'Online course', currency: 'USD' }),
    bill({ id: 'other', name: 'Groceries run', categoryAccountId: 'food' }),
  ];
  const currencyOf = () => 'IDR';

  it('offers each fixed bill of the category in the budget’s money with a repeat the Every list has', () => {
    const offered = billSuggestionsOf(bills, 'club', 'IDR', currencyOf, new Set(), '2026-11');
    expect(offered.map((s) => s.templateId)).toEqual(['swim', 'futsal', 'power', 'fees']);
    // Counted in the year on screen: March and September 2026, the months the bill falls in.
    expect(offered[3]).toMatchObject({ unit: 'months-6', startsIn: '2026-03' });
    expect(offered[1]).toMatchObject({ unit: 'months-6', startsIn: '2026-01' });
    expect(offered[2]).toMatchObject({ unit: 'weeks-3', startsOn: '2026-11-03' });
    expect(offered.map((s) => repeatWords(s.unit))).toEqual(['every month', 'every 6 months', 'every 3 weeks', 'every 6 months']);
  });

  it('copies the amount and the repeat, and is not offered again once copied', () => {
    const futsal = billSuggestionsOf(bills, 'club', 'IDR', currencyOf, new Set(), '2026-11')[1]!;
    const form = takeBill(openLine(undefined, 'IDR', '2026-11'), futsal, 'IDR');
    expect(form).toMatchObject({ amount: '1.500.000', frequency: 'months-6', startsIn: '2026-01', copiedFrom: 'futsal' });
    expect(savedOf(form, base, 'IDR')).toEqual({ kind: 'plan', amount: { copiedFromTemplateId: 'futsal', amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2026-01', fund: null } });
    expect(billSuggestionsOf(bills, 'club', 'IDR', currencyOf, new Set(['futsal']), '2026-11').map((s) => s.templateId)).toEqual(['swim', 'power', 'fees']);
  });
});

describe('a sinking fund on the sheet (owner, 27 Nov 2026, mockup "Sinking funds")', () => {
  it('is offered only for an amount every few months, and saved with it; None saves none', () => {
    const monthly = openLine(undefined, 'IDR', '2026-11');
    expect(takesFund(monthly)).toBe(false);
    const club = setStartsIn(setUnit(typeFigure(monthly, '1.500.000'), 'months-6'), '2027-01');
    expect(takesFund(club)).toBe(true);
    expect(savedOf(setFund(club, 'tagihan'), base, 'IDR')).toMatchObject({ kind: 'plan', amount: { fund: { accountId: 'tagihan' } } });
    expect(savedOf(setFund(setFund(club, 'tagihan'), null), base, 'IDR')).toMatchObject({ kind: 'plan', amount: { fund: null } });
    // Back to a month: no fund, whatever was picked.
    expect(takesFund(setUnit(setFund(club, 'tagihan'), 'monthly'))).toBe(false);
    expect(savedOf(setUnit(setFund(club, 'tagihan'), 'monthly'), base, 'IDR')).toMatchObject({ kind: 'plan', amount: { frequency: 'monthly' } });
  });
  it('opens on the stored fund', () => {
    const form = openLine({ id: 'a1', amountMinor: 1_500_000, share: null, frequency: 'months', every: 6, startsOn: null, startsIn: '2027-01', copiedFromTemplateId: null, fund: { accountId: 'tagihan', startedMonth: '2026-11', openingMinor: 0 } }, 'IDR', '2026-11');
    expect(form.fundAccountId).toBe('tagihan');
  });
});

describe('Already saved on a budget\'s sinking fund (owner, 3 Dec 2026, mockup "Sinking fund flow")', () => {
  // Health insurance: 1.200.000 a year, paid in March. Invented figures.
  const insurance = setStartsIn(setUnit(typeFigure(openLine(undefined, 'IDR', '2026-12'), '1.200.000'), 'yearly'), '2027-03');

  it('is saved with the fund; empty is nothing', () => {
    const kept = setFund(insurance, 'city');
    expect(savedOf(kept, base, 'IDR')).toMatchObject({ kind: 'plan', amount: { fund: { accountId: 'city', openingMinor: 0 } } });
    expect(savedOf(setOpening(kept, '500.000'), base, 'IDR')).toMatchObject({ kind: 'plan', amount: { fund: { accountId: 'city', openingMinor: 500_000 } } });
  });

  it('goes with None: the fund and what was already saved are cleared together', () => {
    const cleared = setFund(setOpening(setFund(insurance, 'city'), '500.000'), null);
    expect(cleared.fundOpening).toBe('');
    expect(savedOf(cleared, base, 'IDR')).toMatchObject({ kind: 'plan', amount: { fund: null } });
  });

  it('opens on the stored figure', () => {
    const form = openLine({ id: 'a1', amountMinor: 1_200_000, share: null, frequency: 'months', every: 12, startsOn: null, startsIn: '2027-03', copiedFromTemplateId: null, fund: { accountId: 'city', startedMonth: '2026-12', openingMinor: 500_000 } }, 'IDR', '2026-12');
    expect(form.fundOpening).toBe('500.000');
    expect(openingOf(form, 'IDR')).toBe(500_000);
  });

  it('shows what a bill\'s own fund saved until a figure is typed over it', () => {
    const copied = setFund(insurance, 'city');
    expect(shownOpening(copied, 400_000, 'IDR')).toBe('400.000');
    expect(shownOpening(setOpening(copied, '300.000'), 400_000, 'IDR')).toBe('300.000');
    expect(shownOpening(setOpening(copied, ''), 400_000, 'IDR')).toBe('');
    expect(shownOpening(copied, null, 'IDR')).toBe('');
  });

  it('refuses a figure it cannot read, in words', () => {
    expect(() => openingOf({ fundOpening: 'abc' }, 'IDR')).toThrow('Already saved cannot be read');
  });
});
