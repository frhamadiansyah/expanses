import { describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { createAccount, devicesBehindPrivateFund, listAccounts, listBudgets, PRIVATE_FUND_MIN_APP_VERSION, runSharedBookRepairs, saveBudgetAmounts } from '../../src/index';
import { type Device, Household } from './household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * The gate on a fund's private account (PRIVATE_FUND_MIN_APP_VERSION): while one of her own linked devices (her Mac)
 * is on an older build, which would store her marker over her real account and copy it to her other devices, her
 * fund's account goes out as it always did — and R14 waits. Once every one of her devices says the version, the marker
 * goes out, and R14 replaces what was sent. Invented figures: After school club 1.500.000 every 6 months from January.
 *
 * Its first case sends an account id on purpose (the behaviour kept while the gate is shut), which the capture run's
 * privacy check would rightly call a leak: this file runs only in the default suite (vitest.capture.config.ts).
 */

const OLD = '0.5.16';

async function linkedDevices(d: Device, macVersion: string) {
  const at = '2026-11-01T00:00:00.000Z';
  await d.database.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, 'wife-phone', 'self-book', 1, 0, 'active', ${at})`);
  // Her phone is the seat: it keeps the household in step for her devices (link my devices).
  await d.database.db.run(sql`INSERT INTO settings (key, value) VALUES ('self.seat', 'wife-phone') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  for (const [id, name, version] of [['wife-phone', 'iPhone', PRIVATE_FUND_MIN_APP_VERSION], ['wife-mac', 'Mac', macVersion]] as const) {
    await d.database.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES (${id}, ${name}, 'other', '{}', '{}', ${version}, ${at})`);
  }
}

const macSays = (d: Device, version: string) => d.database.db.run(sql`UPDATE self_devices SET app_version = ${version} WHERE device_id = 'wife-mac'`);

const fundAccountOn = async (d: Device) =>
  (await d.database.db.values<[string | null]>(sql`SELECT fund_account_id FROM budget_amounts WHERE fund_started_month IS NOT NULL`)).map(([id]) => id);

describe("a fund's private account, while one of her own devices is on an older build", () => {
  it('goes out as it always did, and R14 waits; once her Mac updates, R14 sends the marker in its place', async () => {
    const home = new Household();
    const wife = await home.device('Wife', undefined, 'IDR', PRIVATE_FUND_MIN_APP_VERSION);
    const husband = await home.device('Husband', undefined, 'IDR', PRIVATE_FUND_MIN_APP_VERSION);
    await home.share(wife);
    await home.join(husband, wife);
    await home.settle();
    await linkedDevices(wife, OLD);
    expect(await devicesBehindPrivateFund(wife.database.db)).toEqual(['Mac']);
    const club = (await listAccounts(wife.database, wife.ws)).find((a) => a.systemKey === 'household.groceries')!.id;
    const tagihan = (await createAccount(wife.database, wife.ws, { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 6_400_000 })).id;
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: tagihan } }] }, '2026-11-27');
    await home.settle();

    // Her Mac would store a marker of hers over her account: the account goes as before.
    expect(await fundAccountOn(husband)).toEqual([tagihan]);
    expect((await runSharedBookRepairs(wife.database, home.bookId)).privateFunds).toBeNull();
    expect((await runSharedBookRepairs(wife.database, home.bookId)).privateFunds).toBeNull();

    await macSays(wife, PRIVATE_FUND_MIN_APP_VERSION);
    expect(await devicesBehindPrivateFund(wife.database.db)).toEqual([]);
    expect((await runSharedBookRepairs(wife.database, home.bookId)).privateFunds).toBe(1);
    await home.settle();
    expect(await fundAccountOn(husband)).toEqual([`private:${wife.memberId}`]);
    expect(await fundAccountOn(wife)).toEqual([tagihan]);
    for (const d of [wife, husband]) {
      expect((await listBudgets(d.database, d.ws, '2026-12')).find((row) => row.categoryAccountId === club)).toMatchObject({ planMinor: 750_000, setAsideMinor: 750_000 });
    }
    expect((await runSharedBookRepairs(wife.database, home.bookId)).privateFunds).toBeNull();
  });

  it('a device that never said its version holds it back too; a removed one does not', async () => {
    const home = new Household();
    const wife = await home.device('Wife', undefined, 'IDR', PRIVATE_FUND_MIN_APP_VERSION);
    await linkedDevices(wife, PRIVATE_FUND_MIN_APP_VERSION);
    await wife.database.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES ('wife-ipad', 'iPad', 'other', '{}', '{}', NULL, '2026-11-01T00:00:00.000Z')`);
    expect(await devicesBehindPrivateFund(wife.database.db)).toEqual(['iPad']);
    await wife.database.db.run(sql`UPDATE self_devices SET removed_at = '2026-11-02T00:00:00.000Z' WHERE device_id = 'wife-ipad'`);
    expect(await devicesBehindPrivateFund(wife.database.db)).toEqual([]);
  });
});
