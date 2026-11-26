import { expenseLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  billDetail,
  billsInMonth,
  committedByCategory,
  createAccount,
  LedgerError,
  linkPurchaseToBill,
  listAccounts,
  monthlyBills,
  pauseBill,
  pauseWeeklyBill,
  postTransaction,
  RecurringError,
  recordBillPayments,
  resumeBill,
  resumeWeeklyBill,
  saveExpenseTemplate,
  skipBill,
  undoBillPayments,
  unpauseWeeklyBill,
  unresumeWeeklyBill,
  unskipBill,
  type Database,
  type WorkspaceContext,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * Skip, Pause and "next = N weeks after the last top-up" for a bill by weeks (owner's mockups, 26 Nov 2026). Invented: a
 * prepaid token of Rp 300.000 every 3 weeks from a debit account, started Fri 9 Oct 2026, bought 9 Oct, 30 Oct, 21 Nov.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

const TOKEN = 300_000;

async function setup() {
  current = await setupDb();
  const { database, ws } = current;
  const all = await listAccounts(database, ws);
  const electricity = all.find((a) => a.systemKey === 'utilities.electricity')!.id;
  const internetCategory = all.find((a) => a.systemKey === 'utilities.internet_provider')!.id;
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
  const token = await saveExpenseTemplate(database, ws, {
    name: 'Electricity',
    categoryAccountId: electricity,
    moneyAccountId: bank,
    amountMinor: TOKEN,
    dayOfMonth: 1,
    repeat: 'weeks',
    repeatEvery: 3,
    startsOn: '2026-10-09',
  });
  for (const paidOn of ['2026-10-09', '2026-10-30', '2026-11-21']) await pay(database, ws, token, paidOn);
  return { database, ws, electricity, internetCategory, bank, token };
}

const pay = (database: Database, ws: WorkspaceContext, templateId: string, paidOn: string) =>
  recordBillPayments(database, ws, { paidOn, payments: [{ templateId, billMonth: paidOn, amountMinor: TOKEN }] });

const weeksOf = async (database: Database, ws: WorkspaceContext, token: string, today: string) => (await billDetail(database, ws, token, today)).weeks!;

const datesIn = async (database: Database, ws: WorkspaceContext, token: string, month: string, today: string) =>
  (await billsInMonth(database, ws, month, today)).filter((r) => r.bill.id === token).map((r) => [r.month, r.state]);

const code = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (e) {
    if (e instanceof RecurringError || e instanceof LedgerError) return e.code;
    throw e;
  }
  return null;
};

describe('a bill by weeks, next date after the last top-up (rule C)', () => {
  it('says why its next date is that day', async () => {
    const { database, ws, token } = await setup();
    expect(await weeksOf(database, ws, token, '2026-11-26')).toMatchObject({ nextDue: '2026-12-12', anchor: { kind: 'paid', on: '2026-11-21' }, pausedSince: null, skipped: [], pauses: [] });
  });

  it('follows a top-up bought early, and says how early', async () => {
    const { database, ws, token } = await setup();
    await pay(database, ws, token, '2026-12-05');
    const weeks = await weeksOf(database, ws, token, '2026-12-05');
    expect(weeks).toMatchObject({ nextDue: '2026-12-26', anchor: { kind: 'paid', on: '2026-12-05' } });
    expect(weeks.dueBefore['2026-12-05']).toBe('2026-12-12');
    expect(weeks.dueBefore['2026-11-21']).toBe('2026-11-20');
  });
});

describe('skipping one top-up', () => {
  it('drops the date due, moves the next one N weeks after it, and Undo puts it back', async () => {
    const { database, ws, token, electricity } = await setup();
    await skipBill(database, ws, token, '2026-12-12');
    expect(await weeksOf(database, ws, token, '2026-11-26')).toMatchObject({ nextDue: '2027-01-02', afterNext: '2027-01-23', anchor: { kind: 'skipped', on: '2026-12-12' }, skipped: ['2026-12-12'] });
    // Still to pay and Wallet (bills in the month), and Budget (committed), no longer count it.
    expect(await datesIn(database, ws, token, '2026-12', '2026-11-26')).toEqual([['2026-12-12', 'skipped']]);
    expect(await datesIn(database, ws, token, '2027-01', '2026-11-26')).toEqual([
      ['2027-01-02', 'upcoming'],
      ['2027-01-23', 'upcoming'],
    ]);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));
    expect((await committedByCategory(database, ws)).committed[electricity]).toBeUndefined();
    // December's list: done with, as a skipped month is.
    expect((await monthlyBills(database, ws, '2026-12-10')).find((b) => b.id === token)).toMatchObject({ state: 'skipped', billMonth: '2027-01-02' });
    vi.useRealTimers();

    await unskipBill(database, ws, token, '2026-12-12');
    expect(await weeksOf(database, ws, token, '2026-11-26')).toMatchObject({ nextDue: '2026-12-12', skipped: [] });
    expect(await datesIn(database, ws, token, '2026-12', '2026-11-26')).toEqual([['2026-12-12', 'upcoming']]);
  });

  it('skipping twice changes nothing, and a month is refused', async () => {
    const { database, ws, token } = await setup();
    await skipBill(database, ws, token, '2026-12-12');
    await skipBill(database, ws, token, '2026-12-12');
    expect((await database.db.values(sql`SELECT month FROM bill_skips WHERE template_id = ${token}`)).length).toBe(1);
    expect(await code(skipBill(database, ws, token, '2026-12'))).toBe('WEEKS_SKIP_DAY');
  });

  it('a top-up on the skipped day is taken, and wins over the skip', async () => {
    const { database, ws, token } = await setup();
    await skipBill(database, ws, token, '2026-12-12');
    await pay(database, ws, token, '2026-12-12');
    expect(await weeksOf(database, ws, token, '2026-12-12')).toMatchObject({ nextDue: '2027-01-02', anchor: { kind: 'paid', on: '2026-12-12' }, skipped: [] });
    expect(await datesIn(database, ws, token, '2026-12', '2026-12-12')).toEqual([['2026-12-12', 'paid']]);
  });

  it('a day already paid is not skipped', async () => {
    const { database, ws, token } = await setup();
    expect(await code(skipBill(database, ws, token, '2026-11-21'))).toBe('ALREADY_SETTLED');
  });
});

