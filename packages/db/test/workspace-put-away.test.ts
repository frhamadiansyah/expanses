import { transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AccountRow,
  assetValuesAt,
  bookInNetWorth,
  coretaxInputsFor,
  createAccount,
  createBook,
  type Database,
  deleteBook,
  replaceTrade,
  replaceTransaction,
  essentialSplitIn,
  inBook,
  listTrades,
  migrate,
  netWorthAt,
  netWorthSeries,
  personalBook,
  postTransaction,
  recordTrade,
  saveAssetProfile,
  savedAndInvestedIn,
  setBookInNetWorth,
  sheetInputsAt,
  type WorkspaceContext,
} from '../src/index';
import { setupDb } from './helpers';

/*
 * Each workspace's chart shows only what was recorded in it, and a Business workspace's Net worth switch (0145, owner
 * 2 Dec 2026). Every name and figure is invented.
 */

const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

let database: Database;
let root: WorkspaceContext;
let personal: WorkspaceContext;
let business: WorkspaceContext;
let bank: AccountRow;
let pot: AccountRow;
let bond: AccountRow;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-20T09:00:00'));
  ({ database, ws: root } = await setupDb());
  personal = inBook(root, (await personalBook(database, root)).id);
  business = inBook(root, await createBook(database, root, { name: 'Studio Kayu', kind: 'business', baseCurrency: 'IDR' }));
  bank = await createAccount(database, personal, { name: 'Bank Sembilan', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 90_000_000, openedOn: '2026-11-01' });
  pot = await createAccount(database, personal, { name: 'Tabungan Delapan', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  bond = await createAccount(database, personal, { name: 'Retail bond 2031', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, personal, { accountId: bond.id, assetKind: 'bond' });
});
afterEach(() => vi.useRealTimers());

const read = async (ws: WorkspaceContext) => {
  const saved = await savedAndInvestedIn(database, ws, DECEMBER, { today: '2026-12-20' });
  return { savingsMinor: saved.savingsMinor, investmentsMinor: saved.investmentsMinor };
};
const move = (ws: WorkspaceContext, amountMinor: number, file = true) =>
  postTransaction(database, ws, { occurredOn: '2026-12-03', description: 'Move', fileTransfer: file, lines: transferLines({ fromAccountId: bank.id, toAccountId: pot.id, amountMinor, currency: 'IDR' }) });
const buy = (ws: WorkspaceContext, grossMinor: number, bookId?: string) =>
  recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-12-04', unitsMicro: grossMinor, grossMinor, feeMinor: 0, taxMinor: 0, cashAccountId: bank.id, ...(bookId ? { bookId } : {}) });

describe('two workspaces, each with a trade and a move into savings', () => {
  it('each reads only its own; read across every workspace it is all there', async () => {
    await buy(personal, 10_000_000);
    await buy(business, 4_000_000);
    await move(personal, 1_500_000, false);
    await move(business, 700_000);
    expect(await read(personal)).toEqual({ savingsMinor: 1_500_000, investmentsMinor: 10_000_000 });
    expect(await read(business)).toEqual({ savingsMinor: 700_000, investmentsMinor: 4_000_000 });
    expect(await read(root)).toEqual({ savingsMinor: 2_200_000, investmentsMinor: 14_000_000 });
    // A business chart shows its own put-away (no longer held at nought).
    const split = await essentialSplitIn(database, business, DECEMBER.from, DECEMBER.to, { excludeEvents: true });
    expect(split.putAway).toEqual({ savingsMinor: 700_000, investmentsMinor: 4_000_000 });
  });

  it('a trade says its workspace: the open one, or the one the Buy form chose', async () => {
    await buy(personal, 1_000_000);
    await buy(personal, 2_000_000, business.bookId);
    expect((await listTrades(database, root)).map((t) => [t.grossMinor, t.bookId])).toEqual([
      [1_000_000, personal.bookId],
      [2_000_000, business.bookId],
    ]);
    expect((await read(business)).investmentsMinor).toBe(2_000_000);
    expect((await read(personal)).investmentsMinor).toBe(1_000_000);
  });

  it('a buy paid from savings in the business takes the savings out of the business, not out of Personal', async () => {
    await move(personal, 5_000_000, false);
    await recordTrade(database, business, { accountId: bond.id, kind: 'buy', occurredOn: '2026-12-06', unitsMicro: 3_000_000, grossMinor: 3_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: pot.id });
    expect(await read(personal)).toEqual({ savingsMinor: 5_000_000, investmentsMinor: 0 });
    const parts = await savedAndInvestedIn(database, business, DECEMBER, { today: '2026-12-20' });
    expect(parts.savingsParts.intoSavingsMinor).toBe(-3_000_000);
    expect(parts.investmentsMinor).toBe(3_000_000);
  });
});

describe('0145 on trades recorded before it', () => {
  it('gives each the workspace its transaction is filed in, else Personal', async () => {
    await buy(personal, 1_000_000);
    await buy(business, 2_000_000);
    // As a database before 0145 held them: no workspace on any trade.
    await database.execScript(`
      DROP TABLE shared_put_away; DROP TABLE book_accounts; DROP INDEX investment_trades_book;
      ALTER TABLE investment_trades DROP COLUMN book_id; ALTER TABLE books DROP COLUMN in_net_worth;
      DELETE FROM schema_migrations WHERE version = 145;`);
    // One of them had a line filed in the business (a sale's gain or tax line is what files a trade).
    const [, second] = await database.db.values<[string]>(sql`SELECT transaction_id FROM investment_trades ORDER BY gross_minor`);
    await database.db.run(sql`INSERT INTO book_transactions (transaction_id, workspace_id, book_id) VALUES (${second![0]}, ${root.workspaceId}, ${business.bookId!})`);
    expect(await migrate(database)).toEqual([145]);
    expect(await database.db.values(sql`SELECT gross_minor, book_id FROM investment_trades ORDER BY gross_minor`)).toEqual([
      [1_000_000, personal.bookId],
      [2_000_000, business.bookId],
    ]);
  });
});

describe("a Business workspace's Net worth switch", () => {
  let shop: AccountRow;
  let shopLoan: AccountRow;
  beforeEach(async () => {
    shop = await createAccount(database, business, { name: 'Studio account', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 20_000_000, openedOn: '2026-11-01' });
    shopLoan = await createAccount(database, business, { name: 'Studio loan', kind: 'liability', subtype: 'loan', currency: 'IDR', openingBalanceMinor: 5_000_000, openedOn: '2026-11-01' });
  });

  it('on by default: the Business accounts count, named for a Business group', async () => {
    expect(await bookInNetWorth(database, business.bookId!)).toBe(true);
    const worth = await netWorthAt(database, personal, '2026-12-20', {});
    expect(worth.netWorthMinor).toBe(90_000_000 + 20_000_000 - 5_000_000);
    const sheet = await sheetInputsAt(database, personal, '2026-12-20');
    expect(sheet.assets.find((row) => row.accountId === shop.id)?.business).toEqual({ bookId: business.bookId, name: 'Studio Kayu' });
    expect(sheet.assets.find((row) => row.accountId === bank.id)?.business).toBeUndefined();
    expect(sheet.liabilities.find((row) => row.accountId === shopLoan.id)?.business).toEqual({ bookId: business.bookId, name: 'Studio Kayu' });
  });

  it('off: left out of net worth, assets and debts everywhere but inside the Business workspace', async () => {
    await setBookInNetWorth(database, root, business.bookId!, false);
    expect(await bookInNetWorth(database, business.bookId!)).toBe(false);
    for (const ws of [personal, root]) {
      expect((await netWorthAt(database, ws, '2026-12-20', {})).netWorthMinor).toBe(90_000_000);
      const sheet = await sheetInputsAt(database, ws, '2026-12-20');
      expect(sheet.assets.map((row) => row.accountId)).not.toContain(shop.id);
      expect(sheet.liabilities.map((row) => row.accountId)).not.toContain(shopLoan.id);
      expect((await assetValuesAt(database, ws, '2026-12-20')).map((row) => row.accountId)).not.toContain(shop.id);
      expect((await netWorthSeries(database, ws, ['2026-12'], {}, '2026-12-20'))[0]!.netWorthMinor).toBe(90_000_000);
    }
    // Inside the Business workspace its own are still there.
    expect((await sheetInputsAt(database, business, '2026-12-20')).assets.map((row) => row.accountId)).toContain(shop.id);
    // On again: counted again.
    await setBookInNetWorth(database, root, business.bookId!, true);
    expect((await netWorthAt(database, personal, '2026-12-20', {})).netWorthMinor).toBe(105_000_000);
  });

  it('off: the Coretax harta and utang leave them out too (a separate company); on, they are there', async () => {
    const ids = async () => {
      const inputs = await coretaxInputsFor(database, personal, 2026);
      return [...inputs.cash, ...inputs.debts].map((row) => row.accountId);
    };
    expect(await ids()).toEqual(expect.arrayContaining([shop.id, shopLoan.id]));
    await setBookInNetWorth(database, root, business.bookId!, false);
    expect(await ids()).not.toContain(shop.id);
    expect(await ids()).not.toContain(shopLoan.id);
    expect(await ids()).toContain(bank.id);
  });

  it('only a Business workspace has the switch', async () => {
    await expect(setBookInNetWorth(database, root, personal.bookId!, false)).rejects.toThrow(/Business/);
  });

  it("an account added in Personal is the owner's, whatever the switch says", async () => {
    await setBookInNetWorth(database, root, business.bookId!, false);
    const later = await createAccount(database, personal, { name: 'Bank Sepuluh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 1_000_000, openedOn: '2026-12-01' });
    expect((await sheetInputsAt(database, personal, '2026-12-20')).assets.map((row) => row.accountId)).toContain(later.id);
  });
});

describe('I3: a workspace deleted', () => {
  it('its trades are Personal’s, its accounts the owner’s', async () => {
    await buy(business, 4_000_000);
    const shop = await createAccount(database, business, { name: 'Studio account', kind: 'asset', subtype: 'bank', currency: 'IDR' });
    expect(await database.db.values(sql`SELECT account_id FROM book_accounts`)).toEqual([[shop.id]]);
    await deleteBook(database, root, business.bookId!);
    expect((await listTrades(database, root)).map((t) => t.bookId)).toEqual([personal.bookId]);
    expect(await database.db.values(sql`SELECT count(*) FROM book_accounts`)).toEqual([[0]]);
    expect((await read(personal)).investmentsMinor).toBe(4_000_000);
  });

  it('an edit of a trade whose workspace is gone takes the open one', async () => {
    const { tradeId } = await buy(business, 2_000_000);
    await database.db.run(sql`UPDATE investment_trades SET book_id = 'gone-workspace' WHERE id = ${tradeId}`);
    await replaceTrade(database, personal, tradeId, { accountId: bond.id, kind: 'buy', occurredOn: '2026-12-04', unitsMicro: 2_000_000, grossMinor: 2_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: bank.id });
    expect((await listTrades(database, root)).map((t) => t.bookId)).toEqual([personal.bookId]);
  });
});

describe('M3: a buy moved to another workspace', () => {
  it('its trade follows its money: the buy counts in the workspace it was moved to', async () => {
    const { tradeId, transactionId } = await buy(personal, 3_000_000);
    await replaceTransaction(database, personal, transactionId!, {
      occurredOn: '2026-12-04',
      description: 'Bought Retail bond 2031',
      lines: transferLines({ fromAccountId: bank.id, toAccountId: bond.id, amountMinor: 3_000_000, currency: 'IDR' }),
      moveToBook: true,
      toBookId: business.bookId!,
    });
    const [trade] = await listTrades(database, root);
    expect(trade).toMatchObject({ id: tradeId, bookId: business.bookId });
    expect(trade!.transactionId).not.toBe(transactionId);
    expect(await database.db.values(sql`SELECT status FROM transactions WHERE id = ${trade!.transactionId}`)).toEqual([['posted']]);
    expect((await read(business)).investmentsMinor).toBe(3_000_000);
    expect((await read(personal)).investmentsMinor).toBe(0);
  });
});
