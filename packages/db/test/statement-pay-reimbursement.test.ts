import { expenseLines, statementCycleFor } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cardStatement,
  categoryTotalsIn,
  createAccount,
  createBook,
  createCardAccount,
  inBook,
  listAccounts,
  listTransactions,
  nativeBalances,
  payCardPurchases,
  personalBook,
  postTransaction,
  recordReimbursement,
  saveCardTerms,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * The statement's Select › Pay paid back by a workspace (owner, 3 Dec 2026): the chosen purchases marked paid, as any
 * statement payment marks them, by money that came from a Business or Work workspace's Reimbursement — a transfer,
 * filed in that workspace, never income, off Personal's Cashflow. Invented card, shops and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const NOVEMBER = statementCycleFor('2026-11-20', 20);
const TODAY = '2026-11-25';

async function world(cardCurrency = 'IDR') {
  current = await setupDb();
  const { database, ws } = current;
  const personal = (await personalBook(database, ws)).id;
  const office = await createBook(database, ws, { name: 'Contoh Office', kind: 'work', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const visa = await createCardAccount(database, ws, { name: 'Kartu Contoh', subtype: 'credit_card', currency: cardCurrency });
  await saveCardTerms(database, ws, { accountId: visa.id, statementDay: 20, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
  await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  const groceries = (await listAccounts(database, ws)).find((a) => a.systemKey === 'household.groceries')!.id;
  const buy = (occurredOn: string, description: string, amountMinor: number) =>
    postTransaction(database, ws, { occurredOn, description, lines: expenseLines({ categoryAccountId: groceries, paymentAccountId: visa.id, amountMinor, currency: cardCurrency }) });
  const pay = (ids: string[], more: Partial<Parameters<typeof payCardPurchases>[2]> = {}) =>
    payCardPurchases(database, ws, { cardAccountId: visa.id, reimbursementBookId: office, occurredOn: TODAY, purchaseTransactionIds: ids, today: TODAY, description: 'Credit card payment', ...more });
  const statement = () => cardStatement(database, ws, visa.id, NOVEMBER, TODAY);
  const paidBy = async (id: string) => (await statement()).lines.find((line) => line.transactionId === id && !line.instalment)!.paidBy;
  const balance = async () => (await nativeBalances(database, ws))[visa.id] ?? 0;
  return { database, ws, personal, office, visa, buy, pay, statement, paidBy, balance };
}

const linesOf = (w: Awaited<ReturnType<typeof world>>, id: string) =>
  w.database.db.values<[string, string | null, number]>(sql`
    SELECT a.kind, a.system_key, e.amount_minor FROM entries e JOIN accounts a ON a.id = e.account_id
     WHERE e.transaction_id = ${id} ORDER BY e.amount_minor`);

describe('the statement’s Pay paid back by a workspace', () => {
  it('marks exactly the chosen purchases paid, from the workspace’s Reimbursement, filed there, never income', async () => {
    const w = await world();
    const shoes = await w.buy('2026-11-03', 'Toko Sepatu Contoh', 450_000_00);
    const lunch = await w.buy('2026-11-05', 'Warung Makan Contoh', 125_000_00);
    const hotel = await w.buy('2026-11-08', 'Hotel Contoh', 900_000_00);
    expect(await w.balance()).toBe(-1_475_000_00);

    const payment = await w.pay([shoes, lunch]);
    expect(await w.paidBy(shoes)).toEqual({ transactionId: payment, paidOn: TODAY });
    expect(await w.paidBy(lunch)).toEqual({ transactionId: payment, paidOn: TODAY });
    expect(await w.paidBy(hotel)).toBeNull();
    // The card owes less by what was paid.
    expect(await w.balance()).toBe(-900_000_00);
    // The money came from the workspace's Reimbursement: equity, never income or spending.
    expect(await linesOf(w, payment)).toEqual([
      ['equity', `reimbursement:${w.office}`, -575_000_00],
      ['liability', null, 575_000_00],
    ]);
    // Filed in the workspace that paid it back, and listed there only.
    const [filed] = await w.database.db.values<[string]>(sql`SELECT book_id FROM book_transactions WHERE transaction_id = ${payment}`);
    expect(filed?.[0]).toBe(w.office);
    expect((await listTransactions(w.database, inBook(w.ws, w.office))).map((t) => t.id)).toContain(payment);
    expect((await listTransactions(w.database, inBook(w.ws, w.personal))).map((t) => t.id)).not.toContain(payment);
    for (const book of [w.personal, w.office]) {
      expect((await categoryTotalsIn(w.database, inBook(w.ws, book), 'income', '2026-11-01', '2026-11-30')).rows).toEqual([]);
    }
    const [tx] = await w.database.db.values<[string]>(sql`SELECT description FROM transactions WHERE id = ${payment}`);
    expect(tx?.[0]).toBe('Credit card payment');
  });

  it('pays part of one purchase with an amount of its own, as from a bank', async () => {
    const w = await world();
    const shoes = await w.buy('2026-11-03', 'Toko Sepatu Contoh', 450_000_00);
    const payment = await w.pay([shoes], { payMinor: 300_000_00 });
    expect(await w.paidBy(shoes)).toBeNull();
    expect((await w.statement()).cover[(await w.statement()).lines.find((l) => l.transactionId === shoes)!.key]).toMatchObject({ coveredMinor: 300_000_00, whole: false });
    const parts = await w.database.db.values<[string, string]>(sql`SELECT payment_transaction_id, purchase_transaction_id FROM card_part_payments`);
    expect(parts).toEqual([[payment, shoes]]);
  });

  it('an edit as a reimbursement keeps it one, filed in the workspace, and keeps the purchases paid', async () => {
    const w = await world();
    const shoes = await w.buy('2026-11-03', 'Toko Sepatu Contoh', 450_000_00);
    const payment = await w.pay([shoes]);
    const edited = await recordReimbursement(w.database, w.ws, { bookId: w.office, intoAccountId: w.visa.id, amountMinor: 450_000_00, date: '2026-11-26', note: 'Paid back', transactionId: payment });
    expect(await w.paidBy(shoes)).toEqual({ transactionId: edited, paidOn: '2026-11-26' });
    const [filed] = await w.database.db.values<[string]>(sql`SELECT book_id FROM book_transactions WHERE transaction_id = ${edited}`);
    expect(filed?.[0]).toBe(w.office);
    expect(await w.balance()).toBe(0);
  });

  it('an edit keeps its card as To: another account is refused, nothing changed; a new figure is allowed, as a statement payment’s', async () => {
    const w = await world();
    const bank = (await listAccounts(w.database, w.ws)).find((a) => a.name === 'Bank Contoh')!.id;
    const shoes = await w.buy('2026-11-03', 'Toko Sepatu Contoh', 300_000_00);
    const payment = await w.pay([shoes]);
    const refused = await recordReimbursement(w.database, w.ws, { bookId: w.office, intoAccountId: bank, amountMinor: 300_000_00, date: TODAY, transactionId: payment }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'PAYS_PURCHASES' });
    expect((refused as Error).message).not.toMatch(/\byou(r)?\b/i);
    expect(await w.paidBy(shoes)).toEqual({ transactionId: payment, paidOn: TODAY });
    expect(await w.balance()).toBe(0);
    expect((await nativeBalances(w.database, w.ws))[bank] ?? 0).toBe(0);
    // A part payment is held to its card the same way.
    const lunch = await w.buy('2026-11-05', 'Warung Makan Contoh', 125_000_00);
    const part = await w.pay([lunch], { payMinor: 50_000_00 });
    await expect(recordReimbursement(w.database, w.ws, { bookId: w.office, intoAccountId: bank, amountMinor: 50_000_00, date: TODAY, transactionId: part })).rejects.toMatchObject({ code: 'PAYS_PURCHASES' });
    // The figure may change on the card, as an edit of a statement payment from a bank may.
    const edited = await recordReimbursement(w.database, w.ws, { bookId: w.office, intoAccountId: w.visa.id, amountMinor: 350_000_00, date: TODAY, transactionId: payment });
    expect(await w.paidBy(shoes)).toEqual({ transactionId: edited, paidOn: TODAY });
  });

  it('a reimbursement that paid no purchase may still land elsewhere when edited', async () => {
    const w = await world();
    const bank = (await listAccounts(w.database, w.ws)).find((a) => a.name === 'Bank Contoh')!.id;
    const plain = await recordReimbursement(w.database, w.ws, { bookId: w.office, intoAccountId: w.visa.id, amountMinor: 100_000_00, date: TODAY });
    const moved = await recordReimbursement(w.database, w.ws, { bookId: w.office, intoAccountId: bank, amountMinor: 100_000_00, date: TODAY, transactionId: plain });
    expect((await nativeBalances(w.database, w.ws))[bank]).toBe(100_000_00);
    expect(moved).not.toBe(plain);
  });

  it('is refused for a card in another currency than the base, and with no source or two, nothing written', async () => {
    const w = await world('USD');
    // Refused before any purchase is read: a workspace pays back in the base currency alone.
    await expect(w.pay(['a-purchase'])).rejects.toMatchObject({ code: 'NOT_BASE_CURRENCY' });
    await expect(w.pay(['a-purchase'], { reimbursementBookId: undefined })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.pay(['a-purchase'], { fromAccountId: 'bank' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const made = await w.database.db.values(sql`SELECT id FROM accounts WHERE system_key LIKE 'reimbursement:%'`);
    expect(made).toEqual([]);
  });

  it('is refused from a workspace that does not pay back (Personal)', async () => {
    const w = await world();
    const shoes = await w.buy('2026-11-03', 'Toko Sepatu Contoh', 450_000_00);
    await expect(w.pay([shoes], { reimbursementBookId: w.personal })).rejects.toMatchObject({ code: 'NOT_A_SOURCE' });
    expect(await w.paidBy(shoes)).toBeNull();
  });
});