describe('pausing in one tap', () => {
  async function away() {
    const s = await setup();
    await pay(s.database, s.ws, s.token, '2026-12-12');
    return s;
  }

  it('has nothing due from today, reads as paused, and Undo takes it back', async () => {
    const { database, ws, token, electricity } = await away();
    expect(await pauseWeeklyBill(database, ws, token, '2026-12-20')).toBe('2026-12-20');
    expect(await weeksOf(database, ws, token, '2026-12-20')).toMatchObject({ nextDue: null, afterNext: null, pausedSince: '2026-12-20', pauses: [{ from: '2026-12-20', until: null, endedBy: null, notDue: [] }] });
    expect((await monthlyBills(database, ws, '2026-12-20')).find((b) => b.id === token)).toMatchObject({ state: 'paused', billMonth: '2026-12-20', pausedUntil: null });
    expect(await datesIn(database, ws, token, '2027-01', '2026-12-20')).toEqual([]);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T10:00:00'));
    expect((await committedByCategory(database, ws)).committed[electricity]).toBeUndefined();
    vi.useRealTimers();
    // Nothing is due to skip while paused; pausing again changes nothing.
    expect(await code(skipBill(database, ws, token, '2027-01-02'))).toBe('WEEKS_PAUSED');
    expect(await pauseWeeklyBill(database, ws, token, '2026-12-22')).toBe('2026-12-20');

    await unpauseWeeklyBill(database, ws, token, '2026-12-20');
    expect(await weeksOf(database, ws, token, '2026-12-20')).toMatchObject({ nextDue: '2027-01-02', pausedSince: null, pauses: [] });
  });

  it('Resume counts N weeks from the day back, keeps the pause as one line, and Undo pauses it again', async () => {
    const { database, ws, token } = await away();
    await pauseWeeklyBill(database, ws, token, '2026-12-20');
    expect(await resumeWeeklyBill(database, ws, token, '2027-01-05')).toBe('2026-12-20');
    expect(await weeksOf(database, ws, token, '2027-01-05')).toMatchObject({
      nextDue: '2027-01-26',
      anchor: { kind: 'resumed', on: '2027-01-05' },
      pausedSince: null,
      pauses: [{ from: '2026-12-20', until: '2027-01-05', endedBy: 'resume', notDue: ['2027-01-02'] }],
    });
    expect(await datesIn(database, ws, token, '2027-01', '2027-01-05')).toEqual([['2027-01-26', 'upcoming']]);

    await unresumeWeeklyBill(database, ws, token, '2026-12-20');
    expect(await weeksOf(database, ws, token, '2027-01-05')).toMatchObject({ nextDue: null, pausedSince: '2026-12-20' });
  });

  it('resumeBill resumes a bill by weeks on the day too', async () => {
    const { database, ws, token } = await away();
    await pauseWeeklyBill(database, ws, token, '2026-12-20');
    await resumeBill(database, ws, token, '2027-01-05');
    expect((await weeksOf(database, ws, token, '2027-01-05')).nextDue).toBe('2027-01-26');
  });

  it('resumed the day it was paused, the pause is gone and no date moves', async () => {
    const { database, ws, token } = await away();
    await pauseWeeklyBill(database, ws, token, '2026-12-20');
    await resumeWeeklyBill(database, ws, token, '2026-12-20');
    expect(await weeksOf(database, ws, token, '2026-12-20')).toMatchObject({ nextDue: '2027-01-02', anchor: { kind: 'paid', on: '2026-12-12' }, pauses: [] });
  });

  it('a top-up recorded while paused resumes it on that day; undone, it is paused again', async () => {
    const { database, ws, token } = await away();
    await pauseWeeklyBill(database, ws, token, '2026-12-20');
    const [topUp] = await pay(database, ws, token, '2027-01-08');
    const weeks = await weeksOf(database, ws, token, '2027-01-08');
    expect(weeks).toMatchObject({ nextDue: '2027-01-29', anchor: { kind: 'paid', on: '2027-01-08' }, pausedSince: null, pauses: [{ from: '2026-12-20', until: '2027-01-08', endedBy: 'paid' }] });
    expect(weeks.dueBefore['2027-01-08']).toBeNull();
    expect((await monthlyBills(database, ws, '2027-01-08')).find((b) => b.id === token)?.state).toBe('upcoming');

    await undoBillPayments(database, ws, [topUp!]);
    expect((await weeksOf(database, ws, token, '2027-01-08')).pausedSince).toBe('2026-12-20');
  });

  it('a purchase linked to it while paused resumes it too', async () => {
    const { database, ws, token, electricity, bank } = await away();
    await pauseWeeklyBill(database, ws, token, '2026-12-20');
    const bought = await postTransaction(database, ws, {
      occurredOn: '2027-01-08',
      description: 'Token listrik',
      lines: expenseLines({ categoryAccountId: electricity, paymentAccountId: bank, amountMinor: TOKEN, currency: 'IDR' }),
    });
    await linkPurchaseToBill(database, ws, { templateId: token, billMonth: '2027-01-08', transactionId: bought, today: '2027-01-08' });
    expect(await weeksOf(database, ws, token, '2027-01-08')).toMatchObject({ nextDue: '2027-01-29', pausedSince: null });
  });

  it('a bill not by weeks is refused the one-tap pause, and its month pause is as it was', async () => {
    const { database, ws, internetCategory, bank } = await setup();
    const internet = await saveExpenseTemplate(database, ws, { name: 'Internet', categoryAccountId: internetCategory, moneyAccountId: bank, amountMinor: 385_000, dayOfMonth: 20, startsMonth: '2026-11' });
    expect(await code(pauseWeeklyBill(database, ws, internet, '2026-11-26'))).toBe('NOT_WEEKS');
    expect(await pauseBill(database, ws, internet, '2027-02', '2026-11-26')).toEqual(['2026-11', '2026-12', '2027-01']);
    expect((await monthlyBills(database, ws, '2026-11-26')).find((b) => b.id === internet)).toMatchObject({ state: 'paused', pausedUntil: '2027-02' });
    await resumeBill(database, ws, internet, '2026-12-02');
    expect(await database.db.values(sql`SELECT month, until_on FROM bill_pauses WHERE template_id = ${internet}`)).toEqual([['2026-11', null]]);
  });
});

