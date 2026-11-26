import { incomeLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccount, inBook, listAccounts, personalBook, postTransaction, potAdditionIdsOf, replaceTransaction, saveUntilPayday, setPotAddition, untilPaydayFor, UntilPaydayError } from '../src/index';
import { setupDb, type TestDb } from './helpers';

/* Until payday (0136): the pot's settings and the side income added to it, kept on the workspace. Invented figures. */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const SETTINGS = { day: 25, weekend: 'before', potMinor: 4_000_000, potSource: 'manual', leaveOutBills: true, leaveOutEvents: false } as const;

async function workspace() {
  current = await setupDb();
  const { database } = current;
  const book = await personalBook(database, current.ws);
  const ws = inBook(current.ws, book.id);
  const bank = await createAccount(database, ws, { name: 'Bank Sentosa', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  const freelance = (await listAccounts(database, ws)).find((a) => a.systemKey === 'income.freelance')!.id;
  const earn = (occurredOn: string, amountMinor: number) =>
    postTransaction(database, ws, { occurredOn, description: 'Design job', lines: incomeLines({ incomeAccountId: freelance, depositAccountId: bank.id, amountMinor, currency: 'IDR' }) });
  return { database, ws, book, bank, freelance, earn };
}

describe('the settings', () => {
  it('are not set up until saved', async () => {
    const { database, ws } = await workspace();
    expect(await untilPaydayFor(database, ws)).toEqual({ settings: null, added: [] });
  });

  it('are kept on the workspace and read back', async () => {
    const { database, ws } = await workspace();
    await saveUntilPayday(database, ws, SETTINGS);
    expect((await untilPaydayFor(database, ws)).settings).toEqual(SETTINGS);
    await saveUntilPayday(database, ws, { ...SETTINGS, day: 31, weekend: 'after', potMinor: 0, leaveOutEvents: true });
    expect((await untilPaydayFor(database, ws)).settings).toEqual({ ...SETTINGS, day: 31, weekend: 'after', potMinor: 0, leaveOutEvents: true });
  });

  it('refuse a day that is not one of the month’s, a rule it does not know, or a pot below nothing', async () => {
    const { database, ws } = await workspace();
    await expect(saveUntilPayday(database, ws, { ...SETTINGS, day: 0 })).rejects.toBeInstanceOf(UntilPaydayError);
    await expect(saveUntilPayday(database, ws, { ...SETTINGS, day: 32 })).rejects.toThrow(/day of the month/);
    await expect(saveUntilPayday(database, ws, { ...SETTINGS, weekend: 'sunday' as never })).rejects.toThrow(/weekend/);
    await expect(saveUntilPayday(database, ws, { ...SETTINGS, potMinor: -1 })).rejects.toThrow(/pot/);
  });

  it('are nothing set up with no workspace open', async () => {
    const { database } = await workspace();
    expect((await untilPaydayFor(database, current!.ws)).settings).toBeNull();
    await expect(saveUntilPayday(database, current!.ws, SETTINGS)).rejects.toThrow(/workspace/);
  });

  it('a value this build does not read is read leniently', async () => {
    const { database, ws, book } = await workspace();
    await saveUntilPayday(database, ws, SETTINGS);
    await database.db.run(sql`UPDATE books SET payday_weekend = 'someday', payday_added = 'not json' WHERE id = ${book.id}`);
    expect(await untilPaydayFor(database, ws)).toEqual({ settings: { ...SETTINGS, weekend: 'before' }, added: [] });
  });
});

describe('the pot’s source (0137)', () => {
  it('is Manual until Automatic is chosen, kept in its own column', async () => {
    const { database, ws, book } = await workspace();
    const { potSource: _, ...older } = SETTINGS;
    // Saved without a source, as a build before 0137 did: Manual.
    await saveUntilPayday(database, ws, older);
    expect((await untilPaydayFor(database, ws)).settings?.potSource).toBe('manual');
    await saveUntilPayday(database, ws, { ...SETTINGS, potSource: 'automatic', potMinor: null });
    const [row] = await database.db.values<[string]>(sql`SELECT payday_pot_source FROM books WHERE id = ${book.id}`);
    expect(row?.[0]).toBe('automatic');
    // The typed pot is kept, so going back to Manual finds it.
    expect((await untilPaydayFor(database, ws)).settings).toEqual({ ...SETTINGS, potSource: 'automatic' });
    await saveUntilPayday(database, ws, { ...SETTINGS, potMinor: null, potSource: 'automatic', leaveOutEvents: true });
    expect((await untilPaydayFor(database, ws)).settings).toMatchObject({ potMinor: 4_000_000, leaveOutEvents: true });
  });

  it('Automatic needs no typed pot; Manual does', async () => {
    const { database, ws } = await workspace();
    await expect(saveUntilPayday(database, ws, { ...SETTINGS, potMinor: null })).rejects.toThrow(/pot/);
    await saveUntilPayday(database, ws, { ...SETTINGS, potMinor: null, potSource: 'automatic' });
    expect((await untilPaydayFor(database, ws)).settings).toEqual({ ...SETTINGS, potMinor: 0, potSource: 'automatic' });
    await expect(saveUntilPayday(database, ws, { ...SETTINGS, potSource: 'typed' as never })).rejects.toThrow(/Manual or Automatic/);
  });

  it('refuses a source the column does not hold', async () => {
    const { database, book } = await workspace();
    await expect(database.db.run(sql`UPDATE books SET payday_pot_source = 'typed' WHERE id = ${book.id}`)).rejects.toThrow();
  });
});

describe('Add to the pot', () => {
  it('keeps the row added, and takes it out again', async () => {
    const { database, ws, earn } = await workspace();
    const id = await earn('2026-12-03', 600_000);
    await setPotAddition(database, ws, { transactionId: id, on: '2026-12-03', add: true, periodFrom: '2026-11-25' });
    const [stable] = [...(await potAdditionIdsOf(database, [id])).values()];
    expect((await untilPaydayFor(database, ws)).added).toEqual([{ id: stable, on: '2026-12-03' }]);
    await setPotAddition(database, ws, { transactionId: id, on: '2026-12-03', add: false, periodFrom: '2026-11-25' });
    expect((await untilPaydayFor(database, ws)).added).toEqual([]);
  });

  it('an edited row keeps its addition: it is known by its lineage, not its row', async () => {
    const { database, ws, earn, freelance, bank } = await workspace();
    const id = await earn('2026-12-03', 600_000);
    await setPotAddition(database, ws, { transactionId: id, on: '2026-12-03', add: true, periodFrom: '2026-11-25' });
    const edited = await replaceTransaction(database, ws, id, {
      occurredOn: '2026-12-03',
      description: 'Design job, final',
      lines: incomeLines({ incomeAccountId: freelance, depositAccountId: bank.id, amountMinor: 650_000, currency: 'IDR' }),
    });
    expect(edited).not.toBe(id);
    const ids = await potAdditionIdsOf(database, [id, edited]);
    expect(ids.get(edited)).toBe(ids.get(id));
    expect((await untilPaydayFor(database, ws)).added.map((each) => each.id)).toEqual([ids.get(edited)]);
  });

  it('lets go of additions from before the period it is written in', async () => {
    const { database, ws, earn } = await workspace();
    const old = await earn('2026-11-10', 100_000);
    const now = await earn('2026-12-03', 200_000);
    await setPotAddition(database, ws, { transactionId: old, on: '2026-11-10', add: true, periodFrom: '2026-10-23' });
    await setPotAddition(database, ws, { transactionId: now, on: '2026-12-03', add: true, periodFrom: '2026-11-25' });
    expect((await untilPaydayFor(database, ws)).added.map((each) => each.on)).toEqual(['2026-12-03']);
  });
});
