import { transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAccount,
  createDatabase,
  createWorkspace,
  type Database,
  fundPaidRounds,
  inBook,
  linkSetAside,
  markSetAsideHeld,
  migrate,
  MIGRATIONS,
  monthBillItems,
  personalBook,
  planBillsMonthly,
  postTransaction,
  recordBillPayments,
  retickSetAsideMonth,
  saveExpenseTemplate,
  savedAndInvestedIn,
  setAsideMonths,
  setAsideViews,
  sinkingFundViews,
  stampSetAsideTicks,
  untickSetAsideMonth,
  type WorkspaceContext,
} from '../src/index';
import { createNodeExecutor, type NodeExecutor } from '../src/node';

/*
 * B + b1 (owner, 5 Dec 2026): a fund's saved total counts only what was really put by — opening, extras, and each month
 * ticked (a transfer linked, or Already in the account). Months begun before the update count by themselves (b1), and
 * one can be taken back. Nothing moves on update day. Invented: Car tax 2.400.000 a year, due September, saving 200.000
 * a month in City Savings from October 2026.
 */

let executor: NodeExecutor | undefined;
afterEach(() => {
  executor?.close();
  executor = undefined;
  vi.useRealTimers();
});

const M = 218_182;
const at = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00`));

/** A database stopped before 0151 (`upTo`), with the fund set on 5 October 2026 by a build before the update. */
async function world(upTo?: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-10-05');
  executor = createNodeExecutor();
  const database = createDatabase(executor);
  await migrate(database, upTo === undefined ? undefined : MIGRATIONS.filter((m) => m.version <= upTo));
  const created = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  const ws = inBook(created, (await personalBook(database, created)).id);
  const bank = (await createAccount(database, ws, { name: 'Salary account', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
  const savings = (await createAccount(database, ws, { name: 'City Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 3_000_000, openedOn: '2026-01-01' })).id;
  const roads = (await createAccount(database, ws, { name: 'Road tax', kind: 'expense', subtype: 'category', currency: null })).id;
  const bill = await saveExpenseTemplate(database, ws, { name: 'Car tax', categoryAccountId: roads, moneyAccountId: bank, amountMinor: 2_400_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 9, fund: { accountId: savings } });
  return { database, ws, bank, savings, roads, bill };
}

/** Every figure that reads a fund's saved total, on `today`. */
async function figures(database: Database, ws: WorkspaceContext, savings: string, today: string) {
  const fund = (await sinkingFundViews(database, ws, today))[0]!;
  return {
    saved: fund.savedMinor,
    monthly: fund.currentMonthlyMinor,
    account: (await setAsideViews(database, ws, { date: today }))[savings]?.setAsideMinor ?? null,
    savings: (await savedAndInvestedIn(database, ws, { from: '2026-10-01', to: today }, { today })).savingsMinor,
    plan: (await planBillsMonthly(database, ws, { today })).setAside.map((row) => row.minor),
  };
}

describe('update day (b1)', () => {
  it('reads every fund the same before and after 0151 and its stamp: saved, the account, Savings, the Plan', async () => {
    const { database, ws, savings } = await world(150);
    at('2026-12-05');
    const before = await figures(database, ws, savings, '2026-12-05');
    expect(before.saved).toBe(3 * M);
    expect(await migrate(database)).toContain(151);
    expect(await stampSetAsideTicks(database, ws, '2026-12-05')).toBe(1);
    expect(await stampSetAsideTicks(database, ws, '2026-12-05')).toBe(0);
    expect(await figures(database, ws, savings, '2026-12-05')).toEqual(before);
    // October to December count by themselves; January is the first month that needs its tick.
    expect((await setAsideMonths(database, ws, (await sinkingFundViews(database, ws, '2026-12-05'))[0]!.billId, '2026-12-05')).map((m) => [m.month, m.before, m.leftMinor])).toEqual([
      ['2026-12', true, 0],
      ['2026-11', true, 0],
      ['2026-10', true, 0],
    ]);
  });
});

describe('after the update (B)', () => {
  async function updated() {
    const w = await world(150);
    at('2026-12-05');
    await migrate(w.database);
    await stampSetAsideTicks(w.database, w.ws, '2026-12-05');
    return w;
  }

  it('January counts once ticked; the monthly figure never moves for a month not ticked; Spending carries what is owed', async () => {
    const w = await updated();
    at('2027-01-05');
    const jan = await figures(w.database, w.ws, w.savings, '2027-01-05');
    expect(jan).toMatchObject({ saved: 3 * M, monthly: M, account: 3 * M, plan: [M] });
    // Spending's January line: 200.000 to reserve.
    const item = async (month: string, today: string) => (await monthBillItems(w.database, w.ws, { month, today })).find((each) => each.kind === 'aside');
    expect(await item('2027-01', '2027-01-05')).toMatchObject({ minor: M, reservedMinor: 0 });
    // February: January was never put by — the line carries both, the Plan still plans one month.
    at('2027-02-05');
    expect(await item('2027-02', '2027-02-05')).toMatchObject({ minor: 2 * M, reservedMinor: 0 });
    expect((await figures(w.database, w.ws, w.savings, '2027-02-05')).plan).toEqual([M]);
    // January ticked by a transfer into City Savings: it counts, and February's line is February's alone.
    const transfer = await postTransaction(w.database, w.ws, { occurredOn: '2027-01-20', description: 'To savings', lines: transferLines({ fromAccountId: w.bank, toAccountId: w.savings, amountMinor: M, currency: 'IDR' }) });
    await linkSetAside(w.database, w.ws, { billId: w.bill, month: '2027-01', transactionId: transfer, today: '2027-02-05' });
    expect((await figures(w.database, w.ws, w.savings, '2027-02-05')).saved).toBe(4 * M);
    expect(await item('2027-02', '2027-02-05')).toMatchObject({ minor: M, reservedMinor: 0 });
    await markSetAsideHeld(w.database, w.ws, { billId: w.bill, month: '2027-02', today: '2027-02-05' });
    expect(await item('2027-02', '2027-02-05')).toMatchObject({ minor: M, reservedMinor: M });
    expect((await figures(w.database, w.ws, w.savings, '2027-02-05')).saved).toBe(5 * M);
  });

  it('a month before the update taken back ("Not reserved") is to reserve again; undone, it counts by itself', async () => {
    const w = await updated();
    await untickSetAsideMonth(w.database, w.ws, { billId: w.bill, month: '2026-10' });
    expect((await figures(w.database, w.ws, w.savings, '2026-12-05')).saved).toBe(2 * M);
    const october = (await setAsideMonths(w.database, w.ws, w.bill, '2026-12-05')).find((m) => m.month === '2026-10')!;
    expect(october).toMatchObject({ before: false, takenBack: true, leftMinor: M });
    // December's line carries October.
    expect((await monthBillItems(w.database, w.ws, { month: '2026-12', today: '2026-12-05' })).find((each) => each.kind === 'aside')).toMatchObject({ minor: 2 * M, reservedMinor: M });
    await retickSetAsideMonth(w.database, w.ws, { billId: w.bill, month: '2026-10' });
    expect((await figures(w.database, w.ws, w.savings, '2026-12-05')).saved).toBe(3 * M);
  });

  it('two stamps (her phone in December, his in March): the latest wins, so no month drops on update day (review ruling 6)', async () => {
    const w = await updated();
    // His phone, still on 0.5.21 until March, stamps then; its row arrives here.
    await w.database.db.run(sql`INSERT INTO set_aside_links (template_id, bill_month, link, transaction_id, workspace_id, amount_minor, created_at)
      VALUES (${w.bill}, '2027-04', 'from', NULL, ${w.ws.workspaceId}, 0, '2027-03-05')`);
    // January to March began before the last phone updated: they count by themselves.
    expect((await figures(w.database, w.ws, w.savings, '2027-03-05')).saved).toBe(6 * M);
  });

  it('a fund set after the update needs every month ticked, from its first', async () => {
    const w = await updated();
    const health = await saveExpenseTemplate(w.database, w.ws, { name: 'Health cover', categoryAccountId: w.roads, moneyAccountId: w.bank, amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 3, fund: { accountId: w.savings } });
    const fund = (await sinkingFundViews(w.database, w.ws, '2026-12-05')).find((each) => each.billId === health)!;
    expect(fund).toMatchObject({ savedMinor: 0, planSavedMinor: 400_000 });
  });

  it('paid by its fund, the round holds only what was put by: the rest of the payment is the month’s spending', async () => {
    const w = await updated();
    // Every month from January to August left unticked; September's payment from City Savings.
    at('2027-09-10');
    await recordBillPayments(w.database, w.ws, { paidOn: '2027-09-10', payments: [{ templateId: w.bill, billMonth: '2027-09', amountMinor: 2_400_000, moneyAccountId: w.savings }] });
    const round = [...(await fundPaidRounds(w.database.db, w.ws)).values()][0]!;
    // October to December, before the update: three months held.
    expect(round.heldMinor).toBe(3 * M);
  });
});
