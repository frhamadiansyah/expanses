import { formatMinor } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { dividendPayments, monthLabel, monthTotal, type PaymentPayer, paymentLine, paymentPrefill, prefillNote, type RecordedIncome } from './dividend-payments';

/*
 * Invented tickers and figures throughout (owner's rule: no real statement data in the repo). Today is 7 Dec 2026,
 * the day the mockup is drawn on, and the main case is the mockup's own: ABCD paid in April and owes a December one,
 * EFGH paid in July, IJKL went ex in November and nothing has been recorded since; QRST is owed in December.
 */
const TODAY = '2026-12-07';
const SHARES = 1_000_000_000; // 1.000 shares, in micro-units

const share = (key: string, payments: { exDate: string; perShare: number }[], extra: Partial<PaymentPayer> = {}): PaymentPayer => ({
  key,
  title: key.toUpperCase(),
  currency: 'IDR',
  kind: 'dividend',
  accountIds: [`${key}-broker`],
  unitsMicro: SHARES,
  unitsOn: () => SHARES,
  payments,
  taxBps: null,
  ...extra,
});

const record = (id: string, accountId: string, occurredOn: string, grossMinor: number, taxMinor: number, cashAccountId: string | null = 'rdn'): RecordedIncome => ({
  id,
  accountId,
  occurredOn,
  grossMinor,
  taxMinor,
  cashAccountId,
  transactionId: `tx-${id}`,
});

const abcd = share('abcd', [
  { exDate: '2025-03-27', perShare: 600 },
  { exDate: '2025-12-19', perShare: 200 },
  { exDate: '2026-03-28', perShare: 652.5 },
]);
const efgh = share('efgh', [
  { exDate: '2025-07-04', perShare: 400 },
  { exDate: '2026-07-05', perShare: 470 },
]);
const ijkl = share('ijkl', [
  { exDate: '2025-11-12', perShare: 250 },
  { exDate: '2026-11-13', perShare: 272 },
]);
// Nothing recorded for it ever: four weeks' wait, taxed at the last rate recorded on any share.
const qrst = share('qrst', [
  { exDate: '2025-12-01', perShare: 100 },
  { exDate: '2026-11-30', perShare: 150 },
]);
const recorded = [
  // Last year's, which teach each share its pay gap, its tax (10%) and where it lands.
  record('a25', 'abcd-broker', '2025-04-12', 600_000, 60_000),
  record('i25', 'ijkl-broker', '2025-11-27', 250_000, 25_000, 'rdn-ijkl'),
  // Last December's ABCD, paid in January (18 days); this year's ABCD 17 days after its ex-date, EFGH 17 days after.
  record('a25b', 'abcd-broker', '2026-01-06', 200_000, 20_000),
  record('a26', 'abcd-broker', '2026-04-14', 652_500, 65_250),
  record('e26', 'efgh-broker', '2026-07-22', 470_000, 47_000),
];
const holdingOf = (accountId: string) => (accountId === 'fund-x' ? { title: 'Fund X', currency: 'IDR' } : undefined);
const build = (o: { payers?: PaymentPayer[]; recorded?: RecordedIncome[]; today?: string } = {}) =>
  dividendPayments({ payers: o.payers ?? [abcd, efgh, ijkl, qrst], recorded: o.recorded ?? recorded, holdingOf, today: o.today ?? TODAY, baseCurrency: 'IDR', ratesToBase: {} });

