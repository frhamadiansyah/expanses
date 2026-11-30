import { isReimbursementKey, reimbursementKey } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  categoryIdsByKey,
  categoryTotalsIn,
  createAccount,
  createBook,
  deleteBook,
  inBook,
  listTransactions,
  nativeBalances,
  netWorthAt,
  paidBack,
  personalBook,
  postTransaction,
  recordReimbursement,
  REIMBURSEMENT_MIN_APP_VERSION,
  ReimbursementDevicesBehindError,
  reimbursementSources,
  voidTransaction,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * Reimbursement: a Business or Work workspace pays the owner back for what the owner's own bank or card paid for it. Its
 * bank is not in the app, so the money arrives from the workspace's Reimbursement equity account: a transfer, filed in
 * that workspace, never spending or income. Invented names and figures throughout.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function world() {
  current = await setupDb();
  const { database, ws } = current;
  const personal = (await personalBook(database, ws)).id;
  const office = await createBook(database, ws, { name: 'Contoh Office', kind: 'work', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const shop = await createBook(database, ws, { name: 'Warung Contoh', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const family = await createBook(database, ws, { name: 'Home', kind: 'family', baseCurrency: 'IDR' });
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
  const dining = (await categoryIdsByKey(database, inBook(ws, office)))['food_beverage.restaurants']!;
  return { database, ws, personal, office, shop, family, bank, dining };
}
type World = Awaited<ReturnType<typeof world>>;

const record = (w: World, amountMinor: number, extra: Partial<Parameters<typeof recordReimbursement>[2]> = {}) =>
  recordReimbursement(w.database, w.ws, { bookId: w.office, intoAccountId: w.bank, amountMinor, date: '2026-11-20', ...extra });

const linesOf = (w: World, id: string) =>
  w.database.db.values<[string, string | null, number, string]>(sql`
    SELECT a.kind, a.system_key, e.amount_minor, e.currency FROM entries e JOIN accounts a ON a.id = e.account_id
     WHERE e.transaction_id = ${id} ORDER BY e.amount_minor`);

const reimbursementAccounts = (w: World) =>
  w.database.db.values<[string, string, string, string | null]>(sql`
    SELECT id, system_key, name, archived_at FROM accounts WHERE workspace_id = ${w.ws.workspaceId} AND system_key LIKE 'reimbursement:%'`);

async function linkMacBehind(w: World) {
  const at = '2026-11-01T00:00:00.000Z';
  await w.database.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, 'phone-1', 'book-1', 1, 0, 'active', ${at})`);
  for (const [id, name, version] of [['phone-1', 'iPhone', REIMBURSEMENT_MIN_APP_VERSION], ['mac-1', 'Mac', '0.5.15']] as const) {
    await w.database.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES (${id}, ${name}, 'other', '{}', '{}', ${version}, ${at})`);
  }
}

describe('the key', () => {
  it('names a Reimbursement account by its workspace', () => {
    expect(reimbursementKey('b1')).toBe('reimbursement:b1');
    expect(isReimbursementKey('reimbursement:b1')).toBe(true);
    expect(isReimbursementKey('reimbursement:')).toBe(false);
    expect(isReimbursementKey('balance_correction')).toBe(false);
    expect(isReimbursementKey(null)).toBe(false);
  });
});

describe('reimbursementSources', () => {
  it('lists the Business and Work workspaces only, in their order, with no account until the first one', async () => {
    const w = await world();
    expect(await reimbursementSources(w.database, w.ws)).toEqual([
      { bookId: w.office, bookName: 'Contoh Office', kind: 'work', accountId: null },
      { bookId: w.shop, bookName: 'Warung Contoh', kind: 'business', accountId: null },
    ]);
    const id = await record(w, 1_000_000_00);
    const accountId = (await reimbursementSources(w.database, w.ws))[0]!.accountId;
    const [line] = (await linesOf(w, id)).filter(([kind]) => kind === 'equity');
    expect(line?.[1]).toBe(reimbursementKey(w.office));
    expect(accountId).toBe((await reimbursementAccounts(w))[0]![0]);
  });

  it('offers none while a linked device is on an older build, and all once it is current (final review M1)', async () => {
    const w = await world();
    await linkMacBehind(w);
    expect(await reimbursementSources(w.database, w.ws)).toEqual([]);
    await w.database.db.run(sql`UPDATE self_devices SET app_version = ${REIMBURSEMENT_MIN_APP_VERSION} WHERE device_id = 'mac-1'`);
    expect((await reimbursementSources(w.database, w.ws)).map((s) => s.bookName)).toEqual(['Contoh Office', 'Warung Contoh']);
  });

  it('hides one shared with a household, and an archived one', async () => {
    const w = await world();
    await w.database.db.run(sql`INSERT INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${w.shop}, 'relay-1', 1, 'member-1', 'active', '2026-10-01T00:00:00Z')`);
    await w.database.db.run(sql`UPDATE books SET archived_at = '2026-11-01T00:00:00Z' WHERE id = ${w.office}`);
    expect(await reimbursementSources(w.database, w.ws)).toEqual([]);
  });
});

describe('a workspace that reads in another currency than the owner’s (final review I1)', () => {
  // No conversion yet: a reimbursement is in the owner's base currency and the workspace's spending in its own, so such
  // a workspace is never offered, never recorded, and its Paid back reads nothing.
  const usdOffice = (w: World) => createBook(w.database, w.ws, { name: 'Contoh Abroad', kind: 'work', baseCurrency: 'USD' });

  it('is left out of the sources', async () => {
    const w = await world();
    await usdOffice(w);
    expect((await reimbursementSources(w.database, w.ws)).map((s) => s.bookName)).toEqual(['Contoh Office', 'Warung Contoh']);
  });

  it('is refused by recordReimbursement, nothing written', async () => {
    const w = await world();
    const abroad = await usdOffice(w);
    const refused = await record(w, 100_00, { bookId: abroad }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'OTHER_CURRENCY' });
    expect((refused as Error).message).not.toMatch(/\byou(r)?\b/i);
    expect(await reimbursementAccounts(w)).toEqual([]);
  });

  it('reads nothing paid back, and says it does not pay back', async () => {
    const w = await world();
    await record(w, 400_000_00);
    // As if its currency changed after: the reimbursement stays in the ledger, Paid back leaves it out.
    await w.database.db.run(sql`UPDATE books SET base_currency = 'USD' WHERE id = ${w.office}`);
    expect(await paidBack(w.database, w.ws, w.office)).toEqual({ paidBackMinor: 0, spentMinor: 0, reimbursable: false });
  });
});

