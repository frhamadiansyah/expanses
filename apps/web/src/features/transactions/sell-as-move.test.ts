import { FINAL_TAX_KEY } from '@expanses/core';
import type { AccountRow, TransactionTrade, TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { classify } from './classify';
import { amountLook, buildRows, countsInOrOut, EMPTY_FILTERS, filterRows, groupByCategory, totals } from './list-model';
import { heroCaption, receiptLines, sellHeading } from './receipt-view';

/*
 * A sell is a move, like a buy (owner, 8 Dec 2026, option A): money goes from the holding to the bank. No row on
 * Cashflow, nothing in its In or Out; on the bank's own list "Sell · Contoh Tbk" with what reached the bank; its receipt
 * the trade's own figures. Invented figures: Contoh Tbk bought for 2.500.000, sold for 3.000.000, 3.000 tax withheld,
 * 2.997.000 into BCA Tahapan (gain 500.000); at a loss sold for 2.000.000, 2.000 tax, 1.998.000 in; and with no tax.
 */

const account = (id: string, kind: AccountRow['kind'], subtype: AccountRow['subtype'], extra: Partial<AccountRow> = {}): AccountRow => ({
  id, workspaceId: 'ws', parentId: null, kind, subtype, name: id, icon: null, currency: kind === 'expense' || kind === 'income' ? null : 'IDR', valuationMode: 'derived', systemKey: null, sortOrder: 0, archivedAt: null, createdAt: '2026-09-01T00:00:00Z', ...extra,
});

const accounts = [
  account('bca', 'asset', 'bank', { name: 'BCA Tahapan' }),
  account('shares', 'asset', 'investment', { name: 'Contoh Tbk' }),
  account('tax', 'expense', 'category', { name: 'Estimated tax', systemKey: FINAL_TAX_KEY }),
  account('groceries', 'expense', 'category', { name: 'Groceries', systemKey: 'household.groceries' }),
  account('salary', 'income', 'category', { name: 'Salary', systemKey: 'income.salary' }),
  account('gains', 'income', 'category', { name: 'Realized gains', systemKey: 'income.realized_gains' }),
];
const byId = new Map(accounts.map((a) => [a.id, a]));

let seq = 0;
function tx(description: string, lines: [string, number][], trade?: TransactionTrade, occurredOn = '2026-11-18'): TransactionView {
  seq += 1;
  return {
    id: `t${seq}`, occurredOn, description, source: 'manual', status: 'posted', externalRef: null, originalCurrency: null, originalAmountMinor: null, mcc: null, cardId: null, goalId: null,
    createdAt: `2026-11-10T00:00:${String(seq).padStart(2, '0')}Z`,
    entries: lines.map(([accountId, amountMinor], i) => ({
      id: `t${seq}e${i}`, accountId, accountName: byId.get(accountId)!.name, accountKind: byId.get(accountId)!.kind, accountSubtype: byId.get(accountId)!.subtype,
      accountSystemKey: byId.get(accountId)!.systemKey, amountMinor, currency: 'IDR', fxRateToBase: 1, amountBaseMinor: amountMinor, memo: null, spendCategoryId: null,
    })),
    ...(trade ? { trade } : {}),
  };
}

const sold = (grossMinor: number, taxMinor: number, feeMinor = 0): TransactionTrade => ({ kind: 'sell', holdingAccountId: 'shares', holdingName: 'Contoh Tbk', assetKind: 'stock', grossMinor, feeMinor, taxMinor });
// The lines `tradePostings` writes for a sell: cash +net, tax +tax, holding −basis, realized gains −(gross − fee − basis).
const gain = tx('Sold 500 Contoh Tbk', [['bca', 2_997_000], ['tax', 3_000], ['shares', -2_500_000], ['gains', -500_000]], sold(3_000_000, 3_000));
const loss = tx('Sold 500 Contoh Tbk', [['bca', 1_998_000], ['tax', 2_000], ['shares', -2_500_000], ['gains', 500_000]], sold(2_000_000, 2_000));
const untaxed = tx('Sold 500 Contoh Tbk', [['bca', 3_000_000], ['shares', -2_500_000], ['gains', -500_000]], sold(3_000_000, 0));
const withFee = tx('Sold 500 Contoh Tbk', [['bca', 2_982_000], ['tax', 3_000], ['shares', -2_500_000], ['gains', -485_000]], sold(3_000_000, 3_000, 15_000));
// Costs above what it sold for: 10.000 gross, 12.000 fee and 1.000 tax, so 3.000 left the bank (basis 20.000).
const paidOut = tx('Sold 1 Contoh Tbk', [['bca', -3_000], ['tax', 1_000], ['shares', -20_000], ['gains', 22_000]], sold(10_000, 1_000, 12_000));
// Costs exactly what it sold for: 10.000 gross, 9.000 fee and 1.000 tax, nothing reached the bank (no cash line at all).
const nothing = tx('Sold 1 Contoh Tbk', [['tax', 1_000], ['shares', -20_000], ['gains', 19_000]], sold(10_000, 1_000, 9_000));
const buy = tx('Bought 500 Contoh Tbk', [['shares', 2_500_000], ['bca', -2_500_000]], { kind: 'buy', holdingAccountId: 'shares', holdingName: 'Contoh Tbk', assetKind: 'stock', grossMinor: 2_500_000, feeMinor: 0, taxMinor: 0 }, '2026-02-10');
const salary = tx('Salary', [['bca', 15_000_000], ['salary', -15_000_000]], undefined, '2026-11-25');
const groceries = tx('Groceries', [['groceries', 850_000], ['bca', -850_000]], undefined, '2026-11-03');

const rowOf = (view: TransactionView) => buildRows([view], [], accounts, [])[0]!;
const said = (lines: { label: string; value: string }[]) => lines.map((line) => [line.label, line.value.replace(/[  ]/g, ' ')]);
const receipt = (view: TransactionView) => said(receiptLines({ tx: view, accounts, cards: [], currency: 'IDR', points: null, owed: [] }));

describe('a sell, classified', () => {
  it('is a move of what reached the bank, as a buy is a move of what it cost', () => {
    expect(classify(gain)).toMatchObject({ type: 'transfer', amountMinor: 2_997_000, currency: 'IDR', categoryIds: [], moneyAccountNames: ['Contoh Tbk', 'BCA Tahapan'] });
    expect(classify(gain).feeMinor).toBeUndefined();
    expect(classify(gain).taxWithheldMinor).toBeUndefined();
    expect(classify(loss)).toMatchObject({ type: 'transfer', amountMinor: 1_998_000, categoryIds: [] });
    expect(classify(untaxed)).toMatchObject({ type: 'transfer', amountMinor: 3_000_000, categoryIds: [] });
    expect(classify(buy)).toMatchObject({ type: 'transfer', amountMinor: 2_500_000 });
  });
});

describe('a sell, in a list', () => {
  it('is a move named after its holding, counting nothing', () => {
    for (const view of [gain, loss, untaxed, withFee]) {
      const row = rowOf(view);
      expect(row).toMatchObject({ type: 'transfer', tradeName: 'Sell · Contoh Tbk', spentMinor: 0, earnedMinor: 0, baseMinor: 0, categoryId: null });
      expect(countsInOrOut(row)).toBe(false);
    }
    expect(rowOf(gain).amountMinor).toBe(2_997_000);
    expect(rowOf(loss).amountMinor).toBe(1_998_000);
  });

  it('is left off Cashflow, as a buy is: the month’s In and Out are salary and groceries alone', () => {
    const rows = buildRows([salary, gain, loss, groceries, buy], [], accounts, []);
    const cashflow = filterRows(rows, { ...EMPTY_FILTERS, month: 'all' }, accounts, true);
    expect(cashflow.map((row) => row.description)).toEqual(['Salary', 'Groceries']);
    expect(totals(cashflow)).toEqual({ count: 2, spentMinor: 850_000, incomeMinor: 15_000_000 });
    expect(totals(rows)).toMatchObject({ spentMinor: 850_000, incomeMinor: 15_000_000 });
    // Grouped, the sells sit with the buy under Transfers and other, adding nothing to it.
    expect(groupByCategory(rows).map((group) => [group.name, group.totalMinor, group.rows.length])).toEqual([
      ['Salary', 15_000_000, 1],
      ['Groceries', 850_000, 1],
      ['Transfers and other', 0, 3],
    ]);
  });

  it('reads on the bank’s own list as money in, never Estimated tax or Realized gains', () => {
    const row = rowOf(gain);
    expect(row.tradeName).toBe('Sell · Contoh Tbk');
    expect(row.categoryName).toBeNull();
    expect(amountLook(row, 'balance')).toEqual({ sign: 0, plus: true, muted: false });
    // A buy reads as before: a move with no sign.
    expect(rowOf(buy).tradeName).toBeUndefined();
    expect(amountLook(rowOf(buy), 'balance')).toEqual({ sign: 0, plus: false, muted: false });
  });
});

describe('a sell, opened', () => {
  it('is headed Sell, after its holding, with what was received', () => {
    expect(sellHeading(gain)).toEqual({ title: 'Sell', holding: 'Contoh Tbk', cashMinor: 2_997_000 });
    expect(sellHeading(buy)).toBeNull();
    expect(heroCaption(gain, classify(gain).amountMinor)).toBe('Received');
  });

  it('shows what it sold for, what it was bought for, the gain, the tax and what was received, into its bank', () => {
    expect(receipt(gain)).toEqual([
      ['Sold for', 'Rp 3.000.000'],
      ['Bought for', 'Rp 2.500.000'],
      ['Gain', 'Rp 500.000'],
      ['Tax withheld', 'Rp 3.000'],
      ['Received', 'Rp 2.997.000'],
      ['Into', 'BCA Tahapan'],
    ]);
  });

  it('a loss says Loss', () => {
    expect(receipt(loss)).toEqual([
      ['Sold for', 'Rp 2.000.000'],
      ['Bought for', 'Rp 2.500.000'],
      ['Loss', 'Rp 500.000'],
      ['Tax withheld', 'Rp 2.000'],
      ['Received', 'Rp 1.998.000'],
      ['Into', 'BCA Tahapan'],
    ]);
  });

  it('no tax, no Tax withheld line', () => {
    expect(receipt(untaxed)).toEqual([
      ['Sold for', 'Rp 3.000.000'],
      ['Bought for', 'Rp 2.500.000'],
      ['Gain', 'Rp 500.000'],
      ['Received', 'Rp 3.000.000'],
      ['Into', 'BCA Tahapan'],
    ]);
  });

  it('costs above what it sold for: what left the bank is Paid, from the bank, with no plus anywhere', () => {
    expect(sellHeading(paidOut)).toEqual({ title: 'Sell', holding: 'Contoh Tbk', cashMinor: -3_000 });
    expect(heroCaption(paidOut, classify(paidOut).amountMinor)).toBe('Paid');
    expect(classify(paidOut)).toMatchObject({ type: 'transfer', amountMinor: 3_000 });
    expect(amountLook(rowOf(paidOut), 'balance')).toEqual({ sign: 0, plus: false, muted: false });
    expect(receipt(paidOut)).toEqual([
      ['Sold for', 'Rp 10.000'],
      ['Fee', 'Rp 12.000'],
      ['Bought for', 'Rp 20.000'],
      ['Loss', 'Rp 22.000'],
      ['Tax withheld', 'Rp 1.000'],
      ['Paid', 'Rp 3.000'],
      ['From', 'BCA Tahapan'],
    ]);
  });

  it('costs exactly what it sold for: Received 0, no sign, no word under the figure', () => {
    expect(sellHeading(nothing)).toEqual({ title: 'Sell', holding: 'Contoh Tbk', cashMinor: 0 });
    expect(heroCaption(nothing, classify(nothing).amountMinor)).toBeNull();
    expect(classify(nothing)).toMatchObject({ type: 'transfer', amountMinor: 0 });
    expect(amountLook(rowOf(nothing), 'balance')).toEqual({ sign: 0, plus: false, muted: false });
    expect(receipt(nothing)).toEqual([
      ['Sold for', 'Rp 10.000'],
      ['Fee', 'Rp 9.000'],
      ['Bought for', 'Rp 20.000'],
      ['Loss', 'Rp 19.000'],
      ['Tax withheld', 'Rp 1.000'],
      ['Received', 'Rp 0'],
    ]);
  });

  it('a fee is said, and the gain is after it', () => {
    expect(receipt(withFee)).toEqual([
      ['Sold for', 'Rp 3.000.000'],
      ['Fee', 'Rp 15.000'],
      ['Bought for', 'Rp 2.500.000'],
      ['Gain', 'Rp 485.000'],
      ['Tax withheld', 'Rp 3.000'],
      ['Received', 'Rp 2.982.000'],
      ['Into', 'BCA Tahapan'],
    ]);
  });
});
