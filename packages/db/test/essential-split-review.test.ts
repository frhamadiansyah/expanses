import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AccountRow,
  createAccount,
  createBook,
  dailyTotalsIn,
  type Database,
  essentialSplitIn,
  inBook,
  personalBook,
  postTransaction,
  recordTrade,
  saveAssetProfile,
  saveBudgetAmounts,
  saveCategoryNeed,
  savedAndInvestedIn,
  type WorkspaceContext,
} from '../src/index';
import { parsePeriod, spendingTrend } from '@expanses/core';
import { setupDb } from './helpers';

/*
 * Review of D1 (1 Dec 2026): the cases where the one reading counted money twice or counted a move as new savings.
 * Every name and figure is invented.
 */

const DECEMBER = ['2026-12-01', '2026-12-31'] as const;

let database: Database;
let root: WorkspaceContext;
let ws: WorkspaceContext;
let bank: AccountRow;
let pot: AccountRow;
let deposit: AccountRow;
let salary: AccountRow;
let household: AccountRow;
let instalment: AccountRow;
let cashback: AccountRow;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-20T09:00:00'));
  ({ database, ws: root } = await setupDb());
  ws = inBook(root, (await personalBook(database, root)).id);
  bank = await createAccount(database, ws, { name: 'Bank Lima', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-10-01' });
  pot = await createAccount(database, ws, { name: 'Tabungan Enam', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  deposit = await createAccount(database, ws, { name: 'Deposito Tujuh', kind: 'asset', subtype: 'time_deposit', currency: 'IDR' });
  salary = await createAccount(database, ws, { name: 'Pay', kind: 'income', subtype: 'category', currency: null });
  household = await createAccount(database, ws, { name: 'Home upkeep', kind: 'expense', subtype: 'category', currency: null });
  instalment = await createAccount(database, ws, { name: 'Loan instalment', kind: 'expense', subtype: 'category', currency: null });
  cashback = await createAccount(database, ws, { name: 'Money back', kind: 'expense', subtype: 'category', currency: null });
  await saveCategoryNeed(database, ws, household.id, 'essential');
  await saveCategoryNeed(database, ws, instalment.id, 'debts_savings');
  await saveCategoryNeed(database, ws, cashback.id, 'debts_savings');
  await post('2026-12-01', salary.id, -10_000_000);
});
afterEach(() => vi.useRealTimers());

function post(occurredOn: string, category: string, amountMinor: number, from = bank.id, at = ws) {
  return postTransaction(database, at, {
    occurredOn,
    description: 'Invented',
    lines: [
      { accountId: category, amountMinor, currency: 'IDR' },
      { accountId: from, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
}
const move = (occurredOn: string, from: string, to: string, amountMinor: number, at = ws) =>
  postTransaction(database, at, {
    occurredOn,
    description: 'Move',
    lines: [
      { accountId: to, amountMinor, currency: 'IDR' },
      { accountId: from, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
const read = async (at = ws) => essentialSplitIn(database, at, ...DECEMBER, { excludeEvents: true, eventsApart: true });

describe('1. a sinking fund kept in a savings account counts once', () => {
  it('counts the month\'s 500.000 as Essential spending, and the 500.000 moved into the fund\'s own account is not put away again', async () => {
    await saveBudgetAmounts(database, ws, { categoryAccountId: household.id, amounts: [{ amountMinor: 3_000_000, frequency: 'months', every: 6, startsIn: '2027-05', fund: { accountId: pot.id } }] }, '2026-11-20');
    await move('2026-12-02', bank.id, pot.id, 500_000);
    const { split } = await read();
    expect(split.essentialMinor).toBe(500_000);
    expect(split.debtsSavingsMinor).toBe(0);
    expect(split.notSpentMinor).toBe(9_500_000);
  });

  it('still counts a move into any other savings account', async () => {
    await saveBudgetAmounts(database, ws, { categoryAccountId: household.id, amounts: [{ amountMinor: 3_000_000, frequency: 'months', every: 6, startsIn: '2027-05', fund: { accountId: pot.id } }] }, '2026-11-20');
    await move('2026-12-02', bank.id, pot.id, 500_000);
    await move('2026-12-03', bank.id, deposit.id, 2_000_000);
    const { split } = await read();
    expect(split.debtsSavingsMinor).toBe(2_000_000);
    expect(split.notSpentMinor).toBe(7_500_000);
  });
});

describe('2. the money flow reads the same result', () => {
  it('gives the rows and the Savings and Investments the split counted', async () => {
    await post('2026-12-05', instalment.id, 500_000);
    await post('2026-12-06', cashback.id, -75_000);
    await move('2026-12-07', bank.id, pot.id, 1_000_000);
    const result = await read();
    expect(result.split.debtsSavingsSpentMinor).toBe(425_000);
    expect(result.putAway).toEqual({ savingsMinor: 1_000_000, investmentsMinor: 0 });
    expect(result.putAway.savingsMinor + result.putAway.investmentsMinor).toBe(result.split.putAwayMinor);
    expect(result.rows.spending.reduce((sum, row) => sum + row.amountBaseMinor, 0)).toBe(result.split.spendingMinor);
    expect(result.rows.income.reduce((sum, row) => sum + row.amountBaseMinor, 0)).toBe(result.split.incomeMinor);
  });
});

describe('3. a business book puts away only what was recorded in it (0145, owner 2 Dec 2026)', () => {
  it('a move filed nowhere counts in Personal, never in the business', async () => {
    const business = inBook(root, await createBook(database, root, { name: 'Studio', kind: 'business', baseCurrency: 'IDR' }));
    const sales = await createAccount(database, business, { name: 'Sales', kind: 'income', subtype: 'category', currency: null });
    await post('2026-12-02', sales.id, -4_000_000, bank.id, business);
    await move('2026-12-03', bank.id, pot.id, 1_000_000, business);
    const { split, putAway } = await read(business);
    expect(split.putAwayMinor).toBe(0);
    expect(putAway).toEqual({ savingsMinor: 0, investmentsMinor: 0 });
    expect((await read(ws)).putAway.savingsMinor).toBe(1_000_000);
  });

  it('a move recorded in the business counts there: its own savings, no longer held at nought', async () => {
    const business = inBook(root, await createBook(database, root, { name: 'Studio', kind: 'business', baseCurrency: 'IDR' }));
    const sales = await createAccount(database, business, { name: 'Sales', kind: 'income', subtype: 'category', currency: null });
    await post('2026-12-02', sales.id, -4_000_000, bank.id, business);
    await postTransaction(database, business, {
      occurredOn: '2026-12-03',
      description: 'Move',
      fileTransfer: true,
      lines: [
        { accountId: pot.id, amountMinor: 1_000_000, currency: 'IDR' },
        { accountId: bank.id, amountMinor: -1_000_000, currency: 'IDR' },
      ],
    });
    const { split, putAway } = await read(business);
    expect(putAway).toEqual({ savingsMinor: 1_000_000, investmentsMinor: 0 });
    expect(split.putAwayMinor).toBe(1_000_000);
    expect((await read(ws)).putAway.savingsMinor).toBe(0);
  });
});

describe('4. a sale landing in savings is not new money put away', () => {
  it('a 20.000.000 sale into a time deposit adds nothing to Debts & savings', async () => {
    const bond = await createAccount(database, ws, { name: 'Retail bond R11', kind: 'asset', subtype: 'investment', currency: 'IDR' });
    await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
    await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-11-05', unitsMicro: 20_000_000, grossMinor: 20_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: bank.id });
    await recordTrade(database, ws, { accountId: bond.id, kind: 'sell', occurredOn: '2026-12-10', unitsMicro: 20_000_000, grossMinor: 20_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: deposit.id });
    const saved = await savedAndInvestedIn(database, ws, { from: DECEMBER[0], to: DECEMBER[1] }, { today: '2026-12-20' });
    expect(saved.savingsMinor).toBe(0);
    expect(saved.investmentsMinor).toBe(0);
    const { split } = await read();
    expect(split.debtsSavingsMinor).toBe(0);
    expect(split.notSpentMinor).toBe(10_000_000);
  });

  it('a buy this month and part of it sold into savings stays put away once: the whole buy', async () => {
    const bond = await createAccount(database, ws, { name: 'Retail bond R12', kind: 'asset', subtype: 'investment', currency: 'IDR' });
    await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
    await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-12-05', unitsMicro: 3_000_000, grossMinor: 3_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: bank.id });
    await recordTrade(database, ws, { accountId: bond.id, kind: 'sell', occurredOn: '2026-12-15', unitsMicro: 1_000_000, grossMinor: 1_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: pot.id });
    const { split } = await read();
    expect(split.debtsSavingsMinor).toBe(3_000_000);
  });
});

/*
 * Re-review (1 Dec 2026): a fund's account that also holds general savings, income below nought, and an event refund.
 */
describe('1b. a fund\'s savings account that holds general savings too', () => {
  it('takes off no more than the fund\'s month: 5.000.000 moved in, 500.000 of it the fund\'s, 4.500.000 put away', async () => {
    await saveBudgetAmounts(database, ws, { categoryAccountId: household.id, amounts: [{ amountMinor: 3_000_000, frequency: 'months', every: 6, startsIn: '2027-05', fund: { accountId: pot.id } }] }, '2026-11-20');
    await move('2026-12-02', bank.id, pot.id, 5_000_000);
    const { split } = await read();
    expect(split.essentialMinor).toBe(500_000);
    expect(split.debtsSavingsMinor).toBe(4_500_000);
    expect(split.notSpentMinor).toBe(5_000_000);
  });

  it('takes off the month less what the fund paid: 5.000.000 in, a 1.500.000 bill paid from the fund, 4.500.000 put away', async () => {
    // 1.500.000 every three months, due in December: 500.000 a month, December's bill paid from the fund.
    await saveBudgetAmounts(database, ws, { categoryAccountId: household.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 3, startsIn: '2026-12', fund: { accountId: pot.id } }] }, '2026-09-20');
    await move('2026-12-02', bank.id, pot.id, 5_000_000);
    await post('2026-12-15', household.id, 1_500_000, pot.id);
    const saved = await savedAndInvestedIn(database, ws, { from: DECEMBER[0], to: DECEMBER[1] }, { today: '2026-12-20' });
    const { split, putAway } = await read();
    expect(saved.savingsParts.intoSavingsMinor).toBe(3_500_000);
    expect(putAway.savingsMinor).toBe(4_500_000);
    // The fund's month is Essential: the bill 1.500.000 with the fund's row of 500.000 − 1.500.000.
    expect(split.essentialMinor).toBe(500_000);
    expect(saved.savingsParts.intoFundAccountsMinor).toBe(-1_000_000);
    expect(split.debtsSavingsMinor).toBe(4_500_000);
  });

  it('a fund-only account that paid its bill puts nothing away and takes nothing away', async () => {
    await saveBudgetAmounts(database, ws, { categoryAccountId: household.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 3, startsIn: '2026-12', fund: { accountId: pot.id } }] }, '2026-09-20');
    await move('2026-12-02', bank.id, pot.id, 500_000);
    await post('2026-12-15', household.id, 1_500_000, pot.id);
    await move('2026-12-16', bank.id, deposit.id, 1_000_000);
    const { split } = await read();
    expect(split.debtsSavingsMinor).toBe(1_000_000);
  });

  it('takes off no more than came in: 200.000 moved in against a 500.000 month leaves nothing put away, never less', async () => {
    await saveBudgetAmounts(database, ws, { categoryAccountId: household.id, amounts: [{ amountMinor: 3_000_000, frequency: 'months', every: 6, startsIn: '2027-05', fund: { accountId: pot.id } }] }, '2026-11-20');
    await move('2026-12-02', bank.id, pot.id, 200_000);
    await move('2026-12-03', bank.id, deposit.id, 1_000_000);
    const { split } = await read();
    expect(split.debtsSavingsMinor).toBe(1_000_000);
  });
});

describe('2b. take-home: each income category at nought at least', () => {
  it('a realized loss is not negative pay: a category below nought counts nought; a parent nets its own children', async () => {
    const losses = await createAccount(database, ws, { name: 'Realized gains', kind: 'income', subtype: 'category', currency: null });
    const investing = await createAccount(database, ws, { name: 'Investment income', kind: 'income', subtype: 'category', currency: null });
    const dividends = await createAccount(database, ws, { name: 'Dividends', kind: 'income', subtype: 'category', currency: null, parentId: investing.id });
    const sold = await createAccount(database, ws, { name: 'Sold at a loss', kind: 'income', subtype: 'category', currency: null, parentId: investing.id });
    await post('2026-12-10', losses.id, 500_000);
    await post('2026-12-11', dividends.id, -2_000_000);
    await post('2026-12-12', sold.id, 300_000);
    const { split, rows } = await read();
    // Pay 10.000.000, Realized gains −500.000 counted nought, Investment income 2.000.000 − 300.000.
    expect(split.incomeMinor).toBe(11_700_000);
    expect(rows.income.reduce((sum, row) => sum + row.amountBaseMinor, 0)).toBe(split.incomeMinor);
    // Realized gains is left out whole; Investment income keeps both its rows, netting to 1.700.000.
    expect(rows.income.map((row) => row.accountId)).not.toContain(losses.id);
  });
});

describe('2c. Cashflow\'s income bars read take-home the same way', () => {
  it('pay 10.000.000 and Realized gains −500.000 read 10.000.000 on the bars as in the split', async () => {
    const losses = await createAccount(database, ws, { name: 'Realized gains', kind: 'income', subtype: 'category', currency: null });
    await post('2026-12-10', losses.id, 500_000);
    const daily = await dailyTotalsIn(database, ws, 'income', ...DECEMBER, { excludeEvents: true, billMonths: true });
    const bars = spendingTrend(parsePeriod('2026')!, daily.days, { today: '2026-12-20', first: '2026-01-01' }).bars;
    const { split } = await read();
    expect(split.incomeMinor).toBe(10_000_000);
    expect(bars.find((bar) => bar.from === '2026-12-01')!.totalMinor).toBe(split.incomeMinor);
  });

  it('a parent nets its own children on the bars too: dividends 2.000.000 less a 300.000 loss', async () => {
    const investing = await createAccount(database, ws, { name: 'Investment income', kind: 'income', subtype: 'category', currency: null });
    const dividends = await createAccount(database, ws, { name: 'Dividends', kind: 'income', subtype: 'category', currency: null, parentId: investing.id });
    const sold = await createAccount(database, ws, { name: 'Sold at a loss', kind: 'income', subtype: 'category', currency: null, parentId: investing.id });
    await post('2026-12-11', dividends.id, -2_000_000);
    await post('2026-12-12', sold.id, 300_000);
    const daily = await dailyTotalsIn(database, ws, 'income', ...DECEMBER, { excludeEvents: true, billMonths: true });
    const bars = spendingTrend(parsePeriod('2026')!, daily.days, { today: '2026-12-20', first: '2026-01-01' }).bars;
    const { split } = await read();
    expect(split.incomeMinor).toBe(11_700_000);
    expect(bars.find((bar) => bar.from === '2026-12-01')!.totalMinor).toBe(split.incomeMinor);
  });
});