describe('recordReimbursement', () => {
  it('moves money from the workspace’s Reimbursement into the bank: no spending, no income, filed in the workspace', async () => {
    const w = await world();
    const rates = {};
    const before = await netWorthAt(w.database, w.ws, '2026-11-30', rates);
    const id = await record(w, 3_000_000_00, { note: 'October claim' });
    expect(await linesOf(w, id)).toEqual([
      ['equity', reimbursementKey(w.office), -3_000_000_00, 'IDR'],
      ['asset', null, 3_000_000_00, 'IDR'],
    ]);
    expect((await nativeBalances(w.database, w.ws))[w.bank]).toBe(3_000_000_00);
    // Net worth moves by the bank alone: the equity side is no debt.
    const after = await netWorthAt(w.database, w.ws, '2026-11-30', rates);
    expect(after.netWorthMinor! - before.netWorthMinor!).toBe(3_000_000_00);
    expect(after.liabilitiesMinor).toBe(before.liabilitiesMinor);
    // Filed in the workspace that paid it back, and listed there only.
    const [filed] = await w.database.db.values<[string]>(sql`SELECT book_id FROM book_transactions WHERE transaction_id = ${id}`);
    expect(filed?.[0]).toBe(w.office);
    expect((await listTransactions(w.database, inBook(w.ws, w.office))).map((t) => t.id)).toContain(id);
    expect((await listTransactions(w.database, inBook(w.ws, w.personal))).map((t) => t.id)).not.toContain(id);
    // Neither spending nor income anywhere.
    for (const kind of ['expense', 'income'] as const) {
      const totals = await categoryTotalsIn(w.database, inBook(w.ws, w.office), kind, '2026-11-01', '2026-11-30');
      expect(totals.rows).toEqual([]);
    }
    const [tx] = await w.database.db.values<[string]>(sql`SELECT description FROM transactions WHERE id = ${id}`);
    expect(tx?.[0]).toBe('October claim');
  });

  it('makes the account on first use and reuses it after', async () => {
    const w = await world();
    await record(w, 1_000_000_00);
    await record(w, 500_000_00);
    const rows = await reimbursementAccounts(w);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.slice(1)).toEqual([reimbursementKey(w.office), 'Reimbursement', null]);
    await recordReimbursement(w.database, w.ws, { bookId: w.shop, intoAccountId: w.bank, amountMinor: 200_000_00, date: '2026-11-21' });
    expect(await reimbursementAccounts(w)).toHaveLength(2);
  });

  it('an edit replaces the lines, and may move it to another workspace', async () => {
    const w = await world();
    const first = await record(w, 1_000_000_00);
    const edited = await record(w, 1_250_000_00, { transactionId: first, date: '2026-11-22' });
    expect(edited).not.toBe(first);
    const [status] = await w.database.db.values<[string]>(sql`SELECT status FROM transactions WHERE id = ${first}`);
    expect(status?.[0]).toBe('void');
    expect((await linesOf(w, edited)).map(([, , amount]) => amount)).toEqual([-1_250_000_00, 1_250_000_00]);
    expect((await nativeBalances(w.database, w.ws))[w.bank]).toBe(1_250_000_00);
    const moved = await recordReimbursement(w.database, w.ws, { bookId: w.shop, intoAccountId: w.bank, amountMinor: 1_250_000_00, date: '2026-11-22', transactionId: edited });
    const [filed] = await w.database.db.values<[string]>(sql`SELECT book_id FROM book_transactions WHERE transaction_id = ${moved}`);
    expect(filed?.[0]).toBe(w.shop);
    expect(await paidBack(w.database, w.ws, w.office)).toEqual({ paidBackMinor: 0, spentMinor: 0, reimbursable: true });
  });

  it('an edit names a reimbursement, nothing else', async () => {
    const w = await world();
    const pay = await postTransaction(w.database, inBook(w.ws, w.office), {
      occurredOn: '2026-11-10',
      description: 'Lunch',
      lines: [
        { accountId: w.dining, amountMinor: 100_000_00, currency: 'IDR' },
        { accountId: w.bank, amountMinor: -100_000_00, currency: 'IDR' },
      ],
    });
    await expect(record(w, 100_000_00, { transactionId: pay })).rejects.toMatchObject({ code: 'NOT_A_REIMBURSEMENT' });
  });

  it('refuses an account in another currency, one no transfer names, a shared workspace, a Personal one and no amount', async () => {
    const w = await world();
    const usd = (await createAccount(w.database, w.ws, { name: 'Bank Contoh USD', kind: 'asset', subtype: 'bank', currency: 'USD' })).id;
    await expect(record(w, 100_00, { intoAccountId: usd })).rejects.toMatchObject({ code: 'NOT_BASE_CURRENCY' });
    const loan = (await createAccount(w.database, w.ws, { name: 'Loan Contoh', kind: 'liability', subtype: 'loan', currency: 'IDR' })).id;
    await expect(record(w, 100_00, { intoAccountId: loan })).rejects.toMatchObject({ code: 'NOT_MONEY' });
    const house = (await createAccount(w.database, w.ws, { name: 'House', kind: 'asset', subtype: 'property', currency: 'IDR' })).id;
    await expect(record(w, 100_00, { intoAccountId: house })).rejects.toMatchObject({ code: 'NOT_MONEY' });
    await expect(record(w, 100_00, { bookId: w.personal })).rejects.toMatchObject({ code: 'NOT_A_SOURCE' });
    await expect(record(w, 100_00, { bookId: w.family })).rejects.toMatchObject({ code: 'NOT_A_SOURCE' });
    await expect(record(w, 0)).rejects.toMatchObject({ code: 'BAD_AMOUNT' });
    await w.database.db.run(sql`INSERT INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${w.office}, 'relay-1', 1, 'member-1', 'active', '2026-10-01T00:00:00Z')`);
    await expect(record(w, 100_00)).rejects.toMatchObject({ code: 'SHARED' });
    expect(await reimbursementAccounts(w)).toEqual([]);
  });

  it('pays a credit card directly (card › Pay › From › Reimbursement): the card owes less, nothing else moves', async () => {
    const w = await world();
    const card = (await createAccount(w.database, w.ws, { name: 'Card Contoh', kind: 'liability', subtype: 'credit_card', currency: 'IDR' })).id;
    const before = await netWorthAt(w.database, w.ws, '2026-11-30', {});
    const id = await record(w, 450_000_00, { intoAccountId: card });
    expect(await linesOf(w, id)).toEqual([
      ['equity', reimbursementKey(w.office), -450_000_00, 'IDR'],
      ['liability', null, 450_000_00, 'IDR'],
    ]);
    expect((await nativeBalances(w.database, w.ws))[card]).toBe(450_000_00);
    const after = await netWorthAt(w.database, w.ws, '2026-11-30', {});
    expect(after.netWorthMinor! - before.netWorthMinor!).toBe(450_000_00);
    expect(after.assetsMinor).toBe(before.assetsMinor);
  });

  it('is refused while a linked device is on an older build', async () => {
    const w = await world();
    await linkMacBehind(w);
    const refused = await record(w, 100_00).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ReimbursementDevicesBehindError);
    expect(refused).toMatchObject({ code: 'REIMBURSEMENT_DEVICES_BEHIND', devices: ['Mac'] });
    expect(await reimbursementAccounts(w)).toEqual([]);
  });
});

