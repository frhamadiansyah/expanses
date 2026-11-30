import { expenseLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { createAccount, createBook, ensureCategoryKeys, inBook, postTransaction, REIMBURSEMENT_MIN_APP_VERSION, uncategorisedIdOf } from '../../src/index';
import { exchange, linkedPair, MAC_ID, PHONE_ID, sameRows, send, type Device } from './devices';

// Each test builds two whole databases and their triggers: seconds on a busy machine, more than the default allows.
vi.setConfig({ testTimeout: 60_000 });

/*
 * Final review C1: the old flat Business list goes on open, but not while one of the owner's linked devices is on a
 * build before REIMBURSEMENT_MIN_APP_VERSION. That device still shows Software and can post onto it; had the phone
 * deleted Software, the Mac's purchase would fail the phone's foreign keys on apply and stop Mac-to-phone sync for good.
 * Invented figures.
 */

const SOFTWARE_ID = '0190bbbb-0000-7000-8000-00000000c0d1';
const AT = '2026-11-01T00:00:00.000Z';

const has = async (d: Device, id: string) => (await d.database.db.values(sql`SELECT 1 FROM accounts WHERE id = ${id}`)).length > 0;
const linesOn = async (d: Device, id: string) =>
  Number((await d.database.db.values<[number]>(sql`SELECT count(*) FROM entries e JOIN transactions t ON t.id = e.transaction_id WHERE t.status = 'posted' AND e.account_id = ${id}`))[0]![0]);

async function pairWithOldShop() {
  let shop = '';
  let bank = '';
  const pair = await linkedPair(async ({ database, ws }) => {
    shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR' });
    bank = (await createAccount(database, ws, { name: 'Test current', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 9_000_000, openedOn: '2026-01-01' })).id;
    // As the earlier app left a Business workspace: an old flat starter, Software, keyed and at the top.
    await database.db.run(sql`
      INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, icon, currency, valuation_mode, system_key, sort_order, archived_at, created_at)
      VALUES (${SOFTWARE_ID}, ${ws.workspaceId}, NULL, 'expense', 'category', 'Software', NULL, NULL, 'derived', 'biz.software', 6, NULL, ${AT})`);
    await database.db.run(sql`INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES (${SOFTWARE_ID}, ${ws.workspaceId}, ${shop})`);
    // The Devices list both copies start with: the phone on the new build, the Mac one behind.
    for (const [id, name, version] of [[PHONE_ID, 'iPhone', REIMBURSEMENT_MIN_APP_VERSION], [MAC_ID, 'Mac', '0.5.15']] as const) {
      await database.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES (${id}, ${name}, 'other', '{}', '{}', ${version}, ${AT})`);
    }
  });
  for (const d of [pair.phone, pair.mac]) {
    await d.database.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, ${d.deviceId}, 'book-1', 1, 0, 'active', ${AT})`);
  }
  return { ...pair, shop, bank };
}

describe('the old flat Business list while a linked device is behind', () => {
  it('stays on the phone while the Mac is on 0.5.15, so the Mac’s purchase on Software applies; goes once the Mac is current', async () => {
    const { phone, mac, shop, bank } = await pairWithOldShop();

    await ensureCategoryKeys(phone.database, phone.ws);
    expect(await has(phone, SOFTWARE_ID)).toBe(true);

    // The Mac, still on 0.5.15, files a purchase under Software.
    await postTransaction(mac.database, inBook(mac.ws, shop), {
      occurredOn: '2026-11-12',
      description: 'Design tool',
      lines: expenseLines({ categoryAccountId: SOFTWARE_ID, paymentAccountId: bank, amountMinor: 37_000, currency: 'IDR' }),
    });
    const applied = await send(mac, phone);
    expect(applied?.status).toBe('applied');
    expect(await linesOn(phone, SOFTWARE_ID)).toBe(1);

    // The Mac updates and says so in its own Devices row; the phone's next open moves the purchase and deletes Software.
    await mac.database.db.run(sql`UPDATE self_devices SET app_version = ${REIMBURSEMENT_MIN_APP_VERSION} WHERE device_id = ${MAC_ID}`);
    await exchange(mac, phone);
    await ensureCategoryKeys(phone.database, phone.ws);
    expect(await has(phone, SOFTWARE_ID)).toBe(false);
    expect(await linesOn(phone, await uncategorisedIdOf(shop, 'expense'))).toBe(1);

    await exchange(phone, mac);
    expect(await has(mac, SOFTWARE_ID)).toBe(false);
    expect(await linesOn(mac, await uncategorisedIdOf(shop, 'expense'))).toBe(1);
    expect(await sameRows(phone, mac)).toEqual([]);
  });
});
