import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import {
  billDetail,
  listAccounts,
  pauseBill,
  pauseWeeklyBill,
  phonesBehindWeeklyStops,
  RecurringError,
  recordBillPayments,
  resumeWeeklyBill,
  saveExpenseTemplate,
  skipBill,
  unpauseWeeklyBill,
  unskipBill,
  WEEKLY_STOPS_MIN_APP_VERSION,
} from '../../src/index';
import { type Device, Household, skipsOf } from './household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * Skip and Pause on a bill by weeks (2026-11-26), between two phones sharing a workspace. Invented: the electricity
 * token, Rp 300.000 every 3 weeks, bought 21 Nov and 12 Dec 2026.
 */

const BUILD = '0.5.10';
const OLDER = '0.5.9';
const TOKEN = 300_000;

async function household(husbandVersion: string) {
  const home = new Household();
  const wife = await home.device('Wife', undefined, 'IDR', BUILD);
  const husband = await home.device('Husband', undefined, 'IDR', husbandVersion);
  await home.share(wife);
  await home.join(husband, wife);
  await home.settle();
  const electricity = (await listAccounts(wife.database, wife.ws)).find((a) => a.systemKey === 'utilities.electricity')!.id;
  return { home, wife, husband, electricity };
}

const weekly = (d: Device, categoryAccountId: string) =>
  saveExpenseTemplate(d.database, d.ws, { name: 'Electricity', categoryAccountId, moneyAccountId: d.bank, amountMinor: TOKEN, dayOfMonth: 1, repeat: 'weeks', repeatEvery: 3, startsOn: '2026-11-21' });

const pay = (d: Device, templateId: string, paidOn: string) => recordBillPayments(d.database, d.ws, { paidOn, payments: [{ templateId, billMonth: paidOn, amountMinor: TOKEN }] });

const weeksOn = async (d: Device, token: string, today: string) => (await billDetail(d.database, d.ws, token, today)).weeks!;

describe('skip and pause of a bill by weeks in a shared workspace', () => {
  it('is the version after 0.5.9', () => {
    expect(WEEKLY_STOPS_MIN_APP_VERSION).toBe('0.5.10');
  });

  it('a skip and its undo reach the other phone', async () => {
    const { home, wife, husband, electricity } = await household(BUILD);
    const token = await weekly(wife, electricity);
    await home.settle();
    await pay(wife, token, '2026-11-21');
    await skipBill(wife.database, wife.ws, token, '2026-12-12');
    await home.settle();
    expect(await weeksOn(husband, token, '2026-11-26')).toMatchObject({ nextDue: '2027-01-02', anchor: { kind: 'skipped', on: '2026-12-12' }, skipped: ['2026-12-12'] });

    await unskipBill(husband.database, husband.ws, token, '2026-12-12');
    await home.settle();
    expect(await weeksOn(wife, token, '2026-11-26')).toMatchObject({ nextDue: '2026-12-12', skipped: [] });
    expect(await skipsOf(husband.database)).toEqual([]);
  });

  it('a pause, its resume and its day back reach the other phone; a pause undone is gone on both', async () => {
    const { home, wife, husband, electricity } = await household(BUILD);
    const token = await weekly(wife, electricity);
    await home.settle();
    await pay(wife, token, '2026-12-12');
    await pauseWeeklyBill(wife.database, wife.ws, token, '2026-12-20');
    await home.settle();
    expect(await weeksOn(husband, token, '2026-12-21')).toMatchObject({ nextDue: null, pausedSince: '2026-12-20' });

    // Resumed from the other phone: the day back travels as the pause's untilOn.
    await resumeWeeklyBill(husband.database, husband.ws, token, '2027-01-05');
    await home.settle();
    expect(await weeksOn(wife, token, '2027-01-05')).toMatchObject({ nextDue: '2027-01-26', anchor: { kind: 'resumed', on: '2027-01-05' }, pauses: [{ from: '2026-12-20', until: '2027-01-05' }] });
    expect(await wife.database.db.values(sql`SELECT month, until_on FROM bill_pauses WHERE template_id = ${token}`)).toEqual([['2026-12-20', '2027-01-05']]);

    await pauseWeeklyBill(wife.database, wife.ws, token, '2027-02-01');
    await home.settle();
    await unpauseWeeklyBill(wife.database, wife.ws, token, '2027-02-01');
    await home.settle();
    expect(await husband.database.db.values(sql`SELECT month FROM bill_pauses WHERE template_id = ${token} ORDER BY month`)).toEqual([['2026-12-20']]);
    expect(await skipsOf(husband.database)).toEqual([]);
  });

  it('a top-up on one phone while paused resumes the bill on both', async () => {
    const { home, wife, husband, electricity } = await household(BUILD);
    const token = await weekly(wife, electricity);
    await home.settle();
    await pay(wife, token, '2026-12-12');
    await pauseWeeklyBill(wife.database, wife.ws, token, '2026-12-20');
    await home.settle();
    await pay(husband, token, '2027-01-08');
    await home.settle();
    for (const d of [wife, husband]) expect(await weeksOn(d, token, '2027-01-08')).toMatchObject({ nextDue: '2027-01-29', pausedSince: null });
  });

  it('is refused while the other phone is on an older build, naming it; a monthly bill skips and pauses as ever', async () => {
    const { home, wife, electricity } = await household(OLDER);
    // A bill by weeks itself is read from 0.5.8, so the older phone still takes the bill.
    const token = await weekly(wife, electricity);
    await pay(wife, token, '2026-11-21');
    expect(await phonesBehindWeeklyStops(wife.database.db, home.bookId)).toEqual(["Husband's phone"]);
    for (const run of [skipBill(wife.database, wife.ws, token, '2026-12-12'), pauseWeeklyBill(wife.database, wife.ws, token, '2026-12-20')]) {
      const refused = await run.catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(RecurringError);
      expect((refused as RecurringError).code).toBe('WEEKS_STOP_PHONES_BEHIND');
      expect((refused as RecurringError).message).toBe("Update cicis on Husband's phone first: an older version cannot skip or pause a bill by weeks.");
    }
    // Nothing was written, so nothing waits to go.
    expect(await wife.database.db.values(sql`SELECT 1 FROM bill_skips WHERE template_id = ${token} UNION ALL SELECT 1 FROM bill_pauses WHERE template_id = ${token}`)).toEqual([]);
    expect((await weeksOn(wife, token, '2026-11-26')).nextDue).toBe('2026-12-12');

    const monthly = await saveExpenseTemplate(wife.database, wife.ws, { name: 'Internet', categoryAccountId: electricity, moneyAccountId: wife.bank, amountMinor: 385_000, dayOfMonth: 20, startsMonth: '2026-11' });
    await skipBill(wife.database, wife.ws, monthly, '2026-11');
    expect(await pauseBill(wife.database, wife.ws, monthly, '2027-01', '2026-11-26')).toEqual(['2026-12']);
  });
});
