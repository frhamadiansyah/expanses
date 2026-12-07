import { billWindow } from '@expanses/core';
import type { AccountRow, MonthlyBill, TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { type BillForSuggestion, billSuggestionsOf } from '../budget/cap-sheet-state';
import { receiptLines } from '../transactions/receipt-view';
import { billLabel, partBillLabel } from '../transactions/split-bills';
import { billMonthWords, namedBillMonth, skippedText, statusOf, sublineOf } from './bill-view';
import { pauseSpan } from './PauseSheet';
import { undoPaymentQuestion } from './undo-payment';

/*
 * A bill's month is named by the workspace month it comes out in (owner, 7 Dec 2026); the stored month underneath keeps
 * its calendar meaning. Months from the 25th: the bill out 30 Nov, stored "2026-11", is December's. Invented data.
 */

const bill = (over: Partial<MonthlyBill>): MonthlyBill => ({
  id: 'fee',
  name: 'Sekolah Tunas',
  categoryAccountId: 'school',
  moneyAccountId: 'bank',
  amountMinor: 1_350_000,
  dayOfMonth: 30,
  payByDay: null,
  startsMonth: '2026-10',
  active: true,
  billMonth: '2026-11',
  window: billWindow('2026-11', 30, null),
  state: 'overdue',
  days: 7,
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
  estimateMinor: 1_350_000,
  payableMonths: ['2026-11'],
  pausedUntil: null,
  pauseFrom: '2026-11',
  ...over,
});

describe('the bill out 30 Nov (stored "2026-11"), months from the 25th', () => {
  it('is December’s in words, and stays November’s from the 1st', () => {
    expect(billMonthWords('2026-11', 30, 25)).toBe('December');
    expect(billMonthWords('2026-11', 30, 25, 'short')).toBe('Dec');
    expect(billMonthWords('2026-11', 30, 1)).toBe('November');
    expect(billMonthWords('2026-11', 10, 25)).toBe('November');
  });

  it('an older bill still owed on 7 Jan names its month: the bill out 30 Nov is the "Dec bill"', () => {
    expect(sublineOf(bill({}), 'Bank Merapi', '2027-01-07', 25)).toBe('Dec bill · Bank Merapi');
    // On 7 Dec it is this month's own bill: no month named.
    expect(sublineOf(bill({}), 'Bank Merapi', '2026-12-07', 25)).toBe('Bank Merapi');
  });

  it('Skip’s toast names the next one as January’s (stored "2026-12", out 30 Dec)', () => {
    expect(skippedText('Sekolah Tunas', '2026-12', '2026-12-07', '2026-11', 30, 25)).toBe('Skipped Sekolah Tunas’s January bill');
    expect(skippedText('Sekolah Tunas', '2026-11', '2026-12-07', '2026-11', 30, 25)).toBe('Skipped Sekolah Tunas this month');
  });

  it('a pause until stored "2027-01" reads "until Feb 2027"; its span by names', () => {
    expect(statusOf(bill({ state: 'paused', pausedUntil: '2027-01' }), 25).text).toBe('until Feb 2027');
    expect(pauseSpan('2026-11', '2027-01', (month) => namedBillMonth(bill({}), month, 25))).toBe('Dec 2026 – Jan 2027');
  });

  it('a bill by weeks keeps its days', () => {
    expect(namedBillMonth(bill({ repeat: 'weeks' }), '2026-11-30', 25)).toBe('2026-11-30');
  });

  it('Undo of a payment of several bills names their month', () => {
    const question = undoPaymentQuestion(
      'Sekolah Tunas',
      { totalMinor: 1_770_000, currency: 'IDR', bills: [{ name: 'Sekolah Tunas', billMonth: '2026-11', dayOfMonth: 30 }, { name: 'Indihome', billMonth: '2026-11', dayOfMonth: 27 }] },
      25,
    );
    expect(question).toContain('become unpaid for December.');
  });

  it('a split part names the bill’s month', () => {
    expect(billLabel({ name: 'Sekolah Tunas', billMonth: '2026-11', dayOfMonth: 30 }, 25)).toBe('Sekolah Tunas · Dec');
    expect(partBillLabel({ templateId: 'fee', billMonth: '2026-11' }, [], new Map([['fee', 'Sekolah Tunas']]), 25, new Map([['fee', 30]]))).toBe('Sekolah Tunas · Dec');
  });

  it('a receipt’s Bill month names December 2026', () => {
    const tx = {
      id: 'tx-1',
      occurredOn: '2026-12-01',
      description: 'Sekolah Tunas',
      status: 'posted',
      cardId: null,
      billMonth: '2026-11',
      bills: [{ templateId: 'fee', billMonth: '2026-11', name: 'Sekolah Tunas', categoryAccountId: 'school', amountMinor: 1_350_000, own: true, dayOfMonth: 30 }],
      entries: [
        { accountId: 'bank', accountKind: 'asset', amountMinor: -1_350_000, amountBaseMinor: -1_350_000, currency: 'IDR' },
        { accountId: 'school', accountKind: 'expense', amountMinor: 1_350_000, amountBaseMinor: 1_350_000, currency: 'IDR' },
      ],
    } as unknown as TransactionView;
    const accounts = [
      { id: 'bank', name: 'Bank Merapi', kind: 'asset', subtype: 'bank', currency: 'IDR' },
      { id: 'school', name: 'Uang sekolah', kind: 'expense', subtype: 'category', currency: null },
    ] as AccountRow[];
    const lines = receiptLines({ tx, accounts, cards: [], currency: 'IDR', points: null, owed: [], monthStart: 25 });
    expect(lines.find((line) => line.label === 'Bill month')?.value).toBe('December 2026');
    const calendar = receiptLines({ tx, accounts, cards: [], currency: 'IDR', points: null, owed: [], monthStart: 1 });
    expect(calendar.find((line) => line.label === 'Bill month')?.value).toBe('November 2026');
  });

  it('a receipt names a bill by its own workspace’s months, not the open one’s (Business from the 25th, Family from the 1st open)', () => {
    const own = (monthStart: number) =>
      ({
        id: 'tx-2',
        occurredOn: '2026-11-30',
        description: 'Sewa kantor',
        status: 'posted',
        cardId: null,
        billMonth: '2026-11',
        bills: [{ templateId: 'rent', billMonth: '2026-11', name: 'Sewa kantor', categoryAccountId: 'office', amountMinor: 5_000_000, own: true, dayOfMonth: 30, monthStart }],
        entries: [
          { accountId: 'bank', accountKind: 'asset', amountMinor: -5_000_000, amountBaseMinor: -5_000_000, currency: 'IDR' },
          { accountId: 'office', accountKind: 'expense', amountMinor: 5_000_000, amountBaseMinor: 5_000_000, currency: 'IDR' },
        ],
      }) as unknown as TransactionView;
    const accounts = [
      { id: 'bank', name: 'Bank Merapi', kind: 'asset', subtype: 'bank', currency: 'IDR' },
      { id: 'office', name: 'Sewa', kind: 'expense', subtype: 'category', currency: null },
    ] as AccountRow[];
    const read = (tx: TransactionView) => receiptLines({ tx, accounts, cards: [], currency: 'IDR', points: null, owed: [], monthStart: 1 }).find((line) => line.label === 'Bill month')?.value;
    expect(read(own(25))).toBe('December 2026');
    expect(read(own(1))).toBe('November 2026');
  });
});

describe('a yearly bill out 28 Dec, months from the 25th', () => {
  it('copied into a budget, it starts in January', () => {
    const insurance: BillForSuggestion = {
      id: 'griya', name: 'Asuransi Griya', categoryAccountId: 'house', moneyAccountId: 'bank', amountMinor: 3_600_000, active: true,
      dayOfMonth: 28, startsMonth: '2025-12', currency: null, repeat: 'yearly', repeatMonth: 12, repeatEvery: null,
    };
    expect(billSuggestionsOf([insurance], 'house', 'IDR', () => 'IDR', new Set(), '2026-12', 25)[0]).toMatchObject({ startsIn: '2026-01' });
    expect(billSuggestionsOf([insurance], 'house', 'IDR', () => 'IDR', new Set(), '2026-12', 1)[0]).toMatchObject({ startsIn: '2026-12' });
  });
});