describe('the year’s payments, by the month the money arrives (owner, 7 Dec 2026)', () => {
  it('lists every payment arriving this year, oldest first: three received, one late, one expected', () => {
    const year = build();
    expect(year.year).toBe('2026');
    expect(year.rows.map((r) => [r.title, r.status, r.month, r.amountMinor])).toEqual([
      ['ABCD', 'received', 1, 180_000],
      ['ABCD', 'received', 4, 587_250],
      ['EFGH', 'received', 7, 423_000],
      ['IJKL', 'late', 11, 244_800],
      ['QRST', 'expected', 12, 135_000],
    ]);
    expect(year.rows[1]).toMatchObject({ paidOn: '2026-04-14', exDate: '2026-03-28', recorded: { tradeId: 'a26', transactionId: 'tx-a26' } });
    // IJKL's usual gap is 15 days: expected by 28 Nov, passed by 7 Dec with nothing recorded.
    expect(year.rows[3]).toMatchObject({ exDate: '2026-11-13', expectedOn: '2026-11-28', paidOn: null });
    // QRST has never been recorded: four weeks after 30 Nov.
    expect(year.rows[4]).toMatchObject({ exDate: '2026-11-30', expectedOn: '2026-12-28' });
  });

  it('leaves a payment arriving next year to next year’s list', () => {
    // ABCD's December one (last year's, a year on) goes ex 19 Dec and, at its longest gap of 18 days, lands 6 Jan 2027.
    expect(build().rows.some((r) => r.exDate === '2026-12-19')).toBe(false);
  });

  it('counts received from what was recorded after tax, and still to come from the estimates not received', () => {
    const year = build();
    expect(year.receivedMinor).toBe(180_000 + 587_250 + 423_000);
    expect(year.toComeMinor).toBe(244_800 + 135_000);
    expect(year.receivedCount).toBe(3);
    expect(year.rows).toHaveLength(5);
  });

  it('gives all twelve months their payments, total, payers, and whether an estimate is in it', () => {
    const { months } = build();
    expect(months).toHaveLength(12);
    expect(months[0]).toMatchObject({ month: 1, paidMinor: 180_000, toComeMinor: 0, totalMinor: 180_000, estimate: false, titles: ['ABCD'] });
    expect(months[3]).toMatchObject({ month: 4, paidMinor: 587_250, totalMinor: 587_250, estimate: false });
    expect(months[3]!.rows.map((r) => r.title)).toEqual(['ABCD']);
    expect(months[10]).toMatchObject({ month: 11, paidMinor: 0, toComeMinor: 244_800, totalMinor: 244_800, estimate: true, titles: ['IJKL'] });
    expect(months[11]).toMatchObject({ month: 12, toComeMinor: 135_000, estimate: true, titles: ['QRST'] });
    expect(months[1]).toEqual({ month: 2, paidMinor: 0, toComeMinor: 0, totalMinor: 0, estimate: false, titles: [], rows: [] });
  });

  it('names each payer once in a month, in the order they pay', () => {
    const two = share('wxyz', [{ exDate: '2026-03-01', perShare: 10 }, { exDate: '2026-03-10', perShare: 10 }]);
    const year = build({ payers: [two, ijkl], recorded: [record('w1', 'wxyz-broker', '2026-03-20', 10_000, 0), record('w2', 'wxyz-broker', '2026-03-25', 10_000, 0), record('i1', 'ijkl-broker', '2026-03-22', 5_000, 0)] });
    expect(year.months[2]!.titles).toEqual(['WXYZ', 'IJKL']);
  });

  it('ticks the late row once the dividend is recorded, with the real figure, and moves it to the month it was paid', () => {
    const year = build({ recorded: [...recorded, record('i26', 'ijkl-broker', TODAY, 272_000, 27_200)] });
    expect(year.rows.find((r) => r.title === 'IJKL')).toMatchObject({ status: 'received', amountMinor: 244_800, paidOn: TODAY, month: 12 });
    expect(year.receivedMinor).toBe(1_190_250 + 244_800);
    expect(year.toComeMinor).toBe(135_000);
    expect(year.receivedCount).toBe(4);
  });
});

