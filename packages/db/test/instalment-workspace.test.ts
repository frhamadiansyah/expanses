import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type AccountRow,
  budgetSheetFor,
  categoryIdsOfBook,
  createAccount,
  createBook,
  createDatabase,
  inBook,
  instalmentSpendingIn,
  listAccounts,
  listInstallments,
  listTrades,
  migrate,
  MIGRATIONS,
  periodFlows,
  personalBook,
  planDebtPayments,
  recordTrade,
  saveAssetProfile,
  saveCardTerms,
  saveInstallment,
  setInstallmentBook,
  type WorkspaceContext,
} from '../src/index';
import { createNodeExecutor, type NodeExecutor } from '../src/node';
import { setupDb, type TestDb } from './helpers';

/*
 * Each card instalment plan counts in one workspace (0147, owner 4 Dec 2026). Invented: a retail bond kept in the
 * shared Family workspace, bought with a Personal card for Rp 9.000.000 on 3 × Rp 3.000.000 from December (statement
 * day the 20th), paid back from Personal money.
 */

let current: TestDb | undefined;
let root: WorkspaceContext;
let personal: WorkspaceContext;
let family: WorkspaceContext;
let card: AccountRow;
let bond: AccountRow;

beforeEach(async () => {
  current = await setupDb();
  const { database } = current;
  root = current.ws;
  personal = inBook(root, (await personalBook(database, root)).id);
  family = inBook(root, await createBook(database, root, { name: 'Keluarga Tiga', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.bookId! }));
  card = await createAccount(database, personal, { name: 'Kartu Biru', kind: 'liability', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 0, openedOn: '2026-10-01' });
  await saveCardTerms(database, personal, { accountId: card.id, statementDay: 20, dueDay: 8, creditLimitMinor: null, annualFeeMinor: null });
  bond = await createAccount(database, family, { name: 'Retail bond 2030', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, family, { accountId: bond.id, assetKind: 'bond' });
});
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

/** The bond bought in Family with the card, then turned into 3 instalments from that buy. */
async function bondPlan(): Promise<string> {
  const { database } = current!;
  await recordTrade(database, family, { accountId: bond.id, kind: 'buy', occurredOn: '2026-11-06', unitsMicro: 9_000_000 * 1_000_000, grossMinor: 9_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: card.id });
  const buy = (await listTrades(database, root, { accountId: bond.id }))[0]!.transactionId!;
  return saveInstallment(database, family, { cardAccountId: card.id, description: 'Retail bond 2030', totalMinor: 9_000_000, months: 3, firstBilledMonth: '2026-12', transactionId: buy });
}

const debtIn = async (ws: WorkspaceContext, month = '2026-12') => (await budgetSheetFor(current!.database, ws, month)).debtPaymentsPlanMinor;
const linesIn = async (ws: WorkspaceContext, month = '2026-12') => (await planDebtPayments(current!.database, ws, month)).map((row) => [row.name, row.minor]);
const bookOf = async (planId: string) => (await listInstallments(current!.database, root)).find((plan) => plan.id === planId)!.bookId;

describe('a plan counts in its own workspace only', () => {
  it('made from a buy recorded in Family, it starts in Family: a debt payment there, not in Personal', async () => {
    const planId = await bondPlan();
    expect(await bookOf(planId)).toBe(family.bookId);
    expect(await debtIn(family)).toBe(3_000_000);
    expect(await linesIn(family)).toEqual([['Retail bond 2030', 3_000_000]]);
    expect(await debtIn(personal)).toBe(0);
    expect(await linesIn(personal)).toEqual([]);
  });

  it('moved to Personal, it counts in Personal and no longer in Family', async () => {
    const planId = await bondPlan();
    await setInstallmentBook(current!.database, family, planId, personal.bookId!);
    expect(await bookOf(planId)).toBe(personal.bookId);
    expect(await debtIn(personal)).toBe(3_000_000);
    expect(await linesIn(personal)).toEqual([['Retail bond 2030', 3_000_000]]);
    expect(await debtIn(family)).toBe(0);
    expect(await linesIn(family)).toEqual([]);
    // Cashflow's card repayments follow it too.
    expect((await instalmentSpendingIn(current!.database, personal, '2026-12-01', '2026-12-31')).repayments).toHaveLength(1);
    expect((await instalmentSpendingIn(current!.database, family, '2026-12-01', '2026-12-31')).repayments).toHaveLength(0);
  });

  it('no workspace of its own (a plan from before 0147) reads as Personal', async () => {
    const planId = await bondPlan();
    await current!.database.db.run(sql`UPDATE card_installments SET book_id = NULL WHERE id = ${planId}`);
    expect(await bookOf(planId)).toBeNull();
    expect(await debtIn(personal)).toBe(3_000_000);
    expect(await debtIn(family)).toBe(0);
  });

  it('a workspace that is no longer open reads as Personal', async () => {
    const planId = await bondPlan();
    await current!.database.db.run(sql`UPDATE books SET archived_at = '2026-12-01T00:00:00.000Z' WHERE id = ${family.bookId!}`);
    expect(await debtIn(personal)).toBe(3_000_000);
    expect(await bookOf(planId)).toBe(family.bookId);
  });

  it('read across every workspace, it counts once', async () => {
    await bondPlan();
    const flows = await periodFlows(current!.database, root, { from: '2026-12-01', to: '2027-02-28' });
    expect(flows).toMatchObject({ debtPaymentsMinor: 9_000_000, nonMortgageDebtPaymentsMinor: 9_000_000, debtPrincipalMinor: 9_000_000 });
    expect(flows.debtPaymentLines).toHaveLength(1);
  });

  it('a plan added while a workspace is open starts there; a move to a workspace not here is refused', async () => {
    const { database } = current!;
    const planId = await saveInstallment(database, family, { cardAccountId: card.id, description: 'Rice cooker', totalMinor: 1_200_000, months: 3, firstBilledMonth: '2026-12', countMode: 'at_purchase' });
    expect(await bookOf(planId)).toBe(family.bookId);
    const own = await saveInstallment(database, personal, { cardAccountId: card.id, description: 'Desk', totalMinor: 600_000, months: 3, firstBilledMonth: '2026-12', countMode: 'at_purchase' });
    expect(await bookOf(own)).toBe(personal.bookId);
    await expect(setInstallmentBook(database, personal, own, 'no-such-workspace')).rejects.toThrow(/not here/);
  });

  it('a plan counting Each month counts by its category, whatever its workspace says', async () => {
    const { database } = current!;
    const ofFamily = new Set(await categoryIdsOfBook(database, family.bookId!));
    const groceries = (await listAccounts(database, root)).find((a) => a.kind === 'expense' && ofFamily.has(a.id) && a.parentId !== null && a.systemKey !== null && !a.systemKey.includes('uncategorised'))!;
    const planId = await saveInstallment(database, personal, {
      cardAccountId: card.id,
      description: 'Fridge',
      totalMinor: 3_000_000,
      months: 3,
      firstBilledMonth: '2026-12',
      countMode: 'each_month',
      categoryAccountId: groceries.id,
      paidSoFar: 0,
    });
    expect(await bookOf(planId)).toBe(personal.bookId);
    const dec = { from: '2026-12-01', to: '2026-12-31' };
    expect((await periodFlows(database, family, dec)).spendingMinor).toBe(1_000_000);
    expect((await periodFlows(database, personal, dec)).spendingMinor).toBe(0);
    expect((await periodFlows(database, personal, dec)).debtPaymentsMinor).toBe(0);
  });
});

describe('migration 0147', () => {
  let executor: NodeExecutor | undefined;
  afterEach(() => {
    executor?.close();
    executor = undefined;
  });

  it('is version 147, adds book_id, and leaves every plan saved before it with none (Personal)', async () => {
    expect(MIGRATIONS.find((m) => m.version === 147)).toMatchObject({ name: 'instalment_workspace' });
    // 0146 is the Yearly budget's (feat/yearly-budget): a database may get either first, the migrator runs what is missing.
    executor = createNodeExecutor();
    const database = createDatabase(executor);
    await migrate(database, MIGRATIONS.filter((m) => m.version < 147));
    await database.execScript(`
      PRAGMA foreign_keys = OFF;
      INSERT INTO card_installments (id, workspace_id, card_account_id, transaction_id, description, total_minor, months, monthly_minor, first_billed_month, rate_bps, conversion_fee_minor, earns_points, created_at)
      VALUES ('p-old', 'w-1', 'c-1', NULL, 'Sofa', 6000000, 6, 1000000, '2026-12', 0, 0, 1, '2026-11-10');
      PRAGMA foreign_keys = ON;`);
    expect(await migrate(database)).toEqual([147]);
    expect(await database.db.values(sql`SELECT id, book_id FROM card_installments`)).toEqual([['p-old', null]]);
  });
});
