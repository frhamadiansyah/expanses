import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccount, createBook, filedBookOf, inBook, LedgerError, personalBook, postTransaction, replaceTransaction } from '../src/index';
import { configureCapture } from '../src/sync/capture';
import { setupDb, type TestDb } from './helpers';

/*
 * Where a saved transaction is filed, as its Edit screen names it (fix 4 Dec 2026): a transfer moved from Business into
 * the shared Family workspace is Family's, though Business is open. And a move a shared workspace cannot take is
 * refused whole, never left filed nowhere. Invented names and figures.
 */
let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function world() {
  current = await setupDb();
  const { database, ws } = current;
  configureCapture(database, { standInDeviceId: true });
  const personal = (await personalBook(database, ws)).id;
  const business = await createBook(database, ws, { name: 'Usaha Contoh', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const family = await createBook(database, ws, { name: 'Keluarga Contoh', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const shop = await createBook(database, ws, { name: 'Toko Bersama', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  await database.db.run(sql`INSERT INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${family}, 'relay-1', 1, 'member-1', 'active', '2026-10-01T00:00:00Z')`);
  // Shared, but with no member on this phone: a transfer cannot be filed there.
  await database.db.run(sql`INSERT INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${shop}, 'relay-2', 1, '', 'active', '2026-10-01T00:00:00Z')`);
  const bank = await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 2_000_000, openedOn: '2026-10-01' });
  const savings = await createAccount(database, ws, { name: 'Tabungan Contoh', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 0, openedOn: '2026-10-01' });
  const lines = [
    { accountId: savings.id, amountMinor: 250_000, currency: 'IDR' },
    { accountId: bank.id, amountMinor: -250_000, currency: 'IDR' },
  ];
  const at = inBook(ws, business);
  const transfer = await postTransaction(database, at, { occurredOn: '2026-11-10', description: 'Pindah dana', lines, fileTransfer: true });
  return { database, ws, at, business, family, shop, lines, transfer };
}

describe('filedBookOf', () => {
  it('names the workspace a transfer was filed in, and the shared one it was moved into', async () => {
    const t = await world();
    expect(await filedBookOf(t.database, t.at, t.transfer)).toEqual({ id: t.business, name: 'Usaha Contoh' });
    const moved = await replaceTransaction(t.database, t.at, t.transfer, { occurredOn: '2026-11-10', description: 'Pindah dana', lines: t.lines, moveToBook: true, toBookId: t.family });
    // Read while Business is open: still Family's.
    expect(await filedBookOf(t.database, t.at, moved)).toEqual({ id: t.family, name: 'Keluarga Contoh' });
  });

  it('is null for a transfer filed nowhere', async () => {
    const t = await world();
    await t.database.db.run(sql`DELETE FROM book_transactions WHERE transaction_id = ${t.transfer}`);
    expect(await filedBookOf(t.database, t.at, t.transfer)).toBeNull();
  });
});

describe('moving a transfer a shared workspace cannot take', () => {
  it('is refused in plain words, and the transfer stays where it was', async () => {
    const t = await world();
    const move = replaceTransaction(t.database, t.at, t.transfer, { occurredOn: '2026-11-10', description: 'Pindah dana', lines: t.lines, moveToBook: true, toBookId: t.shop });
    await expect(move).rejects.toBeInstanceOf(LedgerError);
    await expect(move).rejects.toThrow('This transfer cannot be moved to Toko Bersama.');
    const [status] = await t.database.db.values<[string]>(sql`SELECT status FROM transactions WHERE id = ${t.transfer}`);
    expect(status).toEqual(['posted']);
    expect(await filedBookOf(t.database, t.at, t.transfer)).toEqual({ id: t.business, name: 'Usaha Contoh' });
  });
});