describe('matching a recorded dividend to its expected payment', () => {
  it('ticks a late payment recorded however late: the 100-day case', () => {
    // Gone ex 100 days before today, nothing recorded, so late; recorded today from its row, it is received.
    const slow = share('mnop', [{ exDate: '2026-08-29', perShare: 100 }]);
    expect(build({ payers: [slow], recorded: [] }).rows.map((r) => r.status)).toEqual(['late']);
    const year = build({ payers: [slow], recorded: [record('m', 'mnop-broker', TODAY, 100_000, 0)] });
    expect(year.rows.map((r) => [r.status, r.exDate, r.paidOn, r.month])).toEqual([['received', '2026-08-29', TODAY, 12]]);
    expect(year.toComeMinor).toBe(0);
  });

  it('never takes a payment past a nearer one still unrecorded', () => {
    const two = share('mnop', [
      { exDate: '2026-06-01', perShare: 100 },
      { exDate: '2026-09-01', perShare: 100 },
    ]);
    const year = build({ payers: [two], recorded: [record('m', 'mnop-broker', TODAY, 100_000, 0)] });
    expect(year.rows.map((r) => [r.status, r.exDate])).toEqual([
      ['late', '2026-06-01'],
      ['received', '2026-09-01'],
    ]);
  });

  it('ticks a late payment rather than one not yet gone ex', () => {
    // Seen on 1 Oct: one gone ex 100 days before, late; the next goes ex in two weeks, nearer, but has not gone ex.
    const both = share('mnop', [
      { exDate: '2026-06-23', perShare: 100 },
      { exDate: '2026-10-15', perShare: 100 },
    ]);
    const year = build({ payers: [both], recorded: [record('m', 'mnop-broker', '2026-10-01', 100_000, 0)], today: '2026-10-01' });
    expect(year.rows.find((r) => r.status === 'received')).toMatchObject({ exDate: '2026-06-23' });
    expect(year.rows.find((r) => r.exDate === '2026-10-15')).toMatchObject({ status: 'expected' });
  });

  it('takes a payment going ex within about two months when none has gone ex: a coupon recorded early', () => {
    const early = share('mnop', [{ exDate: '2026-05-20', perShare: 100 }]);
    const year = build({ payers: [early], recorded: [record('m', 'mnop-broker', '2026-05-18', 100_000, 0)] });
    expect(year.rows.map((r) => [r.status, r.exDate])).toEqual([['received', '2026-05-20']]);
  });

  it('keeps a dividend recorded long before any payment goes ex as a row of its own', () => {
    const later = share('mnop', [{ exDate: '2026-09-01', perShare: 100 }]);
    const year = build({ payers: [later], recorded: [record('m', 'mnop-broker', '2026-05-10', 100_000, 0)] });
    expect(year.rows.map((r) => [r.status, r.month, r.paidOn])).toEqual([
      ['received', 5, '2026-05-10'],
      ['late', 9, null],
    ]);
  });

  it('prefers a payment already gone ex over a nearer one still to go ex: a dividend is paid after its ex-date', () => {
    const monthly = share('qrst', [
      { exDate: '2026-03-01', perShare: 10 },
      { exDate: '2026-04-01', perShare: 10 },
    ]);
    const year = build({ payers: [monthly], recorded: [record('q', 'qrst-broker', '2026-03-20', 10_000, 0)] });
    expect(year.rows.find((r) => r.status === 'received')).toMatchObject({ exDate: '2026-03-01', month: 3 });
  });

  it('matches each expected payment once: a second recording near the same one is its own row', () => {
    const once = share('uvwx', [{ exDate: '2026-03-28', perShare: 100 }]);
    const year = build({ payers: [once], recorded: [record('u1', 'uvwx-broker', '2026-04-10', 100_000, 0), record('u2', 'uvwx-broker', '2026-04-14', 100_000, 0)] });
    expect(year.rows.map((r) => [r.status, r.exDate, r.paidOn, r.month])).toEqual([
      ['received', '2026-03-28', '2026-04-10', 4],
      ['received', null, '2026-04-14', 4],
    ]);
    expect(year.receivedMinor).toBe(200_000);
  });

  it('shows a dividend recorded on a holding with no expected payments as its own received row', () => {
    const year = build({ payers: [], recorded: [record('f', 'fund-x', '2026-06-30', 55_000, 5_000)] });
    expect(year.rows).toEqual([
      expect.objectContaining({ title: 'Fund X', status: 'received', kind: 'income', paidOn: '2026-06-30', exDate: null, month: 6, amountMinor: 50_000 }),
    ]);
    expect(year.receivedMinor).toBe(50_000);
  });

  it('shows last December’s dividend, never recorded, as late in January when its pay day fell this year', () => {
    const dec = share('yzab', [{ exDate: '2025-12-20', perShare: 100 }]);
    expect(build({ payers: [dec], recorded: [] }).rows.map((r) => [r.status, r.expectedOn, r.month])).toEqual([['late', '2026-01-17', 1]]);
  });

  it('leaves out a payment from before the shares were held', () => {
    const bought = share('cdef', [{ exDate: '2026-02-01', perShare: 100 }], { unitsOn: (date) => (date < '2026-05-01' ? 0 : SHARES) });
    expect(build({ payers: [bought], recorded: [] }).rows).toEqual([]);
  });
});

describe('late: the usual gap after the ex-date has passed with nothing recorded', () => {
  it('waits four weeks for a share with no payment recorded before', () => {
    const fresh = share('ghij', [
      { exDate: '2026-11-01', perShare: 100 },
      { exDate: '2026-11-20', perShare: 100 },
    ]);
    const year = build({ payers: [fresh], recorded: [] });
    expect(year.rows.map((r) => [r.exDate, r.expectedOn, r.status])).toEqual([
      ['2026-11-01', '2026-11-29', 'late'],
      ['2026-11-20', '2026-12-18', 'expected'],
    ]);
  });

  it('learns its wait only from payments recorded within about two months, so one very late record does not stretch it', () => {
    const once = share('stuv', [
      { exDate: '2026-01-10', perShare: 100 },
      { exDate: '2026-11-20', perShare: 100 },
    ]);
    const year = build({ payers: [once], recorded: [record('s', 'stuv-broker', '2026-05-01', 100_000, 0)] });
    expect(year.rows.find((r) => r.exDate === '2026-11-20')).toMatchObject({ expectedOn: '2026-12-18', status: 'expected' });
  });

  it('waits the longest gap the share has taken before, so a normal wait never shows late', () => {
    const slow = share('klmn', [
      { exDate: '2025-05-01', perShare: 100 },
      { exDate: '2025-10-01', perShare: 100 },
      { exDate: '2026-05-01', perShare: 100 },
      { exDate: '2026-11-10', perShare: 100 },
    ]);
    // 10 days, 30 days and 11 days: the longest, 30, is the wait.
    const year = build({
      payers: [slow],
      recorded: [record('k1', 'klmn-broker', '2025-05-11', 100_000, 0), record('k2', 'klmn-broker', '2025-10-31', 100_000, 0), record('k3', 'klmn-broker', '2026-05-12', 100_000, 0)],
    });
    expect(year.rows.find((r) => r.exDate === '2026-11-10')).toMatchObject({ expectedOn: '2026-12-10', status: 'expected' });
  });

  it('expects a bond’s coupon on its day, late the day after, at the tax its terms withhold', () => {
    const bond = share('ori', [
      { exDate: '2026-12-05', perShare: 0.005 },
      { exDate: '2026-12-07', perShare: 0.005 },
    ], { kind: 'coupon', title: 'Retail bond', accountIds: ['ori'], unitsMicro: 10_000_000 * 1_000_000, unitsOn: () => 10_000_000 * 1_000_000, taxBps: 1_000 });
    const year = build({ payers: [bond], recorded: [] });
    expect(year.rows.map((r) => [r.kind, r.expectedOn, r.status, r.amountMinor])).toEqual([
      ['coupon', '2026-12-05', 'late', 45_000],
      ['coupon', '2026-12-07', 'expected', 45_000],
    ]);
  });
});

