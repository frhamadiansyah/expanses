import { formatMinor } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { dividendPayments, monthChip, nothingIn, type PaymentPayer, paymentPrefill, paymentsInMonth, prefillNote, type RecordedIncome } from './dividend-payments';

/*
 * Invented tickers and figures throughout (owner's rule: no real statement data in the repo). Today is 7 Dec 2026,
 * the day the mockup is drawn on, and the main case is the mockup's own: ABCD paid in April and owes a December one,
 * EFGH paid in July, IJKL went ex in November and nothing has been recorded since.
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
const recorded = [
  // Last year's, which teach each share its pay gap (16 and 15 days), its tax (10%) and where it lands.
  record('a25', 'abcd-broker', '2025-04-12', 600_000, 60_000),
  record('i25', 'ijkl-broker', '2025-11-27', 250_000, 25_000, 'rdn-ijkl'),
  // This year's: ABCD 17 days after its ex-date, EFGH 17 days after.
  record('a26', 'abcd-broker', '2026-04-14', 652_500, 65_250),
  record('e26', 'efgh-broker', '2026-07-22', 470_000, 47_000),
];
const holdingOf = (accountId: string) => (accountId === 'fund-x' ? { title: 'Fund X', currency: 'IDR' } : undefined);
const build = (o: { payers?: PaymentPayer[]; recorded?: RecordedIncome[]; today?: string } = {}) =>
  dividendPayments({ payers: o.payers ?? [abcd, efgh, ijkl], recorded: o.recorded ?? recorded, holdingOf, today: o.today ?? TODAY, baseCurrency: 'IDR', ratesToBase: {} });

describe('the year’s payments, as the mockup draws them', () => {
  it('lists every payment of the year oldest first: two received, one late, one expected', () => {
    const year = build();
    expect(year.year).toBe('2026');
    expect(year.rows.map((r) => [r.title, r.status, r.amountMinor])).toEqual([
      ['ABCD', 'received', 587_250],
      ['EFGH', 'received', 423_000],
      ['IJKL', 'late', 244_800],
      ['ABCD', 'expected', 180_000],
    ]);
    const [a, e, i, next] = year.rows;
    expect(a).toMatchObject({ paidOn: '2026-04-14', exDate: '2026-03-28', month: 3, recorded: { tradeId: 'a26', transactionId: 'tx-a26' } });
    expect(e).toMatchObject({ paidOn: '2026-07-22', exDate: '2026-07-05', month: 7 });
    // IJKL's usual gap is 15 days: expected by 28 Nov, passed by 7 Dec with nothing recorded.
    expect(i).toMatchObject({ exDate: '2026-11-13', expectedOn: '2026-11-28', paidOn: null, month: 11 });
    // ABCD's December one is last year's, a year on; its longest gap is 17 days, so it is expected on 5 Jan.
    expect(next).toMatchObject({ exDate: '2026-12-19', expectedOn: '2027-01-05', month: 12 });
  });

  it('counts received from what was recorded after tax, and still to come from the estimates not received', () => {
    const year = build();
    expect(year.receivedMinor).toBe(587_250 + 423_000);
    expect(year.toComeMinor).toBe(244_800 + 180_000);
    expect(year.receivedCount).toBe(2);
    expect(year.rows).toHaveLength(4);
  });

  it('draws each month’s bar from the rows: received solid, the rest still to come', () => {
    const { months } = build();
    expect(months).toHaveLength(12);
    expect(months[2]).toEqual({ month: 3, paidMinor: 587_250, toComeMinor: 0 });
    expect(months[6]).toEqual({ month: 7, paidMinor: 423_000, toComeMinor: 0 });
    expect(months[10]).toEqual({ month: 11, paidMinor: 0, toComeMinor: 244_800 });
    expect(months[11]).toEqual({ month: 12, paidMinor: 0, toComeMinor: 180_000 });
    expect(months[0]).toEqual({ month: 1, paidMinor: 0, toComeMinor: 0 });
  });

  it('ticks the late row once the dividend is recorded, with the real figure, and moves it out of still to come', () => {
    const year = build({ recorded: [...recorded, record('i26', 'ijkl-broker', TODAY, 272_000, 27_200)] });
    expect(year.rows[2]).toMatchObject({ title: 'IJKL', status: 'received', amountMinor: 244_800, paidOn: TODAY, exDate: '2026-11-13' });
    expect(year.receivedMinor).toBe(1_255_050);
    expect(year.toComeMinor).toBe(180_000);
    expect(year.receivedCount).toBe(3);
  });
});

describe('matching a recorded dividend to its expected payment', () => {
  it('takes the nearest expected payment within about two months of the ex-date', () => {
    // Recorded 70 days after the only ex-date: too far, so it is a row of its own and the payment stays owed.
    const late = share('mnop', [{ exDate: '2026-03-01', perShare: 100 }]);
    const year = build({ payers: [late], recorded: [record('m', 'mnop-broker', '2026-05-10', 100_000, 0)] });
    expect(year.rows.map((r) => [r.status, r.exDate, r.paidOn])).toEqual([
      ['late', '2026-03-01', null],
      ['received', null, '2026-05-10'],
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
      ['received', '2026-03-28', '2026-04-10', 3],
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

  it('keeps last year’s December dividend paid in January as a received row of this year, in its paid month', () => {
    const dec = share('yzab', [
      { exDate: '2025-06-10', perShare: 100 },
      { exDate: '2025-12-19', perShare: 100 },
      { exDate: '2026-06-10', perShare: 100 },
    ]);
    const year = build({ payers: [dec], recorded: [record('y1', 'yzab-broker', '2026-01-08', 100_000, 0), record('y2', 'yzab-broker', '2026-06-28', 100_000, 0)] });
    expect(year.rows.map((r) => [r.status, r.exDate, r.month])).toEqual([
      ['received', '2025-12-19', 1],
      ['received', '2026-06-10', 6],
      ['expected', '2026-12-19', 12],
    ]);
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

describe('a month tapped on the bars', () => {
  const year = build();

  it('lists only the payments that went ex in that month, with the month’s total', () => {
    const march = paymentsInMonth(year, 3);
    expect(march.rows.map((r) => r.title)).toEqual(['ABCD']);
    expect(march.totalMinor).toBe(587_250);
    expect(march.estimate).toBe(false);
    expect(monthChip(3, march, 'IDR')).toBe(`Mar · ${formatMinor(587_250, 'IDR')}`);
  });

  it('marks a total that holds an estimate with ~', () => {
    const december = paymentsInMonth(year, 12);
    expect(december.rows.map((r) => r.status)).toEqual(['expected']);
    expect(monthChip(12, december, 'IDR')).toBe(`Dec · ~${formatMinor(180_000, 'IDR')}`);
  });

  it('says so when the month has nothing', () => {
    const april = paymentsInMonth(year, 4);
    expect(april.rows).toEqual([]);
    expect(april.totalMinor).toBe(0);
    expect(nothingIn(4)).toBe('Nothing expected in April');
  });

  it('is the whole year with no month chosen', () => {
    expect(paymentsInMonth(year, null).rows).toHaveLength(4);
  });
});

describe('the Dividend form, filled in from an expected payment', () => {
  it('opens on today, the estimate before tax, the tax at the share’s usual rate, and where its last dividend went', () => {
    const late = build().rows[2]!;
    expect(paymentPrefill(late, TODAY)).toEqual({
      holdingId: 'ijkl-broker',
      initial: { kind: 'income', occurredOn: TODAY, gross: '272.000', tax: '27.200', cashAccountId: 'rdn-ijkl' },
    });
    expect(prefillNote(late)).toBe('Filled in from the expected payment, ex 13 Nov. Change what the bank actually paid.');
  });

  it('leaves the account to the form when no dividend of the share was recorded, and the tax at the last rate recorded on any share', () => {
    const fresh = share('ghij', [{ exDate: '2026-11-20', perShare: 100 }]);
    const row = build({ payers: [fresh, abcd], recorded }).rows.find((r) => r.title === 'GHIJ')!;
    expect(paymentPrefill(row, TODAY)).toEqual({ holdingId: 'ghij-broker', initial: { kind: 'income', occurredOn: TODAY, gross: '100.000', tax: '10.000' } });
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
