import { describe, expect, it } from 'vitest';
import { accountLetters, billFundWords, fundAccountHeld, fundAccountName, fundBarParts, fundLineWords, fundProgressWords, fundSheetLine, fundStartsWords } from './fund-words';

/* A sinking fund's words (owner, 27 Nov 2026, mockup "Sinking funds"). Invented figures. */
describe('a fund in words', () => {
  it('says the first round while it needs more, else the steady figure and the month it is paid in', () => {
    expect(fundLineWords({ kind: 'catch-up', monthlyMinor: 750_000, untilMonth: '2027-01', thenMinor: 250_000 }, 'IDR')).toBe('750.000 a month until January, then 250.000 a month');
    expect(fundLineWords({ kind: 'steady', monthlyMinor: 250_000, dueMonth: '2027-07' }, 'IDR')).toBe('250.000 a month · paid in July');
    expect(billFundWords(375_000, '2027-06', 'IDR')).toBe('375.000 a month · paid in June');
  });
  it('says what is saved of what, the monthly figure on a bill page, and the month', () => {
    expect(fundProgressWords(750_000, 1_500_000, '2027-01', 'IDR')).toBe('750.000 of 1.500.000 · paid in January');
    expect(fundProgressWords(1_875_000, 4_500_000, '2027-06', 'IDR', 375_000)).toBe('1.875.000 of 4.500.000 · 375.000 a month · paid in June');
  });
  it('draws the bar: green saved, red missing beside it, never past the whole', () => {
    expect(fundBarParts(500_000, 250_000, 1_500_000)).toEqual({ saved: 1 / 3, missing: 1 / 6 });
    expect(fundBarParts(0, 0, 0)).toEqual({ saved: 0, missing: 0 });
    expect(fundBarParts(1_500_000, 900_000, 1_500_000)).toEqual({ saved: 1, missing: 0 });
  });
  it('marks an account by its letters', () => {
    expect(accountLetters('BCA Tahapan')).toBe('BCA');
    expect(accountLetters('Tabungan Tagihan')).toBe('TT');
    expect(accountLetters('Jenius')).toBe('J');
  });
  it("names a partner's own account Private account, an id it cannot look up Another account, and only a held one opens", () => {
    const accounts = [{ id: 'acc-1', name: 'Tabungan Tagihan' }];
    expect(fundAccountName(accounts, 'acc-1')).toBe('Tabungan Tagihan');
    expect(fundAccountName(accounts, 'private:member-x')).toBe('Private account');
    expect(fundAccountName(accounts, 'acc-gone')).toBe('Another account');
    expect(fundAccountHeld(accounts, 'acc-1')).toBe(true);
    expect(fundAccountHeld(accounts, null)).toBe(true);
    expect(fundAccountHeld(accounts, 'private:member-x')).toBe(false);
    expect(fundAccountHeld(accounts, 'acc-gone')).toBe(false);
  });
});

/* Option 1 for the empty fund (owner, 3 Dec 2026, mockup "Sinking fund flow"): Health insurance 1.200.000 a year. */
describe('a fund that has reserved nothing yet', () => {
  it('says when it starts in place of an empty bar', () => {
    expect(fundStartsWords('2026-12-25', 400_000, '2027-03', 'IDR')).toBe('Starts 25 Dec · 400.000 a month · paid in March');
  });
  it('puts the start before the grey line on the sheet, and nothing once it holds money', () => {
    const line = { kind: 'catch-up' as const, monthlyMinor: 400_000, untilMonth: '2027-03', thenMinor: 100_000 };
    expect(fundSheetLine(line, 'IDR', '2026-12-25')).toBe('Starts 25 Dec · 400.000 a month until March, then 100.000 a month');
    expect(fundSheetLine({ ...line, monthlyMinor: 233_334 }, 'IDR', null)).toBe('233.334 a month until March, then 100.000 a month');
  });
});

import { billPageWords } from './fund-words';

describe('which page a bill is on, under its Sinking fund row (owner, 4 Dec 2026, 5A, frame 9)', () => {
  it('with a fund: what it sets aside until it is due, on the Monthly budget; without: paid whole, on the Yearly budget', () => {
    expect(billPageWords({ kind: 'catch-up', monthlyMinor: 233_334, untilMonth: '2027-03', thenMinor: 100_000 }, '2027-03', 'IDR')).toBe('233.334 a month until March · on the Monthly budget');
    expect(billPageWords({ kind: 'steady', monthlyMinor: 100_000, dueMonth: '2027-03' }, '2027-03', 'IDR')).toBe('100.000 a month until March · on the Monthly budget');
    expect(billPageWords(null, '2027-03', 'IDR')).toBe('Paid whole in March · on the Yearly budget');
  });
});
