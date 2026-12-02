import { isoDate, monthPeriod, periodMonthOf, transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  createAccount,
  createBook,
  inBook,
  listTrades,
  migrate,
  personalBook,
  postTransaction,
  recordTrade,
  refreshAllPutAway,
  refreshPutAwayReserves,
  setBookMonthStart,
  saveAssetProfile,
  saveBudgetAmounts,
  saveEarmark,
  saveGoal,
  savedAndInvestedIn,
  setBookKind,
  shareGoal,
} from '../../src/index';
import { postTransactionTx } from '../../src/repos/ledger';
import { lineageOfTransaction, withCapturePaused } from '../../src/sync/capture';
import { refreshPutAwayTx } from '../../src/sync/put-away';
import { uuidv5 } from '../../src/sync/uuidv5';
import { categoryOf, type Device, Household, skipsOf } from './household';

/*
 * Review of the workspace put-away (2 Dec 2026): I1 nothing filed nowhere reaches a partner, even with Personal shared;
 * I2 a shared workspace's reserves read the same on both phones; I4 a put-away failure never undoes the save. Invented
 * names and figures; dates are this month's, as the reserves are worked out up to today.
 */

const BUILD = '0.5.18';
const TODAY = isoDate();
const MONTH = monthPeriod(periodMonthOf(TODAY));

const figures = async (d: Device, ws: Parameters<typeof savedAndInvestedIn>[1]) => {
  const saved = await savedAndInvestedIn(d.database, ws, MONTH, { today: TODAY });
  return { savingsMinor: saved.savingsMinor, investmentsMinor: saved.investmentsMinor, parts: saved.savingsParts };
};
const rowsOn = (d: Device) => d.database.db.values<[string, number]>(sql`SELECT kind, amount_minor FROM shared_put_away WHERE void = 0 ORDER BY kind, amount_minor`);

