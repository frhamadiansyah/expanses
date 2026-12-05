import { describe, expect, it } from 'vitest';
import { linkPageOf, setAsideMonthWords, setAsideTransferLine, transferBillValue, transferChoiceWords } from './set-aside-words';

/* H5 and option c (owner, 5 Dec 2026): a set-aside month's words. Invented figures. */

const month = (over: Partial<Parameters<typeof setAsideMonthWords>[0]>) => ({ month: '2026-12', amountMinor: 200_000, reservedMinor: 0, leftMinor: 200_000, held: false, transferDays: [], current: true, before: false, takenBack: false, ...over });

describe('set-aside words', () => {
  it('a month not reserved, reserved in the account, by a transfer, or in part', () => {
    expect(setAsideMonthWords(month({}), 'IDR')).toEqual({ status: 'Not reserved yet', left: '200.000 left' });
    expect(setAsideMonthWords(month({ reservedMinor: 200_000, leftMinor: 0, held: true }), 'IDR')).toEqual({ status: 'Reserved · already in the account', left: '0 left' });
    expect(setAsideMonthWords(month({ reservedMinor: 200_000, leftMinor: 0, transferDays: ['2026-12-03'] }), 'IDR').status).toBe('Reserved · 3 Dec transfer');
    expect(setAsideMonthWords(month({ reservedMinor: 100_000, leftMinor: 100_000, transferDays: ['2026-12-03'] }), 'IDR').status).toBe('100.000 reserved · 3 Dec transfer');
    // b1: before the update, and one taken back.
    expect(setAsideMonthWords(month({ before: true, reservedMinor: 200_000, leftMinor: 0 }), 'IDR')).toEqual({ status: 'Reserved · before the update', left: '0 left' });
    expect(setAsideMonthWords(month({ takenBack: true }), 'IDR')).toEqual({ status: 'Not reserved', left: '200.000 left' });
  });

  it('a transfer names what it is linked to, and what is free of it', () => {
    const transfer = { transferId: 't', transactionId: 't', occurredOn: '2026-11-03', fromName: 'Salary account', toName: 'City Savings', amountMinor: 433_334, freeMinor: 200_000, linked: [{ billId: 'hi', billName: 'Health insurance', month: '2026-11', amountMinor: 233_334 }] };
    expect(setAsideTransferLine({ ...transfer, linked: [], freeMinor: 433_334 }, 'car', '2026-12', 'IDR')).toBe('Not linked');
    expect(setAsideTransferLine(transfer, 'car', '2026-12', 'IDR')).toBe('Health insurance · November · 200.000 free');
    expect(transferBillValue(transfer.linked)).toBe('Health insurance · November · set aside');
    expect(transferBillValue([])).toBe('None');
    expect(transferChoiceWords({ billId: 'car', name: 'Car tax', month: '2026-12', leftMinor: 100_000, linkedMinor: 0 }, 'IDR').line).toBe('December · set aside · 100.000 left');
  });
});

describe('which page /bills/$billId/link opens (review fix 1)', () => {
  it('a set-aside month only when the bill page’s month row asked; otherwise the purchases to link, fund or not', () => {
    expect(linkPageOf({ hasFund: true, aside: true })).toBe('set-aside');
    expect(linkPageOf({ hasFund: true, aside: false })).toBe('purchase');
    expect(linkPageOf({ hasFund: false, aside: true })).toBe('purchase');
    expect(linkPageOf({ hasFund: false, aside: false })).toBe('purchase');
  });
});
