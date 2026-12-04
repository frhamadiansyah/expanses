import { billWindow, parseMajor } from '@expanses/core';
import type { MonthlyBill } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { amountInput, fundPreviewMonthly, heroLineOf, owedNow, paidText, savedBillFundWords, sectionsOf, settledOf, skippedText, statusOf, sublineOf, summaryOf } from './bill-view';

const bill = (over: Partial<MonthlyBill>): MonthlyBill => ({
  id: over.name ?? 'x',
  name: 'x',
  categoryAccountId: 'c',
  moneyAccountId: 'm',
  amountMinor: 100,
  dayOfMonth: 1,
  payByDay: null,
  startsMonth: '2026-08',
  active: true,
  billMonth: '2026-09',
  window: billWindow('2026-09', 1, null),
  state: 'open',
  days: 5,
  paidOn: null,
  paidMinor: null,
  paidCurrency: null,
  chargedMinor: null,
  chargedCurrency: null,
  currency: null,
  repeat: 'monthly',
  repeatMonth: null,
  repeatEvery: null,
  paymentId: null,
  paidFromAccountId: null,
  estimateMinor: 100,
  payableMonths: ['2026-09'],
  pausedUntil: null,
  pauseFrom: '2026-09',
  ...over,
});

const rows = [
  bill({ name: 'Biznet', state: 'overdue', amountMinor: 450_000, estimateMinor: 450_000, billMonth: '2026-08' }),
  bill({ name: 'Tuition', state: 'dueSoon', amountMinor: 3_500_000, estimateMinor: 3_500_000 }),
  bill({ name: 'Telkomsel', state: 'open', amountMinor: null, estimateMinor: 290_000 }),
  bill({ name: 'PLN', state: 'upcoming', amountMinor: null, estimateMinor: 780_000 }),
  bill({ name: 'Rent', state: 'paid', amountMinor: 6_000_000, paidMinor: 6_000_000, paidOn: '2026-09-01' }),
  bill({ name: 'Gym', state: 'skipped', amountMinor: 350_000 }),
];

describe('the Recurring list', () => {
  it('groups what is still to pay by urgency', () => {
    expect(sectionsOf(rows).map((s) => [s.title, s.rows.map((r) => r.name)])).toEqual([
      ['Overdue', ['Biznet']],
      ['Due soon', ['Tuition', 'Telkomsel', 'PLN']],
    ]);
  });

  it('lists what is paid and skipped apart, in order', () => {
    expect(settledOf(rows)).toEqual([rows[4], rows[5]]);
    expect(settledOf(rows.slice(0, 4))).toEqual([]);
  });

  it('says under each amount how late, how soon, or which day', () => {
    expect(statusOf({ ...rows[0]!, days: 3 })).toEqual({ text: '3 days late', tone: 'alarm' });
    expect(statusOf({ ...rows[0]!, days: 1 })).toEqual({ text: '1 day late', tone: 'alarm' });
    expect(statusOf({ ...rows[1]!, days: 2 })).toEqual({ text: 'in 2 days', tone: 'warn' });
    expect(statusOf({ ...rows[1]!, days: 0 })).toEqual({ text: 'due today', tone: 'warn' });
    const later = billWindow('2026-09', 10, 20);
    expect(statusOf({ ...rows[2]!, window: later })).toEqual({ text: '20 Sep', tone: 'ink-3' });
    expect(statusOf({ ...rows[3]!, window: later })).toEqual({ text: 'Opens 10 Sep', tone: 'ink-3' });
    expect(statusOf({ ...rows[3]!, window: billWindow('2026-09', 20, null) })).toEqual({ text: '20 Sep', tone: 'ink-3' });
    expect(statusOf(rows[4]!)).toEqual({ text: 'Paid 1 Sep', tone: 'gain' });
    expect(statusOf(rows[5]!)).toEqual({ text: 'Skipped', tone: 'ink-3' });
  });

  it('adds up what is still to pay, saying when estimates are in it', () => {
    expect(summaryOf(rows, '2026-09-08')).toEqual({
      monthLabel: 'September',
      totalMinor: 450_000 + 3_500_000 + 290_000 + 780_000,
      approximate: true,
      variesText: '2 amounts vary',
      parts: [
        { key: 'overdue', label: 'Overdue', minor: 450_000, approximate: false },
        { key: 'dueSoon', label: 'Due soon', minor: 3_500_000 + 1_070_000, approximate: true },
      ],
      paidMinor: 6_000_000,
      monthTotalMinor: 450_000 + 3_500_000 + 290_000 + 780_000 + 6_000_000,
      allSettled: false,
      allPaused: false,
    });
    expect(summaryOf([rows[4]!], '2026-09-08')).toMatchObject({ totalMinor: 0, parts: [], allSettled: true, allPaused: false });
  });

  it('counts only paid money in the month, not skipped bills, and adds none when nothing is paid', () => {
    expect(summaryOf([rows[0]!, rows[5]!], '2026-09-08')).toMatchObject({ paidMinor: 0, monthTotalMinor: 450_000 });
    expect(summaryOf([rows[4]!], '2026-09-08')).toMatchObject({ paidMinor: 6_000_000, totalMinor: 0, monthTotalMinor: 6_000_000 });
  });

  it('leaves a paused bill out of what is still to pay, and says until when under its amount', () => {
    const paused = bill({ name: 'Gym', state: 'paused', amountMinor: 350_000, pausedUntil: '2027-01' });
    expect(summaryOf([...rows, paused], '2026-09-08').totalMinor).toBe(summaryOf(rows, '2026-09-08').totalMinor);
    expect(owedNow([...rows, paused])).toEqual(owedNow(rows));
    expect(sectionsOf([paused])).toEqual([]);
    expect(summaryOf([paused], '2026-09-08')).toMatchObject({ totalMinor: 0, allSettled: true, allPaused: true });
    expect(statusOf(paused)).toEqual({ text: 'until Jan 2027', tone: 'ink-3' });
  });

  it('owed now is what is out and unpaid', () => {
    expect(owedNow(rows)).toEqual({ minor: 450_000 + 3_500_000 + 290_000, approximate: true });
  });

  it('names an earlier month in the subline', () => {
    expect(sublineOf(rows[0]!, 'BCA Tahapan', '2026-09-08')).toBe('Aug bill · BCA Tahapan');
    expect(sublineOf(rows[1]!, 'BCA Tahapan', '2026-09-08')).toBe('BCA Tahapan');
  });

  it('writes a bill’s amount in the currency of the account that pays it', () => {
    expect(amountInput(1500, 'USD')).toBe('15.00');
    expect(parseMajor(amountInput(1500, 'USD'), 'USD')).toBe(1500);
    expect(parseMajor(amountInput(150_000, 'IDR'), 'IDR')).toBe(150_000);
    expect(amountInput(null, 'USD')).toBe('');
  });

  it('names the bills a payment recorded', () => {
    expect(paidText(['Internet'])).toBe('Paid Internet');
    expect(paidText(['Internet', 'Phone'])).toBe('Paid 2 bills');
  });

  it('a skip names its month when it is not this month', () => {
    expect(skippedText('Gym', '2026-09', '2026-09-08')).toBe('Skipped Gym this month');
    expect(skippedText('Gym', '2026-08', '2026-09-08')).toBe('Skipped Gym’s August bill');
    expect(skippedText('Gym', '2026-10', '2026-09-08')).toBe('Skipped Gym’s October bill');
  });
});

