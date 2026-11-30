import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createBook, type Database, listBooks, personalBook, REIMBURSEMENT_MIN_APP_VERSION, ReimbursementDevicesBehindError, setBookKind } from '../src/index';
import { setupDb } from './helpers';

/** Links this install to the owner's other devices, as Link my devices leaves its tables: this one and `others`. */
async function linkDevices(db: Database, others: { id: string; name: string; version: string | null }[]): Promise<void> {
  const at = '2026-11-01T00:00:00.000Z';
  await db.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, 'phone-1', 'book-1', 1, 0, 'active', ${at})`);
  const all = [{ id: 'phone-1', name: 'iPhone', version: REIMBURSEMENT_MIN_APP_VERSION }, ...others];
  for (const device of all) {
    await db.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES (${device.id}, ${device.name}, 'other', '{}', '{}', ${device.version}, ${at})`);
  }
}

describe('changing a workspace’s kind', () => {
  it('moves it among business, family and personal and rewrites nothing else', async () => {
    const { database, ws } = await setupDb();
    const id = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR' });
    const before = (await listBooks(database, ws)).find((book) => book.id === id)!;

    await setBookKind(database, ws, id, 'family');
    const after = (await listBooks(database, ws)).find((book) => book.id === id)!;
    expect(after).toEqual({ ...before, kind: 'family' });

    await setBookKind(database, ws, id, 'personal');
    expect((await listBooks(database, ws)).find((book) => book.id === id)?.kind).toBe('personal');
  });

  it('refuses shared, an unknown workspace, and the only Personal', async () => {
    const { database, ws } = await setupDb();
    const id = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR' });
    await expect(setBookKind(database, ws, id, 'shared')).rejects.toMatchObject({ code: 'BAD_KIND' });
    await expect(setBookKind(database, ws, 'nope', 'family')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const personal = await personalBook(database, ws);
    await expect(setBookKind(database, ws, personal.id, 'business')).rejects.toMatchObject({ code: 'PERSONAL_BOOK' });
    expect((await personalBook(database, ws)).id).toBe(personal.id);
  });

  it('refuses a workspace that is shared', async () => {
    const { database, ws } = await setupDb();
    const id = await createBook(database, ws, { name: 'Joint', kind: 'shared', baseCurrency: 'IDR' });
    await expect(setBookKind(database, ws, id, 'family')).rejects.toMatchObject({ code: 'SHARED' });
  });
});

describe('a Work workspace', () => {
  it('is made, and a workspace becomes one', async () => {
    const { database, ws } = await setupDb();
    const job = await createBook(database, ws, { name: 'Job', kind: 'work', baseCurrency: 'IDR' });
    expect((await listBooks(database, ws)).find((book) => book.id === job)?.kind).toBe('work');
    const shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR' });
    await setBookKind(database, ws, shop, 'work');
    expect((await listBooks(database, ws)).find((book) => book.id === shop)?.kind).toBe('work');
  });

  it('is refused while a linked device is on an older build, naming it', async () => {
    const { database, ws } = await setupDb();
    const shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR' });
    await linkDevices(database, [{ id: 'mac-1', name: 'Mac', version: '0.5.15' }]);
    const made = await createBook(database, ws, { name: 'Job', kind: 'work', baseCurrency: 'IDR' }).catch((e: unknown) => e);
    expect(made).toBeInstanceOf(ReimbursementDevicesBehindError);
    expect(made).toMatchObject({ code: 'REIMBURSEMENT_DEVICES_BEHIND', devices: ['Mac'] });
    await expect(setBookKind(database, ws, shop, 'work')).rejects.toMatchObject({ code: 'REIMBURSEMENT_DEVICES_BEHIND', devices: ['Mac'] });
    expect((await listBooks(database, ws)).map((book) => book.kind)).not.toContain('work');
    // Other kinds are not held back.
    await setBookKind(database, ws, shop, 'family');
    // Updated, it goes.
    await database.db.run(sql`UPDATE self_devices SET app_version = ${REIMBURSEMENT_MIN_APP_VERSION} WHERE device_id = 'mac-1'`);
    await setBookKind(database, ws, shop, 'work');
    expect((await listBooks(database, ws)).find((book) => book.id === shop)?.kind).toBe('work');
  });
});