async function withBond(d: Device) {
  const vault = await createAccount(d.database, d.ws, { name: `${d.name} Tabungan`, kind: 'asset', subtype: 'savings', currency: 'IDR' });
  const bond = await createAccount(d.database, d.ws, { name: 'Retail bond 2031', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(d.database, d.ws, { accountId: bond.id, assetKind: 'bond' });
  return { vault: vault.id, bond: bond.id };
}

describe('I1: with the shared workspace being Personal itself', () => {
  async function personalShared() {
    const home = new Household();
    const a = await home.device('Fandri', undefined, 'IDR', BUILD);
    const b = await home.device('Dewi', undefined, 'IDR', BUILD);
    const bookId = await home.share(a);
    await home.join(b, a);
    await home.settle();
    return { home, a, b, bookId, ...(await withBond(a)) };
  }

  it('a move filed nowhere and a trade recorded with no workspace open are never sent; owner-wide they still count', async () => {
    const h = await personalShared();
    await postTransaction(h.a.database, h.a.ws, { occurredOn: TODAY, description: 'Private move', lines: transferLines({ fromAccountId: h.a.bank, toAccountId: h.vault, amountMinor: 900_000, currency: 'IDR' }) });
    await recordTrade(h.a.database, h.a.ws, { accountId: h.bond, kind: 'buy', occurredOn: TODAY, unitsMicro: 3_000_000, grossMinor: 3_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: h.a.bank });
    await h.home.settle();
    expect(await rowsOn(h.a)).toEqual([]);
    expect(await rowsOn(h.b)).toEqual([]);
    expect((await listTrades(h.a.database, h.a.ws)).map((t) => t.bookId)).toEqual([null]);
    for (const d of [h.a, h.b]) expect(await figures(d, inBook(d.ws, h.bookId))).toMatchObject({ savingsMinor: 0, investmentsMinor: 0 });
    expect(await figures(h.a, h.a.ws)).toMatchObject({ savingsMinor: 900_000, investmentsMinor: 3_000_000 });
  });

  it('what is filed in it, explicitly, is sent and counts on both phones', async () => {
    const h = await personalShared();
    const ws = inBook(h.a.ws, h.bookId);
    await postTransaction(h.a.database, ws, { occurredOn: TODAY, description: 'Put away', fileTransfer: true, lines: transferLines({ fromAccountId: h.a.bank, toAccountId: h.vault, amountMinor: 400_000, currency: 'IDR' }) });
    await recordTrade(h.a.database, ws, { accountId: h.bond, kind: 'buy', occurredOn: TODAY, unitsMicro: 2_000_000, grossMinor: 2_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: h.a.bank });
    await h.home.settle();
    for (const d of [h.a, h.b]) expect(await figures(d, inBook(d.ws, h.bookId))).toMatchObject({ savingsMinor: 400_000, investmentsMinor: 2_000_000 });
  });

  it('0145 never backfills a trade to a shared Personal', async () => {
    const h = await personalShared();
    await recordTrade(h.a.database, h.a.ws, { accountId: h.bond, kind: 'buy', occurredOn: TODAY, unitsMicro: 1_000_000, grossMinor: 1_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: h.a.bank });
    await h.a.database.execScript(`
      DROP TABLE shared_put_away; DROP TABLE book_accounts; DROP INDEX investment_trades_book;
      ALTER TABLE investment_trades DROP COLUMN book_id; ALTER TABLE books DROP COLUMN in_net_worth;
      DELETE FROM schema_migrations WHERE version = 145;`);
    expect(await migrate(h.a.database)).toEqual([145]);
    expect(await h.a.database.db.values(sql`SELECT book_id FROM investment_trades`)).toEqual([[null]]);
  });
});

describe('I1: a shared workspace made the Personal kind, the first Personal turned Business', () => {
  it('the fallback never lands on the shared one', async () => {
    const home = new Household();
    const a = await home.device('Fandri', undefined, 'IDR', BUILD);
    const b = await home.device('Dewi', undefined, 'IDR', BUILD);
    const first = (await personalBook(a.database, a.ws)).id;
    const family = await createBook(a.database, a.ws, { name: 'Rumah', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: first });
    // Rumah made the Personal kind, and the first Personal a Business: the fallback's first pick is now the one shared.
    await setBookKind(a.database, a.ws, family, 'personal');
    await setBookKind(a.database, a.ws, first, 'business');
    const { relayBookId } = await a.engine.shareBook(family, { memberId: a.memberId, memberName: 'Fandri', deviceName: 'Fandri’s phone' });
    home.bookId = family;
    home.relayBookId = relayBookId;
    await home.join(b, a);
    await home.settle();
    const { vault, bond } = await withBond(a);
    await postTransaction(a.database, a.ws, { occurredOn: TODAY, description: 'Private move', lines: transferLines({ fromAccountId: a.bank, toAccountId: vault, amountMinor: 700_000, currency: 'IDR' }) });
    await recordTrade(a.database, a.ws, { accountId: bond, kind: 'buy', occurredOn: TODAY, unitsMicro: 1_000_000, grossMinor: 1_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: a.bank });
    await home.settle();
    expect(await rowsOn(a)).toEqual([]);
    expect(await rowsOn(b)).toEqual([]);
    for (const d of [a, b]) expect(await figures(d, inBook(d.ws, family))).toMatchObject({ savingsMinor: 0, investmentsMinor: 0 });
  });
});

describe('I2: a shared goal and a shared budget fund, reserved on her own accounts', () => {
  it('both phones read the same Family savings, from her rows alone', async () => {
    const home = new Household();
    const her = await home.device('Fandri', undefined, 'IDR', BUILD);
    const him = await home.device('Dewi', undefined, 'IDR', BUILD);
    const personal = (await personalBook(her.database, her.ws)).id;
    const family = await createBook(her.database, her.ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
    const { relayBookId } = await her.engine.shareBook(family, { memberId: her.memberId, memberName: 'Fandri', deviceName: 'Fandri’s phone' });
    home.bookId = family;
    home.relayBookId = relayBookId;
    await home.join(him, her);
    await home.settle();
    const goalId = await saveGoal(her.database, her.ws, {
      name: 'School fees',
      kind: 'education',
      growthBps: 0,
      returnBps: 0,
      stages: [{ name: 'School fees', targetMinor: 40_000_000, targetMonths: null, dueOn: '2029-06-01' }],
    });
    await shareGoal(her.database, her.ws, goalId, family);
    // A goal of hers alone: never Family's.
    const own = await saveGoal(her.database, her.ws, { name: 'Holiday', kind: 'holiday', growthBps: 0, returnBps: 0, stages: [{ name: 'Holiday', targetMinor: 9_000_000, targetMonths: null, dueOn: '2028-01-01' }] });
    await home.settle();
    await saveEarmark(her.database, her.ws, { goalId, accountId: her.bank, amountMinor: 2_500_000 });
    await saveEarmark(her.database, her.ws, { goalId: own, accountId: her.cash, amountMinor: 600_000 });
    const groceries = await categoryOf(her.database, family, 'Groceries');
    await saveBudgetAmounts(her.database, inBook(her.ws, family), {
      categoryAccountId: groceries,
      amounts: [{ amountMinor: 1_200_000, frequency: 'months', every: 6, startsIn: periodMonthOf(TODAY), fund: { accountId: her.cash } }],
    }, TODAY);
    await home.settle();
    await home.settle();
    expect(await skipsOf(him.database)).toEqual([]);
    const hers = await figures(her, inBook(her.ws, family));
    const his = await figures(him, inBook(him.ws, family));
    expect(his).toEqual(hers);
    expect(hers.parts.goalReservesMinor).toBe(2_500_000);
    expect(hers.savingsMinor).toBeGreaterThanOrEqual(2_500_000);
    // Her own goal stays in her Personal chart.
    expect((await figures(her, inBook(her.ws, personal))).parts.goalReservesMinor).toBe(600_000);
  });
});

describe('I4: a put-away failure never undoes the save', () => {
  it('the buy is recorded; the row comes back on the next open', async () => {
    const home = new Household();
    const a = await home.device('Fandri', undefined, 'IDR', BUILD);
    const b = await home.device('Dewi', undefined, 'IDR', BUILD);
    const bookId = await home.share(a);
    await home.join(b, a);
    await home.settle();
    const { bond } = await withBond(a);
    await a.database.execScript(`CREATE TEMP TRIGGER put_away_fails BEFORE INSERT ON shared_put_away BEGIN SELECT RAISE(ABORT, 'invented failure'); END;`);
    await recordTrade(a.database, inBook(a.ws, bookId), { accountId: bond, kind: 'buy', occurredOn: TODAY, unitsMicro: 5_000_000, grossMinor: 5_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: a.bank });
    expect(await listTrades(a.database, a.ws)).toHaveLength(1);
    expect(await rowsOn(a)).toEqual([]);
    await a.database.execScript(`DROP TRIGGER put_away_fails;`);
    await refreshAllPutAway(a.database);
    expect(await rowsOn(a)).toEqual([['investment', 5_000_000]]);
    await home.settle();
    expect((await figures(b, inBook(b.ws, bookId))).investmentsMinor).toBe(5_000_000);
  });
});

describe('opening the app: the two refreshes stand apart', () => {
  it('rows of transactions failing still lets the reserve rows through, and the next open tries again', async () => {
    const home = new Household();
    const a = await home.device('Fandri', undefined, 'IDR', BUILD);
    const b = await home.device('Dewi', undefined, 'IDR', BUILD);
    const bookId = await home.share(a);
    await home.join(b, a);
    await home.settle();
    const { vault } = await withBond(a);
    const goalId = await saveGoal(a.database, a.ws, { name: 'School fees', kind: 'education', growthBps: 0, returnBps: 0, stages: [{ name: 'School fees', targetMinor: 30_000_000, targetMonths: null, dueOn: '2029-06-01' }] });
    await shareGoal(a.database, a.ws, goalId, bookId);
    await home.settle();
    await saveEarmark(a.database, a.ws, { goalId, accountId: a.bank, amountMinor: 1_500_000 });
    await postTransaction(a.database, inBook(a.ws, bookId), { occurredOn: TODAY, description: 'Put away', fileTransfer: true, lines: transferLines({ fromAccountId: a.bank, toAccountId: vault, amountMinor: 300_000, currency: 'IDR' }) });
    await a.database.db.run(sql`DELETE FROM shared_put_away`);
    await a.database.db.run(sql`DELETE FROM settings WHERE key LIKE 'sync.put-away-%'`);
    await a.database.execScript(`CREATE TEMP TRIGGER savings_fail BEFORE INSERT ON shared_put_away WHEN NEW.kind = 'savings' BEGIN SELECT RAISE(ABORT, 'invented failure'); END;`);
    await refreshAllPutAway(a.database);
    expect(await rowsOn(a)).toEqual([['goal_reserve', 1_500_000]]);
    await a.database.execScript(`DROP TRIGGER savings_fail;`);
    await refreshAllPutAway(a.database);
    expect(await rowsOn(a)).toEqual([['goal_reserve', 1_500_000], ['savings', 300_000]]);
  });
});

describe('the reserves fingerprint', () => {
  it('nothing changed: nothing worked out; a new month start: worked out again', async () => {
    const home = new Household();
    const a = await home.device('Fandri', undefined, 'IDR', BUILD);
    const b = await home.device('Dewi', undefined, 'IDR', BUILD);
    const bookId = await home.share(a);
    await home.join(b, a);
    await home.settle();
    const goalId = await saveGoal(a.database, a.ws, { name: 'School fees', kind: 'education', growthBps: 0, returnBps: 0, stages: [{ name: 'School fees', targetMinor: 30_000_000, targetMonths: null, dueOn: '2029-06-01' }] });
    await shareGoal(a.database, a.ws, goalId, bookId);
    await saveEarmark(a.database, a.ws, { goalId, accountId: a.bank, amountMinor: 1_500_000 });
    expect(await refreshPutAwayReserves(a.database, bookId)).toBeGreaterThan(0);
    expect(await refreshPutAwayReserves(a.database, bookId)).toBe(0);
    await setBookMonthStart(a.database, a.ws, bookId, 25);
    expect(await refreshPutAwayReserves(a.database, bookId)).toBeGreaterThan(0);
  });
});

describe('a lineage household sharing holds under another id', () => {
  it('the open and the flush name the same row: no second one', async () => {
    const home = new Household();
    const a = await home.device('Fandri', undefined, 'IDR', BUILD);
    const b = await home.device('Dewi', undefined, 'IDR', BUILD);
    const bookId = await home.share(a);
    await home.join(b, a);
    await home.settle();
    const { vault } = await withBond(a);
    // Written as apply writes (capture paused, so no row yet), then its lineage held under another id (D-A2's remap).
    const id = await a.database.transaction((tx) =>
      withCapturePaused(tx, () =>
        postTransactionTx(tx, inBook(a.ws, bookId), { occurredOn: TODAY, description: 'Put away', fileTransfer: true, lines: transferLines({ fromAccountId: a.bank, toAccountId: vault, amountMinor: 250_000, currency: 'IDR' }) }),
      ),
    );
    await a.database.db.run(sql`INSERT INTO sync_lineage (lineage_id, book_id, head_transaction_id, paid_by, paid_label) VALUES ('held-lineage-1', ${bookId}, ${id}, ${a.memberId}, 'Invented')`);
    expect(await lineageOfTransaction(a.database.db, id)).toBe('held-lineage-1');
    await refreshAllPutAway(a.database);
    const item = await uuidv5('6f1d2c3a-0145-5a5e-9c1e-7075742d6177', 'held-lineage-1:savings:IDR');
    expect(await a.database.db.values(sql`SELECT item_id, source_id, amount_minor FROM shared_put_away WHERE void = 0 AND kind = 'savings'`)).toEqual([[item, 'held-lineage-1', 250_000]]);
    await a.database.transaction((tx) => refreshPutAwayTx(tx, [{ bookId, memberId: a.memberId }], [id]));
    expect(await a.database.db.values(sql`SELECT item_id FROM shared_put_away WHERE kind = 'savings'`)).toEqual([[item]]);
  });
});

describe('M2: opening the app over a long history', () => {
  it('2.000 moves into savings in a shared workspace: well under a second, and nothing at all the next time', async () => {
    const home = new Household();
    const a = await home.device('Fandri', undefined, 'IDR', BUILD);
    const b = await home.device('Dewi', undefined, 'IDR', BUILD);
    const bookId = await home.share(a);
    await home.join(b, a);
    await home.settle();
    const { vault } = await withBond(a);
    const ws = inBook(a.ws, bookId);
    for (let i = 0; i < 2_000; i += 1) {
      const day = `2024-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`;
      await postTransaction(a.database, ws, { occurredOn: day, description: 'Put away', fileTransfer: true, lines: transferLines({ fromAccountId: a.bank, toAccountId: vault, amountMinor: 1_000 + i, currency: 'IDR' }) });
    }
    expect(Number((await a.database.db.values<[number]>(sql`SELECT count(*) FROM shared_put_away WHERE void = 0`))[0]![0])).toBe(2_000);
    // As a phone whose rows were never written: all of them again.
    await a.database.db.run(sql`DELETE FROM shared_put_away`);
    let started = performance.now();
    await refreshAllPutAway(a.database);
    const first = performance.now() - started;
    expect(Number((await a.database.db.values<[number]>(sql`SELECT count(*) FROM shared_put_away WHERE void = 0`))[0]![0])).toBe(2_000);
    started = performance.now();
    await refreshAllPutAway(a.database);
    const again = performance.now() - started;
    // Something changed since (the fingerprint differs): every row read again, none written.
    await a.database.db.run(sql`DELETE FROM settings WHERE key = 'sync.put-away-open'`);
    started = performance.now();
    await refreshAllPutAway(a.database);
    const reread = performance.now() - started;
    console.info(`refreshAllPutAway over 2.000 rows: ${Math.round(first)} ms writing all, ${Math.round(reread)} ms reading all, then ${Math.round(again)} ms`);
    expect(again).toBeLessThan(100);
    expect(reread).toBeLessThan(1_000);
    // Writing every row anew, each captured for the household (once: the first open after the update), is the one
    // slower case — about a second alone, more on a loaded machine.
    expect(first).toBeLessThan(10_000);
  }, 180_000);
});