describe('paidBack', () => {
  it('all months: what the workspace spent, refunds netted, against what it paid back', async () => {
    const w = await world();
    const spend = (amount: number, on: string) =>
      postTransaction(w.database, inBook(w.ws, w.office), {
        occurredOn: on,
        description: 'Client lunch',
        lines: [
          { accountId: w.dining, amountMinor: amount, currency: 'IDR' },
          { accountId: w.bank, amountMinor: -amount, currency: 'IDR' },
        ],
      });
    await spend(2_500_000_00, '2026-09-12');
    await spend(1_900_000_00, '2026-10-03');
    await spend(-200_000_00, '2026-10-05'); // money back on a lunch
    await record(w, 2_000_000_00, { date: '2026-10-25' });
    await record(w, 1_000_000_00, { date: '2026-11-20' });
    // Another workspace's reimbursement is not this one's.
    await recordReimbursement(w.database, w.ws, { bookId: w.shop, intoAccountId: w.bank, amountMinor: 700_000_00, date: '2026-11-20' });
    expect(await paidBack(w.database, w.ws, w.office)).toEqual({ paidBackMinor: 3_000_000_00, spentMinor: 4_200_000_00, reimbursable: true });
    expect(await paidBack(w.database, w.ws, w.office, { from: '2026-10-01', to: '2026-10-31' })).toEqual({ paidBackMinor: 2_000_000_00, spentMinor: 1_700_000_00, reimbursable: true });
    expect(await paidBack(w.database, w.ws, w.shop)).toEqual({ paidBackMinor: 700_000_00, spentMinor: 0, reimbursable: true });
  });

  it('a deleted reimbursement is paid back no more', async () => {
    const w = await world();
    await record(w, 1_000_000_00);
    const id = (await listTransactions(w.database, inBook(w.ws, w.office)))[0]!.id;
    await voidTransaction(w.database, w.ws, id);
    expect((await paidBack(w.database, w.ws, w.office)).paidBackMinor).toBe(0);
  });
});

describe('deleting the workspace', () => {
  it('archives its Reimbursement account and takes its reimbursements back', async () => {
    const w = await world();
    await record(w, 1_000_000_00);
    await deleteBook(w.database, w.ws, w.office);
    const [row] = await reimbursementAccounts(w);
    expect(row?.[3]).not.toBeNull();
    expect((await nativeBalances(w.database, w.ws))[w.bank] ?? 0).toBe(0);
    expect(await reimbursementSources(w.database, w.ws)).toEqual([{ bookId: w.shop, bookName: 'Warung Contoh', kind: 'business', accountId: null }]);
  });

  it('one shared once is erased, and its Reimbursement account archived all the same', async () => {
    const w = await world();
    await record(w, 1_000_000_00);
    await w.database.db.run(sql`INSERT INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${w.office}, 'relay-1', 1, 'member-1', 'unshared', '2026-11-25T00:00:00Z')`);
    const result = await deleteBook(w.database, w.ws, w.office);
    expect(result.erased).toBe(true);
    const [row] = await reimbursementAccounts(w);
    expect(row?.[3]).not.toBeNull();
  });
});
