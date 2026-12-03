import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adoptBillFundsOnOpen,
  createAccount,
  inBook,
  listBudgets,
  personalBook,
  saveBudgetAmounts,
  budgetSheetFor,
  recordBillPayments,
  saveExpenseTemplate,
  setAsideView,
  sinkingFundOf,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * One fund per cost (owner, 27 Nov 2026): a budget copied from a bill owns that bill's fund — budgets' funds travel to
 * both phones of a shared workspace, bills' stay on one. After school club: a bill and a budget, 1.500.000 every 6 months
 * from January. Every name and figure is invented.
 */

let current: TestDb | undefined;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-27T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
  current?.executor.close();
  current = undefined;
});

async function setup() {
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const tagihan = await createAccount(database, ws, { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 6_400_000, openedOn: '2026-01-01' });
  const bca = await createAccount(database, ws, { name: 'BCA Tahapan', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 12_400_000, openedOn: '2026-01-01' });
  const club = await createAccount(database, ws, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null });
  const bill = (fund: { accountId: string } | null | undefined, id?: string) =>
    saveExpenseTemplate(database, ws, { id, name: 'After school club', categoryAccountId: club.id, moneyAccountId: bca.id, amountMinor: 1_500_000, dayOfMonth: 8, repeat: 'months', repeatMonth: 1, repeatEvery: 6, fund });
  const budget = (billId: string) =>
    saveBudgetAmounts(database, ws, { categoryAccountId: club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', copiedFromTemplateId: billId }] }, '2026-11-27');
  const row = async (month: string) => (await listBudgets(database, ws, month)).find((r) => r.categoryAccountId === club.id)!;
  return { database, ws, tagihan, bca, club, bill, budget, row };
}

describe('a budget copied from a bill', () => {
  it('takes the bill\'s fund over on open, from what it had saved, and reads monthly', async () => {
    const { database, ws, bill, budget, row, tagihan } = await setup();
    const billId = await bill({ accountId: tagihan.id });
    // The bill's own fund: November and December for January, 750.000 each; November's is saved.
    expect(await sinkingFundOf(database, ws, billId)).toMatchObject({ monthlyMinor: 750_000, savedMinor: 750_000 });
    await budget(billId);
    expect(await adoptBillFundsOnOpen(database, ws, '2026-11-27')).toBe(1);
    expect(await sinkingFundOf(database, ws, billId)).toBeNull();
    const november = await row('2026-11');
    expect(november.amounts[0]!.fund).toEqual({ accountId: tagihan.id, startedMonth: '2026-11', openingMinor: 750_000 });
    // 750.000 left over December and January.
    expect(await row('2026-12')).toMatchObject({ planMinor: 375_000, setAsideMinor: 375_000 });
    expect(await row('2027-01')).toMatchObject({ planMinor: 375_000 });
    // The account still holds what the bill had saved, and the bill is the fund's.
    const view = (await setAsideView(database, ws, tagihan.id, { date: '2026-11-28' }))!;
    expect(view.funds).toEqual([expect.objectContaining({ billId, promisedMinor: 750_000, targetMinor: 1_500_000 })]);
    // Asking again changes nothing.
    expect(await adoptBillFundsOnOpen(database, ws, '2026-11-27')).toBe(0);
  });

  it('set on the budget\'s sheet, takes over from what the bill saved as Already saved; a figure typed over it is kept', async () => {
    const { database, ws, bill, club, row, tagihan } = await setup();
    const save = (billId: string, fund: { accountId: string; openingMinor?: number }) =>
      saveBudgetAmounts(database, ws, { categoryAccountId: club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', copiedFromTemplateId: billId, fund }] }, '2026-11-27');
    const billId = await bill({ accountId: tagihan.id });
    // An older sheet (no Already saved sent): the bill's 750.000, as before.
    await save(billId, { accountId: tagihan.id });
    expect((await row('2026-11')).amounts[0]!.fund).toEqual({ accountId: tagihan.id, startedMonth: '2026-11', openingMinor: 750_000 });
    current?.executor.close();

    const typed = await setup();
    const typedBill = await typed.bill({ accountId: typed.tagihan.id });
    await saveBudgetAmounts(
      typed.database,
      typed.ws,
      { categoryAccountId: typed.club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', copiedFromTemplateId: typedBill, fund: { accountId: typed.tagihan.id, openingMinor: 900_000 } }] },
      '2026-11-27',
    );
    expect((await typed.row('2026-11')).amounts[0]!.fund).toMatchObject({ openingMinor: 900_000 });
    expect(await sinkingFundOf(typed.database, typed.ws, typedBill)).toBeNull();
  });

  it('is set from the bill\'s settings too: one fund, moved or ended from either', async () => {
    const { database, ws, bill, budget, row, tagihan, bca } = await setup();
    const billId = await bill(undefined);
    await budget(billId);
    // Set on the bill: it is the budget's fund, and the bill keeps none of its own.
    await bill({ accountId: tagihan.id }, billId);
    expect(await sinkingFundOf(database, ws, billId)).toBeNull();
    expect((await row('2026-12')).amounts[0]!.fund).toEqual({ accountId: tagihan.id, startedMonth: '2026-11', openingMinor: 0 });
    expect(await row('2026-12')).toMatchObject({ planMinor: 750_000 });
    await bill({ accountId: bca.id }, billId);
    expect((await row('2026-12')).amounts[0]!.fund).toMatchObject({ accountId: bca.id, startedMonth: '2026-11' });
    await bill(null, billId);
    expect((await row('2026-12')).amounts[0]!.fund).toBeNull();
  });

  it('paid on a card from the fund: the fund\'s account pays the card, and the budget\'s fund lets the payment go by itself', async () => {
    const { database, ws, bill, budget, tagihan } = await setup();
    const card = await createAccount(database, ws, { name: 'Visa Contoh', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
    const billId = await bill(undefined);
    await budget(billId);
    await bill({ accountId: tagihan.id }, billId);
    vi.setSystemTime(new Date('2027-01-08T12:00:00'));
    const ids = await recordBillPayments(database, ws, { paidOn: '2027-01-08', payments: [{ templateId: billId, billMonth: '2027-01', amountMinor: 1_500_000, moneyAccountId: card.id, payCardFromFund: true }] });
    expect(ids).toHaveLength(2);
    // January: 750.000 set aside, the payment out of the fund — not counted again.
    const sheet = await budgetSheetFor(database, ws, '2027-01');
    const club = sheet.lines.find((each) => each.name === 'After school club')!;
    expect(club).toMatchObject({ capMinor: 750_000, totalMinor: 750_000, overMinor: 0 });
    expect((await setAsideView(database, ws, tagihan.id, { date: '2027-01-09' }))!.setAsideMinor).toBe(0);
  });

  it('puts the bill\'s own fund aside, never deleting it: its row and history are kept under a key of their own', async () => {
    const { database, ws, bill, budget, tagihan } = await setup();
    const billId = await bill({ accountId: tagihan.id });
    const entriesBefore = await database.db.values(sql`SELECT kind, amount_minor FROM sinking_fund_entries ORDER BY id`);
    await budget(billId);
    await adoptBillFundsOnOpen(database, ws, '2026-11-27');
    const kept = await database.db.values<[string, string, string, string | null]>(sql`SELECT bill_id, archived_reason, archived_bill_id, budget_amount_id FROM sinking_funds`);
    expect(kept).toHaveLength(1);
    expect(kept[0]![0]).toMatch(new RegExp(`^${billId}~`));
    expect(kept[0]!.slice(1, 3)).toEqual(['adopted', billId]);
    expect(kept[0]![3]).not.toBeNull();
    expect(await database.db.values(sql`SELECT kind, amount_minor FROM sinking_fund_entries ORDER BY id`)).toEqual(entriesBefore);
  });

  it('a bill whose round is due and unpaid keeps its own fund until paid; then its budget takes it over from nothing', async () => {
    const { database, ws, bill, budget, row, tagihan, club } = await setup();
    const billId = await bill({ accountId: tagihan.id });
    await budget(billId);
    // Set up in November but the budget arrives on 3 January: the bill's round is due this month and not paid.
    vi.setSystemTime(new Date('2027-01-03T12:00:00'));
    expect(await adoptBillFundsOnOpen(database, ws, '2027-01-03')).toBe(0);
    // Setting it on the budget's sheet now goes to the bill's fund, which stays the bill's.
    const amountId = (await row('2027-01')).amounts[0]!.id;
    await saveBudgetAmounts(database, ws, { categoryAccountId: club.id, amounts: [{ id: amountId, amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', copiedFromTemplateId: billId, fund: { accountId: tagihan.id } }] }, '2027-01-03');
    expect((await row('2027-01')).amounts[0]!.fund).toBeNull();
    expect(await sinkingFundOf(database, ws, billId, '2027-01-03')).toMatchObject({ savedMinor: 1_500_000 });
    expect((await setAsideView(database, ws, tagihan.id, { date: '2027-01-03' }))!.setAsideMinor).toBe(1_500_000);
    // Paid on 8 January: the bill's fund lets it go, as it always did (put aside, waiting for its budget).
    vi.setSystemTime(new Date('2027-01-08T12:00:00'));
    await recordBillPayments(database, ws, { paidOn: '2027-01-08', payments: [{ templateId: billId, billMonth: '2027-01', amountMinor: 1_500_000, moneyAccountId: tagihan.id }] });
    expect(await sinkingFundOf(database, ws, billId, '2027-01-08')).toBeNull();
    expect(await setAsideView(database, ws, tagihan.id, { date: '2027-01-08' })).toBeNull();
    // At the next open its budget takes it over from nothing, in the same account: 250.000 a month for July.
    vi.setSystemTime(new Date('2027-01-10T12:00:00'));
    expect(await adoptBillFundsOnOpen(database, ws, '2027-01-10')).toBe(1);
    expect((await row('2027-02')).amounts[0]!.fund).toEqual({ accountId: tagihan.id, startedMonth: '2027-01', openingMinor: 0 });
    expect(await row('2027-02')).toMatchObject({ planMinor: 250_000 });
    expect(await database.db.values(sql`SELECT archived_reason FROM sinking_funds`)).toEqual([['adopted']]);
  });
});