describe('heroLineOf', () => {
  const window = billWindow('2026-10', 28, 10);
  it('puts the status into the line: late words coloured, then the due date', () => {
    const line = heroLineOf(bill({ state: 'overdue', days: 18, window }), 'x');
    expect(line.lead).toBe('Overdue 18 days');
    expect(line.tone).toBe('alarm');
    expect(line.rest).toMatch(/^due \d+ \w{3} 20\d\d$/);
  });
  it('reads a bill not out yet as due, then when it opens', () => {
    const line = heroLineOf(bill({ state: 'upcoming', days: 3, window }), 'x');
    expect(line.lead).toBeNull();
    expect(line.rest).toMatch(/^Due \d+ \w{3} 20\d\d · opens \d+ \w{3}$/);
  });
  it('keeps the window line for an open bill', () => {
    expect(heroLineOf(bill({ state: 'open', window }), 'Out 28 Sep · pay by 10 Oct 2026')).toEqual({ lead: null, tone: 'ink-3', rest: 'Out 28 Sep · pay by 10 Oct 2026' });
  });
});

describe('fundPreviewMonthly', () => {
  // Mazda Service, 26 Nov 2026: every 6 months from October, due by the 1st.
  const base = { targetMinor: 5_000_000, today: '2026-11-26', repeat: 'months' as const, repeatMonth: 10, every: 6, dayOfMonth: 1, currency: 'IDR' };
  it('an every-few-months bill saves toward its next occurrence by its gap: April 2027, five months', () => {
    expect(fundPreviewMonthly(base)).toBe(1_000_000);
  });
  it('a yearly bill saves toward its month next year: October 2027, eleven months', () => {
    expect(fundPreviewMonthly({ ...base, repeat: 'yearly' })).toBe(Math.ceil(5_000_000 / 11));
  });
  it('an edited bill with the same schedule counts from its own first month', () => {
    // Every 5 months from a first month of December 2026: due in December, one month left.
    const saved = { repeat: 'months', repeatMonth: 10, repeatEvery: 5, dayOfMonth: 1, startsMonth: '2026-12' };
    expect(fundPreviewMonthly({ ...base, every: 5, saved })).toBe(5_000_000);
    // The gap changed: counted afresh, as the save will.
    expect(fundPreviewMonthly({ ...base, saved })).toBe(1_000_000);
  });
});

describe('savedBillFundWords (the Mac bill peek, owner 4 Dec 2026, 5A)', () => {
  // Invented: Home cover 1.200.000 a year, out 15 March, its fund in a savings account set up 3 December 2026.
  const home = { amountMinor: 1_200_000, repeat: 'yearly' as const, repeatMonth: 3, repeatEvery: null, dayOfMonth: 15, startsMonth: '2026-12' };

  it('None: paid whole in its month, on the Yearly budget', () => {
    expect(savedBillFundWords(home, null, 'IDR', '2026-12-03')).toEqual({ line: 'Paid whole in March · on the Yearly budget', reservedMinor: 0 });
  });

  it('a fund with 500.000 Reserved reads as its Settings: 233.334 a month until March, on the Monthly budget', () => {
    const fund = {
      baseMonthlyMinor: 233_334,
      startedMonth: '2026-12',
      custom: false,
      dueMonth: '2027-03',
      entries: [{ id: 'o', kind: 'opening' as const, month: null, amountMinor: 500_000, occurredOn: '2026-12-03' }],
    };
    expect(savedBillFundWords(home, fund, 'IDR', '2026-12-03')).toEqual({ line: '233.334 a month until March · on the Monthly budget', reservedMinor: 500_000 });
  });

  it('nothing for a bill every month', () => {
    expect(savedBillFundWords({ ...home, repeat: 'monthly', repeatMonth: null }, null, 'IDR', '2026-12-03')).toBeNull();
  });
});
