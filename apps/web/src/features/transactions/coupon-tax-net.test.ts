import { FINAL_TAX_KEY } from '@expanses/core';
import type { AccountRow, TransactionTrade, TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { classify } from './classify';
import { buildRows, countsInOrOut, groupByCategory, totals } from './list-model';
import { receiptLines } from './receipt-view';

/*
 * A coupon or a dividend with tax withheld lists and counts net (owner, 8 Dec 2026, option A — "because in bank account
 * is also net"): named after its holding, never "Estimated tax", the amount that reached the bank, and the tax counted
 * nowhere. Invented figures: Bond A 2029 pays 266.667 gross, 26.667 tax, 240.000 into BCA Tahapan.
 */

const account = (id: string, kind: AccountRow['kind'], subtype: AccountRow['subtype'], extra: Partial<AccountRow> = {}): AccountRow => ({
  id, workspaceId: 'ws', parentId: null, kind, subtype, name: id, icon: null, currency: kind === 'expense' || kind === 'income' ? null : 'IDR', valuationMode: 'derived', systemKey: null, sortOrder: 0, archivedAt: null, createdAt: '2026-09-01T00:00:00Z', ...extra,
});

const accounts = [
  account('bca', 'asset', 'bank', { name: 'BCA Tahapan' }),
  account('bond', 'asset', 'investment', { name: 'Bond A 2029' }),
  account('shares', 'asset', 'investment', { name: 'Saham Contoh' }),
  account('tax', 'expense', 'category', { name: 'Estimated tax', systemKey: FINAL_TAX_KEY }),
  account('groceries', 'expense', 'category', { name: 'Groceries', systemKey: 'household.groceries' }),
  account('inv', 'income', 'category', { name: 'Investment income', systemKey: 'income.investment' }),
  account('gains', 'income', 'category', { name: 'Realized gains', systemKey: 'income.realized_gains' }),
];
const byId = new Map(accounts.map((a) => [a.id, a]));

let seq = 0;
function tx(description: string, lines: [string, number][], trade?: TransactionTrade): TransactionView {
  seq += 1;
  return {
    id: `t${seq}`, occurredOn: '2026-11-10', description, source: 'manual', status: 'posted', externalRef: null, originalCurrency: null, originalAmountMinor: null, mcc: null, cardId: null, goalId: null,
    createdAt: `2026-11-10T00:00:${String(seq).padStart(2, '0')}Z`,
    entries: lines.map(([accountId, amountMinor], i) => ({
      id: `t${seq}e${i}`, accountId, accountName: byId.get(accountId)!.name, accountKind: byId.get(accountId)!.kind, accountSubtype: byId.get(accountId)!.subtype,
      accountSystemKey: byId.get(accountId)!.systemKey, amountMinor, currency: 'IDR', fxRateToBase: 1, amountBaseMinor: amountMinor, memo: null, spendCategoryId: null,
    })),
    ...(trade ? { trade } : {}),
  };
}

const bondTrade: TransactionTrade = { kind: 'income', holdingAccountId: 'bond', holdingName: 'Bond A 2029', assetKind: 'bond' };
const coupon = tx('Income from Bond A 2029', [['bca', 240_000], ['tax', 26_667], ['inv', -266_667]], bondTrade);
const dividend = tx('Income from Saham Contoh', [['bca', 450_000], ['tax', 50_000], ['inv', -500_000]], { kind: 'income', holdingAccountId: 'shares', holdingName: 'Saham Contoh', assetKind: 'stock' });
const untaxed = tx('Income from Bond A 2029', [['bca', 300_000], ['inv', -300_000]], bondTrade);
const taxPaid = tx('Tax paid', [['tax', 700_000], ['bca', -700_000]]);
const groceries = tx('Groceries', [['groceries', 85_000], ['bca', -85_000]]);
// A sell of half the shares bought for 5.000.000: 3.000.000 gross, 3.000 tax, 2.997.000 into the bank, 500.000 gain.
const sell = tx('Sold Saham Contoh', [['bca', 2_997_000], ['tax', 3_000], ['shares', -2_500_000], ['gains', -500_000]], { kind: 'sell', holdingAccountId: 'shares', holdingName: 'Saham Contoh', assetKind: 'stock' });

const rowOf = (view: TransactionView) => buildRows([view], [], accounts, [])[0]!;
// What main (ab17966cc) printed for this sell, read off main itself: the receipt keeps these lines.
const SELL_RECEIPT_ON_MAIN = [
  ['Payment method', 'Saham Contoh'],
  ['Into', 'BCA Tahapan'],
  ['Total', 'Rp 2.500.000'],
];

describe('a coupon with tax withheld, in a list', () => {
  it('is income of what reached the bank, never the tax', () => {
    expect(classify(coupon)).toMatchObject({ type: 'income', amountMinor: 240_000, currency: 'IDR', categoryIds: ['inv'], taxWithheldMinor: 26_667 });
  });

  it('is named after its holding, with the net', () => {
    expect(rowOf(coupon)).toMatchObject({
      type: 'income',
      tradeName: 'Coupon · Bond A 2029',
      amountMinor: 240_000,
      baseMinor: 240_000,
      earnedMinor: 240_000,
      spentMinor: 0,
      categoryId: 'inv',
      categoryName: 'Investment income',
    });
  });

  it('adds the net to the month’s In and nothing to its Out', () => {
    const rows = buildRows([coupon, groceries], [], accounts, []);
    expect(rows.every(countsInOrOut)).toBe(true);
    expect(totals(rows)).toEqual({ count: 2, spentMinor: 85_000, incomeMinor: 240_000 });
    const groups = groupByCategory(rows);
    expect(groups.map((group) => [group.name, group.totalMinor])).toEqual([
      ['Investment income', 240_000],
      ['Groceries', 85_000],
    ]);
  });
});

describe('a dividend with tax withheld', () => {
  it('lists the same way', () => {
    expect(rowOf(dividend)).toMatchObject({ type: 'income', tradeName: 'Dividend · Saham Contoh', amountMinor: 450_000, earnedMinor: 450_000, spentMinor: 0 });
  });
});

describe('what stays as it was', () => {
  it('a coupon with no tax is its whole amount, named after its holding', () => {
    expect(classify(untaxed)).toMatchObject({ type: 'income', amountMinor: 300_000, categoryIds: ['inv'] });
    expect(classify(untaxed).taxWithheldMinor).toBeUndefined();
    expect(rowOf(untaxed)).toMatchObject({ tradeName: 'Coupon · Bond A 2029', amountMinor: 300_000, earnedMinor: 300_000, spentMinor: 0 });
  });

  it('a final tax paid on its own is still spending, named by its category', () => {
    expect(classify(taxPaid)).toMatchObject({ type: 'expense', amountMinor: 700_000, categoryIds: ['tax'] });
    const row = rowOf(taxPaid);
    expect(row).toMatchObject({ type: 'expense', categoryName: 'Estimated tax', spentMinor: 700_000, earnedMinor: 0 });
    expect(row.tradeName).toBeUndefined();
  });
});

describe('a sell with tax, while the owner decides', () => {
  // Exactly as on main (ab17966cc): the tax names the row and is its spending; the gain is not touched.
  it('reads as it did: Estimated tax, its tax the row’s figure and its Out', () => {
    expect(classify(sell)).toMatchObject({ type: 'expense', amountMinor: 3_000, categoryIds: ['tax'] });
    expect(classify(sell).taxWithheldMinor).toBeUndefined();
    const row = rowOf(sell);
    expect(row).toMatchObject({ type: 'expense', categoryName: 'Estimated tax', amountMinor: 3_000, currency: 'IDR', spentMinor: 3_000, earnedMinor: 0, baseMinor: 3_000 });
    expect(row.tradeName).toBeUndefined();
    expect(totals([row])).toEqual({ count: 1, spentMinor: 3_000, incomeMinor: 0 });
  });
});

describe('a coupon whose income line is left out of the report', () => {
  it('leaves its tax out with it: no Out, no lone minus In', () => {
    const off = { ...coupon, entries: coupon.entries.map((e) => (e.accountId === 'inv' ? { ...e, excluded: true } : e)) };
    const row = rowOf(off);
    expect(row).toMatchObject({ type: 'income', spentMinor: 0, earnedMinor: 0 });
  });
});

describe('the receipt of a coupon with tax withheld', () => {
  const said = (lines: { label: string; value: string }[]) => lines.map((line) => [line.label, line.value.replace(/[\u00a0\u202f]/g, ' ')]);

  it('shows the gross, the tax withheld and what was received, into its deposit method', () => {
    const lines = receiptLines({ tx: coupon, accounts, cards: [], currency: 'IDR', points: null, owed: [] });
    expect(said(lines)).toEqual([
      ['Deposit method', 'BCA Tahapan'],
      ['Gross', 'Rp 266.667'],
      ['Tax withheld', 'Rp 26.667'],
      ['Received', 'Rp 240.000'],
    ]);
  });

  it('a sell keeps the lines it had on main', () => {
    const lines = receiptLines({ tx: sell, accounts, cards: [], currency: 'IDR', points: null, owed: [] });
    expect(said(lines)).toEqual(SELL_RECEIPT_ON_MAIN);
  });

  it('a coupon with no tax keeps one Total line', () => {
    const lines = receiptLines({ tx: untaxed, accounts, cards: [], currency: 'IDR', points: null, owed: [] });
    expect(said(lines)).toEqual([
      ['Deposit method', 'BCA Tahapan'],
      ['Total', 'Rp 300.000'],
    ]);
  });
});