describe('a bill by weeks changed back to monthly', () => {
  it('keeps its day-keyed skip and pause rows, and no month reads them', async () => {
    const { database, ws, token, electricity, bank } = await setup();
    await skipBill(database, ws, token, '2026-12-12');
    await pauseWeeklyBill(database, ws, token, '2026-12-20');
    await saveExpenseTemplate(database, ws, { id: token, name: 'Electricity', categoryAccountId: electricity, moneyAccountId: bank, amountMinor: TOKEN, dayOfMonth: 9, repeat: 'monthly' });
    const detail = await billDetail(database, ws, token, '2026-12-26');
    // (Its payments keep their days, as since 0128; the skip and the pause are not months of it.)
    expect(detail.history.map((r) => r.month)).not.toContain('2026-12-12');
    expect(detail.history.map((r) => r.month)).not.toContain('2026-12-20');
    expect(detail.history.find((r) => r.month === '2026-12')?.state).not.toBe('skipped');
    expect(detail.bill.pausedUntil).toBeNull();
    // Resuming the monthly bill takes back no day-keyed row: nothing is lost.
    await resumeBill(database, ws, token, '2026-12-26');
    expect(await database.db.values(sql`SELECT month FROM bill_pauses WHERE template_id = ${token}`)).toEqual([['2026-12-20']]);
    expect(await database.db.values(sql`SELECT month FROM bill_skips WHERE template_id = ${token}`)).toEqual([['2026-12-12']]);
  });
});
