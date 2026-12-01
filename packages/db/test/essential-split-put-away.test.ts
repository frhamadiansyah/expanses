import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AccountRow,
  createAccount,
  type Database,
  essentialSplitIn,
  postTransaction,
  recordTrade,
  saveAssetProfile,
  saveCategoryNeed,
  saveEarmark,
  saveGoal,
  savedAndInvestedIn,
  type WorkspaceContext,
} from '../src/index';
import { setupDb } from './helpers';

/*
 * Debts & savings is what was put away or paid on debts (owner, 1 Dec 2026, D1 "Saved so far"): the spending marked so,
 * and the money flow's Savings and Investments, read by the one reader every place uses. Every name and figure is invented.
 */

const DECEMBER = ['2026-12-01', '2026-12-31'] as const;

let database: Database;
let ws: WorkspaceContext;
let bank: AccountRow;
let pot: AccountRow;
let bond: AccountRow;
let salary: AccountRow;
let groceries: AccountRow;
let dining: AccountRow;
let instalment: AccountRow;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-04T09:00:00'));
  ({ database, ws } = await setupDb());
  bank = await createAccount(database, ws, { name: 'Bank Tiga', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 20_000_000, openedOn: '2026-11-01' });
  pot = await createAccount(database, ws, { name: 'Tabungan Empat', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  bond = await createAccount(database, ws, { name: 'Retail bond R9', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  salary = await createAccount(database, ws, { name: 'Pay', kind: 'income', subtype: 'category', currency: null });
  groceries = await createAccount(database, ws, { name: 'Pasar', kind: 'expense', subtype: 'category', currency: null });
  dining = await createAccount(database, ws, { name: 'Cafe', kind: 'expense', subtype: 'category', currency: null });
  instalment = await createAccount(database, ws, { name: 'Loan instalment', kind: 'expense', subtype: 'category', currency: null });
  await saveCategoryNeed(database, ws, groceries.id, 'essential');
  await saveCategoryNeed(database, ws, dining.id, 'lifestyle');
  await saveCategoryNeed(database, ws, instalment.id, 'debts_savings');
  await post('2026-12-01', salary.id, -15_000_000);
  await post('2026-12-02', groceries.id, 1_750_000);
  await post('2026-12-03', dining.id, 280_000);
});
afterEach(() => vi.useRealTimers());

function post(occurredOn: string, category: string, amountMinor: number) {
  return postTransaction(database, ws, {
    occurredOn,
    description: 'Invented',
    lines: [
      { accountId: category, amountMinor, currency: 'IDR' },
      { accountId: bank.id, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
}
const toPot = (amountMinor: number) =>
  postTransaction(database, ws, {
    occurredOn: '2026-12-03',
    description: 'To the pot',
    lines: [
      { accountId: pot.id, amountMinor, currency: 'IDR' },
      { accountId: bank.id, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
const read = async () => (await essentialSplitIn(database, ws, ...DECEMBER, { excludeEvents: true, eventsApart: true })).split;
const sumsToIncome = (split: Awaited<ReturnType<typeof read>>) => expect(split.essentialMinor + split.lifestyleMinor + split.debtsSavingsMinor + split.notSpentMinor).toBe(split.incomeMinor);

describe('Debts & savings: put away or paid on debts', () => {
  it('with nothing put away and no debt paid, is 0, and everything left is not spent yet', async () => {
    const split = await read();
    expect(split.debtsSavingsMinor).toBe(0);
    expect(split.notSpentMinor).toBe(12_970_000);
    expect(split.percents).toEqual({ essential: 12, lifestyle: 2, debtsSavings: 0, notSpent: 86 });
    sumsToIncome(split);
  });

  it('counts a move into a savings account', async () => {
    await toPot(1_000_000);
    const split = await read();
    expect(split.putAwayMinor).toBe(1_000_000);
    expect(split.debtsSavingsMinor).toBe(1_000_000);
    expect(split.notSpentMinor).toBe(11_970_000);
    sumsToIncome(split);
  });

  it('counts money reserved for a goal on an everyday account', async () => {
    const goalId = await saveGoal(database, ws, { name: 'Emergency fund', kind: 'emergency', growthBps: 0, returnBps: 200, stages: [{ name: 'Emergency fund', targetMinor: 60_000_000, targetMonths: null, dueOn: '2027-12-31' }] });
    await saveEarmark(database, ws, { goalId, accountId: bank.id, amountMinor: 2_000_000 });
    const split = await read();
    expect(split.debtsSavingsMinor).toBe(2_000_000);
    expect(split.notSpentMinor).toBe(10_970_000);
    sumsToIncome(split);
  });

  it('counts an investment bought, with its fee', async () => {
    await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-12-03', unitsMicro: 3_000_000, grossMinor: 3_000_000, feeMinor: 15_000, taxMinor: 0, cashAccountId: bank.id });
    const split = await read();
    expect(split.debtsSavingsMinor).toBe(3_015_000);
    sumsToIncome(split);
  });

  it('counts spending in a category marked Debts & savings', async () => {
    await post('2026-12-03', instalment.id, 500_000);
    const split = await read();
    expect(split.debtsSavingsSpentMinor).toBe(500_000);
    expect(split.debtsSavingsMinor).toBe(500_000);
    sumsToIncome(split);
  });

  it('reads the mockup month: 1.500.000 (10%) put away or paid, 11.470.000 (76%) not spent yet — what the money flow reads', async () => {
    await toPot(1_000_000);
    await post('2026-12-03', instalment.id, 500_000);
    const split = await read();
    expect(split.debtsSavingsMinor).toBe(1_500_000);
    expect(split.notSpentMinor).toBe(11_470_000);
    expect(split.percents).toEqual({ essential: 12, lifestyle: 2, debtsSavings: 10, notSpent: 76 });
    sumsToIncome(split);
    // The money flow's Savings and Investments over the same month: the same put-away figure.
    const saved = await savedAndInvestedIn(database, ws, { from: DECEMBER[0], to: DECEMBER[1] });
    expect(saved.savingsMinor + saved.investmentsMinor).toBe(split.putAwayMinor);
  });
});
