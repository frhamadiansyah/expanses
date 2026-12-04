import { describe, expect, it } from 'vitest';
import { cashflowLineParts, missingCells, needsLine, notRecordedTitle, pasteColumns, pasteToastLine, pasteUndoSet, recordsItself } from './paste-sheets';
import { pastedCells, parsePastedRows } from './quick-row';

/* The Mac table like Sheets (owner 2026-12-04). Every name and figure here is invented. */

describe('a paste lands from the cell clicked, column by column', () => {
  const shown = ['date', 'description', 'category', 'paid', 'amount'] as const;

  it('reads as it always has from the first column of the table as it opens', () => {
    expect(pasteColumns('date', shown)).toBeNull();
    expect(pasteColumns(null, shown)).toBeNull();
  });

  it('starts at the clicked column and goes across the columns shown', () => {
    expect(pasteColumns('category', shown)).toEqual(['category', 'paid', 'amount']);
    const cells = pastedCells(parsePastedRows('Groceries\tBlue Wallet\t17.500\textra\nCafe\tCity Card\t40.000'), 'desk', pasteColumns('category', shown));
    expect(cells).toEqual([
      { date: '', description: '', category: 'Groceries', paid: 'Blue Wallet', amount: '17.500' },
      { date: '', description: '', category: 'Cafe', paid: 'City Card', amount: '40.000' },
    ]);
  });

  it('follows the columns as moved, and an extra column takes nothing', () => {
    const moved = ['date', 'amount', 'balance', 'description', 'paid'] as const;
    expect(pasteColumns('date', moved)).toEqual(['date', 'amount', null, 'description', 'paid']);
    const cells = pastedCells(parsePastedRows('3 Oct\t10.000\t99\tRide Kilat\tCity Card'), 'desk', pasteColumns('date', moved));
    expect(cells[0]).toEqual({ date: '3 Oct', description: 'Ride Kilat', category: '', paid: 'City Card', amount: '10.000' });
  });

  it('a header row still names the columns, wherever the paste starts', () => {
    const cells = pastedCells(parsePastedRows('Amount\tNote\n12.000\tKopi Senja'), 'desk', pasteColumns('paid', shown));
    expect(cells).toEqual([{ date: '', description: 'Kopi Senja', category: '', paid: '', amount: '12.000' }]);
  });
});

describe('what a row needs before it records', () => {
  it('says the needs in words', () => {
    expect(needsLine(['paid with'])).toBe('a payment method');
    expect(needsLine(['date', 'amount'])).toBe('a date and an amount');
    expect(needsLine(['date', 'amount', 'paid with'])).toBe('a date, an amount and a payment method');
  });

  it('names what is missing on the blue dot', () => {
    expect(notRecordedTitle(['paid with'], false)).toBe('Not recorded — needs a payment method');
    expect(notRecordedTitle([], true)).toBe('Not recorded — waiting in Review');
  });

  it('marks the empty required cells red', () => {
    expect(missingCells(['date', 'paid with'])).toEqual(['date', 'paid']);
    expect(missingCells([])).toEqual([]);
  });

  it('records a row of the table once whole, never a capture', () => {
    expect(recordsItself({ source: 'manual' }, [])).toBe(true);
    expect(recordsItself({ source: 'manual' }, ['paid with'])).toBe(false);
    expect(recordsItself({ source: 'email' }, [])).toBe(false);
    expect(recordsItself(null, [])).toBe(false);
  });
});

describe('the toast after a paste', () => {
  it('says how many landed, recorded and wait, by what they need', () => {
    expect(pasteToastLine(10, 8, [['paid with'], ['paid with']])).toBe('Pasted 10 · 8 recorded · 2 need a payment method');
    expect(pasteToastLine(3, 2, [['date']])).toBe('Pasted 3 · 2 recorded · 1 needs a date');
    expect(pasteToastLine(4, 2, [['date'], ['paid with']])).toBe('Pasted 4 · 2 recorded · 1 needs a date · 1 needs a payment method');
    expect(pasteToastLine(5, 2, [['date'], ['paid with'], ['amount']])).toBe('Pasted 5 · 2 recorded · 3 not recorded');
    expect(pasteToastLine(6, 6, [])).toBe('Pasted 6 · 6 recorded');
  });
});

describe('⌘Z takes the whole paste back', () => {
  it('voids what it recorded and lets every row it made go', () => {
    const made = ['d1', 'd2', 'd3'];
    const recorded = [
      { draftId: 'd1', transactionId: 't1' },
      { draftId: 'd3', transactionId: 't3' },
      // Recorded by hand before the paste: not the paste's to take back.
      { draftId: 'd0', transactionId: 't0' },
    ];
    expect(pasteUndoSet(made, recorded)).toEqual({
      unrecord: [
        { draftId: 'd1', transactionId: 't1' },
        { draftId: 'd3', transactionId: 't3' },
      ],
      discard: ['d1', 'd2', 'd3'],
    });
  });
});

describe('the line under the title', () => {
  it('says the period, what is recorded and what is not', () => {
    expect(cashflowLineParts('October 2026', 10, 2)).toEqual({ lead: 'October 2026 · 10 recorded', notRecorded: '2 not recorded' });
    expect(cashflowLineParts('October 2026', 10, 0)).toEqual({ lead: 'October 2026 · 10 recorded', notRecorded: null });
  });
});
