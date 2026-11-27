import { untilPayday } from '@expanses/core';
import type { AccountRow, TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { buildRows } from '../transactions/list-model';
import { daysLeftLine, potRowsOf, salaryCategoryIds, spentByCategory } from './until-payday-model';

/*
 * Until payday reads the period's rows as Cashflow does (owner, 26 Nov 2026): the same rule leaves transfers, card
 * payments and corrections out, and bills, trips and the salary are told apart. Every name and figure is invented.
 */

const account = (id: string, kind: AccountRow['kind'], subtype: AccountRow['subtype'], extra: Partial<AccountRow> = {}): AccountRow => ({
  id, workspaceId: 'ws', parentId: null, kind, subtype, name: id, icon: null, currency: kind === 'expense' || kind === 'income' ? null : 'IDR', valuationMode: 'derived', systemKey: null, sortOrder: 0, archivedAt: null, createdAt: '2026-09-01T00:00:00Z', ...extra,
});

const accounts = [
  account('bank', 'asset', 'bank', { name: 'Bank Contoh' }),
  account('card', 'liability', 'credit_card', { name: 'Card Contoh' }),
  account('groceries', 'expense', 'category', { name: 'Groceries' }),
  account('internet', 'expense', 'category', { name: 'Internet' }),
  account('hotel', 'expense', 'category', { name: 'Hotel' }),
  account('salary', 'income', 'category', { name: 'Salary, wage, or pay', systemKey: 'income.salary' }),
  account('bonus', 'income', 'category', { name: 'Thirteenth month', parentId: 'salary' }),
  account('freelance', 'income', 'category', { name: 'Freelance & consulting', systemKey: 'income.freelance' }),
  account('fixed', 'equity', 'equity', { name: 'Balance correction', systemKey: 'balance_correction' }),
];
const byId = new Map(accounts.map((a) => [a.id, a]));

let seq = 0;
function tx(on: string, description: string, lines: [string, number][], extra: Partial<TransactionView> = {}): TransactionView {
  seq += 1;
  return {
    id: `t${seq}`, occurredOn: on, description, source: 'manual', status: 'posted', externalRef: null, originalCurrency: null, originalAmountMinor: null, mcc: null, cardId: null, goalId: null,
    createdAt: `2026-11-25T00:00:${String(seq).padStart(2, '0')}Z`,
    entries: lines.map(([accountId, amountMinor], i) => {
      const a = byId.get(accountId)!;
      return { id: `t${seq}e${i}`, accountId, accountName: a.name, accountKind: a.kind, accountSubtype: a.subtype, accountSystemKey: a.systemKey ?? null, amountMinor, currency: 'IDR', fxRateToBase: 1, amountBaseMinor: amountMinor, memo: null, spendCategoryId: null } as TransactionView['entries'][number];
    }),
    ...extra,
  };
}

const txs = [
  tx('2026-11-25', 'Pay', [['bank', 9_000_000], ['salary', -9_000_000]]),
  tx('2026-11-25', 'Year-end', [['bank', 1_000_000], ['bonus', -1_000_000]]),
  tx('2026-11-26', 'Pasar', [['groceries', 120_000], ['bank', -120_000]]),
  tx('2026-11-26', 'Supermarket', [['groceries', 80_000], ['card', -80_000]]),
  tx('2026-11-26', 'Fibre', [['internet', 350_000], ['bank', -350_000]], { billMonth: '2026-11' }),
  tx('2026-11-26', 'Hotel Bali', [['hotel', 900_000], ['card', -900_000]], { eventId: 'trip' }),
  tx('2026-11-26', 'Card payment', [['card', 500_000], ['bank', -500_000]]),
  tx('2026-11-26', 'Fix', [['bank', 10_000], ['fixed', -10_000]]),
  tx('2026-11-26', 'Not mine', [['groceries', 40_000], ['card', -40_000]], { excluded: true }),
  tx('2026-11-26', 'Logo job', [['bank', 600_000], ['freelance', -600_000]]),
];

describe('the pot’s rows', () => {
  const rows = potRowsOf(buildRows(txs, [], accounts, []), salaryCategoryIds(accounts));

  it('are what Cashflow counts: no card payment, correction or row left out', () => {
    expect(rows.map((row) => row.row.description).sort()).toEqual(['Fibre', 'Hotel Bali', 'Logo job', 'Pasar', 'Pay', 'Supermarket', 'Year-end'].sort());
  });

  it('tell a bill’s payment, a trip’s spending and the salary — with what is filed under it — apart', () => {
    const of = (description: string) => rows.find((row) => row.row.description === description)!;
    expect(of('Fibre').bill).toBe(true);
    expect(of('Hotel Bali').event).toBe(true);
    expect([of('Pay').salary, of('Year-end').salary, of('Logo job').salary]).toEqual([true, true, false]);
  });

  it('add up as the pot reads them: bills and trips left out, the side income kept apart', () => {
    const read = untilPayday({ today: '2026-11-26', settings: { day: 25, weekend: 'before', potMinor: 3_000_000, potSource: 'manual', leaveOutBills: true, leaveOutEvents: true }, rows, added: [] });
    expect(read.spentMinor).toBe(200_000);
    expect(read.sideIncome.map((row) => row.earnedMinor)).toEqual([600_000]);
    expect(spentByCategory(read.counted as typeof rows)).toEqual([{ key: 'groceries', categoryId: 'groceries', name: 'Groceries', totalMinor: 200_000 }]);
  });

  it('a recorded row is known by the id its addition is kept by', () => {
    const lineage = potRowsOf(buildRows(txs, [], accounts, []), salaryCategoryIds(accounts), (id) => `lineage-${id}`);
    expect(lineage.every((row) => row.id.startsWith('lineage-'))).toBe(true);
  });
});

describe('a budget\'s sinking fund paying this month (owner, 27 Nov 2026)', () => {
  it('leaves that category\'s spending out as a bill\'s is: the fund pays it, not the pot', () => {
    const rows = potRowsOf(buildRows(txs, [], accounts, []), salaryCategoryIds(accounts), (id) => id, new Set(['groceries']));
    expect(rows.filter((row) => row.row.description === 'Pasar' || row.row.description === 'Supermarket').every((row) => row.bill)).toBe(true);
    const read = untilPayday({ today: '2026-11-26', settings: { day: 25, weekend: 'before', potMinor: 3_000_000, potSource: 'automatic', leaveOutBills: true, leaveOutEvents: true }, rows, added: [] });
    expect(read.spentMinor).toBe(0);
  });
});

describe('the words', () => {
  it('say days, or one day', () => {
    expect(daysLeftLine(11)).toBe('11 days left until payday');
    expect(daysLeftLine(1)).toBe('1 day left until payday');
  });
});