describe('the words on the page', () => {
  const year = build();

  it('says when each payment came or should come, never its ex-date', () => {
    expect(year.rows.map(paymentLine)).toEqual(['Paid 6 Jan', 'Paid 14 Apr', 'Paid 22 Jul', 'Expected 28 Nov', 'Expected ~ 28 Dec']);
  });

  it('writes a month’s total with ~ when an estimate is in it, and Rp 0 for a month with nothing', () => {
    expect(monthTotal(year.months[3]!, 'IDR')).toBe(formatMinor(587_250, 'IDR'));
    expect(monthTotal(year.months[11]!, 'IDR')).toBe(`~${formatMinor(135_000, 'IDR')}`);
    expect(monthTotal(year.months[1]!, 'IDR')).toBe(formatMinor(0, 'IDR'));
  });

  it('names a month row for a screen reader: month, total, payers, and that it opens', () => {
    expect(monthLabel(year.months[3]!, 'IDR')).toBe(`April, ${formatMinor(587_250, 'IDR')}, ABCD, opens payments`);
    expect(monthLabel(year.months[1]!, 'IDR')).toBe(`February, ${formatMinor(0, 'IDR')}`);
  });
});

describe('the Dividend form, filled in from an expected payment', () => {
  it('opens on the day it was expected, the estimate before tax, the tax at the share’s usual rate, and where its last dividend went', () => {
    const late = build().rows[3]!;
    expect(late.expectedOn! < TODAY).toBe(true);
    expect(paymentPrefill(late, TODAY)).toEqual({
      holdingId: 'ijkl-broker',
      initial: { kind: 'income', occurredOn: late.expectedOn, gross: '272.000', tax: '27.200', cashAccountId: 'rdn-ijkl' },
    });
    expect(prefillNote(late)).toBe('Filled in from the expected payment, ex 13 Nov. Change what the bank actually paid.');
  });

  it('leaves the account to the form when no dividend of the share was recorded, and the tax at the last rate recorded on any share', () => {
    const fresh = share('ghij', [{ exDate: '2026-11-20', perShare: 100 }]);
    const row = build({ payers: [fresh, abcd], recorded }).rows.find((r) => r.title === 'GHIJ')!;
    expect(paymentPrefill(row, TODAY)).toEqual({ holdingId: 'ghij-broker', initial: { kind: 'income', occurredOn: TODAY, gross: '100.000', tax: '10.000' } });
  });

  it('opens on today for a payment expected later than today', () => {
    const ahead = { ...build().rows[3]!, expectedOn: '2099-01-01' };
    expect(paymentPrefill(ahead, TODAY)?.initial.occurredOn).toBe(TODAY);
  });

  it('has nothing to fill for a payment already received', () => {
    expect(paymentPrefill(build().rows[0]!, TODAY)).toBeNull();
  });

  it('names a coupon’s day rather than an ex-date', () => {
    const bond = share('ori', [{ exDate: '2026-12-05', perShare: 0.005 }], { kind: 'coupon', title: 'Retail bond', accountIds: ['ori'], unitsMicro: 1_000_000_000_000, unitsOn: () => 1_000_000_000_000, taxBps: 1_000 });
    const row = build({ payers: [bond], recorded: [] }).rows[0]!;
    expect(prefillNote(row)).toBe('Filled in from the expected coupon, due 5 Dec. Change what the bank actually paid.');
    expect(paymentPrefill(row, TODAY)?.initial).toMatchObject({ gross: '5.000', tax: '500' });
  });
});
