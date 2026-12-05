import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAccount,
  createBook,
  deleteExpenseTemplate,
  inBook,
  listBudgets,
  budgetSheetFor,
  migrate,
  moveBudgetFundsOnOpen,
  paydayPotFor,
  planBillsMonthly,
  personalBook,
  putInSinkingExtra,
  recordBillPayments,
  runSharedBookRepairs,
  saveBudgetAmounts,
  savedAndInvestedIn,
  setBillFundAccount,
  setSinkingMonthSkipped,
  undoBillPayments,
  sinkingFundViews,
} from '../../src/index';
import { saveExpenseTemplate } from '../before-update';
import { billFundClashTx } from '../../src/sync/bill-funds';
import { SyncEngine } from '../../src/sync/engine';
import { categoryOf, type Device, Household, skipsOf } from './household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * A bill's sinking fund in a shared Family workspace (owner, 5 Dec 2026, "Family A"): both phones show the same fund,
 * Reserved, bar and monthly line; the account stays its holder's. Invented: Health insurance 1.200.000 a year, paid in
 * March, saved in Tabungan Tagihan (the wife's), 500.000 already reserved on 5 December 2026.
 */

const BUILD = '0.5.21';
const OLDER = '0.5.20';
const DAY = '2026-12-05';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${DAY}T09:00:00Z`));
});
afterEach(() => {
  vi.useRealTimers();
});

/** A phone on 0.5.20: its data stops at 0149 (no fund label columns), and it does not know the fund entities. */
async function asOlderSchema(d: Device) {
  await d.database.execScript(`ALTER TABLE sinking_funds DROP COLUMN account_label; ALTER TABLE sinking_funds DROP COLUMN account_currency; DELETE FROM schema_migrations WHERE version = 150;`);
}

async function update(d: Device) {
  expect(await migrate(d.database)).toEqual([150]);
  d.engine = new SyncEngine(d.database, d.transport, d.keys, undefined, { appVersion: BUILD, shareRecords: d.records });
}

async function household(options: { husband?: string; before?: (wife: Device, family: string) => Promise<void> } = {}) {
  const home = new Household();
  const wife = await home.device('Wife', undefined, 'IDR', BUILD);
  const husband = await home.device('Husband', undefined, 'IDR', options.husband ?? BUILD);
  if ((options.husband ?? BUILD) === OLDER) await asOlderSchema(husband);
  const personal = (await personalBook(wife.database, wife.ws)).id;
  const family = await createBook(wife.database, wife.ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  await options.before?.(wife, family);
  const { relayBookId } = await wife.engine.shareBook(family, { memberId: wife.memberId, memberName: 'Wife', deviceName: 'Wife’s phone' });
  home.bookId = family;
  home.relayBookId = relayBookId;
  await home.join(husband, wife);
  await home.settle();
  const fam = (d: Device) => inBook(d.ws, family);
  const tagihan = (
    await createAccount(wife.database, fam(wife), { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 6_000_000, openedOn: '2026-01-01' })
  ).id;
  return { home, wife, husband, family, fam, tagihan };
}

type House = Awaited<ReturnType<typeof household>>;

/** The bill on her phone, with its fund in her savings: its id is the same on his phone. */
async function insuranceWithFund(h: House, reserved: number | undefined = 500_000, account?: string): Promise<string> {
  const category = await categoryOf(h.wife.database, h.family, 'Groceries');
  const id = await saveExpenseTemplate(h.wife.database, h.fam(h.wife), {
    name: 'Health insurance',
    categoryAccountId: category,
    moneyAccountId: h.wife.bank,
    amountMinor: 1_200_000,
    dayOfMonth: 10,
    repeat: 'yearly',
    repeatMonth: 3,
    fund: { accountId: account ?? h.tagihan, ...(reserved === undefined ? {} : { alreadySavedMinor: reserved }) },
  });
  await h.home.settle();
  return id;
}

/** The fund as each phone reads it on its bill page: the same figures on both. */
async function fundOn(h: House, d: Device, billId: string, today = DAY) {
  const view = (await sinkingFundViews(d.database, h.fam(d), today)).find((each) => each.billId === billId);
  if (!view) return null;
  return {
    savedMinor: view.savedMinor,
    targetMinor: view.targetMinor,
    monthlyMinor: view.monthlyMinor,
    dueMonth: view.dueMonth,
    startedMonth: view.startedMonth,
    currency: view.currency,
    entries: view.entries.map((e) => ({ id: e.id, kind: e.kind, month: e.month, amountMinor: e.amountMinor })).sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/** Every fund row and entry of a phone, as they travel (the account aside: an id on hers, whose it is on his). */
async function rowsOf(d: Device) {
  const funds = await d.database.db.values(
    sql`SELECT bill_id, monthly_minor, started_month, extra_minor, created_at, monthly_custom, archived_at, archived_reason, archived_bill_id FROM sinking_funds ORDER BY bill_id`,
  );
  const entries = await d.database.db.values(sql`SELECT id, bill_id, kind, month, amount_minor, occurred_on, created_at FROM sinking_fund_entries ORDER BY id`);
  return { funds, entries };
}

describe("a Family bill's sinking fund on both phones", () => {
  it('reaches his phone: the same fund, Reserved and monthly line; her account named with whose it is, never its id', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    const hers = await fundOn(h, h.wife, bill);
    expect(hers).toMatchObject({ savedMinor: 733_334, monthlyMinor: 233_334, targetMinor: 1_200_000, dueMonth: '2027-03' });
    expect(await fundOn(h, h.husband, bill)).toEqual(hers);
    const his = (await sinkingFundViews(h.husband.database, h.fam(h.husband), DAY))[0]!;
    expect(his).toMatchObject({ accountId: `private:${h.wife.memberId}`, accountName: 'Tabungan Tagihan · Wife’s', accountHeld: false });
    expect((await sinkingFundViews(h.wife.database, h.fam(h.wife), DAY))[0]).toMatchObject({ accountId: h.tagihan, accountName: 'Tabungan Tagihan', accountHeld: true });
    expect(await h.husband.database.db.values(sql`SELECT 1 FROM sinking_funds WHERE account_id = ${h.tagihan}`)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
  });

  it('his ＋ Reserve reaches her phone: an entry on the fund, never a write on her account', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    const balances = await h.wife.database.db.values(sql`SELECT count(*) FROM entries`);
    await putInSinkingExtra(h.husband.database, h.fam(h.husband), bill, { amountMinor: 100_000, date: DAY, today: DAY });
    await h.home.settle();
    const hers = await fundOn(h, h.wife, bill);
    expect(hers?.entries.filter((e) => e.kind === 'extra')).toEqual([expect.objectContaining({ amountMinor: 100_000 })]);
    expect(hers?.savedMinor).toBe(733_334 + 100_000);
    expect(await fundOn(h, h.husband, bill)).toEqual(hers);
    // Nothing posted anywhere: the money stays in her account, only more of it reserved.
    expect(await h.wife.database.db.values(sql`SELECT count(*) FROM entries`)).toEqual(balances);
    expect(await skipsOf(h.wife.database)).toEqual([]);
  });

  it('on his phone the account cannot be changed nor the fund ended; Reserved and a skipped month can', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    const marker = `private:${h.wife.memberId}`;
    const category = await categoryOf(h.husband.database, h.family, 'Groceries');
    const save = (fund: { accountId: string; alreadySavedMinor?: number } | null) =>
      saveExpenseTemplate(h.husband.database, h.fam(h.husband), {
        id: bill,
        name: 'Health insurance',
        categoryAccountId: category,
        moneyAccountId: h.husband.bank,
        amountMinor: 1_200_000,
        dayOfMonth: 10,
        repeat: 'yearly',
        repeatMonth: 3,
        fund,
      });
    await expect(setBillFundAccount(h.husband.database, h.fam(h.husband), bill, h.husband.bank, DAY)).rejects.toMatchObject({ code: 'FUND_ACCOUNT_PRIVATE' });
    await expect(setBillFundAccount(h.husband.database, h.fam(h.husband), bill, null, DAY)).rejects.toMatchObject({ code: 'FUND_ACCOUNT_PRIVATE' });
    await expect(save({ accountId: h.husband.bank })).rejects.toMatchObject({ code: 'FUND_ACCOUNT_PRIVATE' });
    await expect(save(null)).rejects.toMatchObject({ code: 'FUND_ACCOUNT_PRIVATE' });
    // As his bill Settings saves it: the fund's account as it reads there, a new Reserved.
    await save({ accountId: marker, alreadySavedMinor: 600_000 });
    await setSinkingMonthSkipped(h.husband.database, h.fam(h.husband), bill, '2026-12', true, DAY);
    await h.home.settle();
    const hers = await fundOn(h, h.wife, bill);
    expect(hers?.entries.filter((e) => e.kind === 'opening')).toEqual([expect.objectContaining({ amountMinor: 600_000 })]);
    expect(hers?.entries.some((e) => e.kind === 'skip' && e.month === '2026-12')).toBe(true);
    expect(await fundOn(h, h.husband, bill)).toEqual(hers);
    expect((await sinkingFundViews(h.wife.database, h.fam(h.wife), DAY))[0]?.accountId).toBe(h.tagihan);
    expect((await sinkingFundViews(h.husband.database, h.fam(h.husband), DAY))[0]?.accountId).toBe(marker);
  });

  it('Stop this bill on his phone puts her fund aside as ended on both phones: nothing deleted, every entry kept', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    await putInSinkingExtra(h.wife.database, h.fam(h.wife), bill, { amountMinor: 25_000, date: DAY, today: DAY });
    await h.home.settle();
    const entries = (await rowsOf(h.wife)).entries.length;
    await deleteExpenseTemplate(h.husband.database, h.fam(h.husband), bill);
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      const funds = await d.database.db.values<[string, string | null, string | null]>(sql`SELECT bill_id, archived_reason, archived_bill_id FROM sinking_funds`);
      expect(funds).toEqual([[expect.stringMatching(new RegExp(`^${bill}~`)), 'ended', bill]]);
      expect((await rowsOf(d)).entries).toHaveLength(entries);
      expect(await d.database.db.values(sql`SELECT count(*) FROM sinking_fund_entries WHERE bill_id = ${bill}`)).toEqual([[0]]);
    }
    // No fund runs on either phone any more (her account's money is free again); the round put aside keeps its money.
    for (const d of [h.wife, h.husband]) {
      expect(await sinkingFundViews(d.database, h.fam(d), DAY)).toEqual([]);
      expect(await d.database.db.values(sql`SELECT coalesce(a.currency, f.account_currency) FROM sinking_funds f LEFT JOIN accounts a ON a.id = f.account_id`)).toEqual([['IDR']]);
    }
    // On her phone the round put aside is still in her own account, as hers was.
    expect(await h.wife.database.db.values(sql`SELECT account_id FROM sinking_funds`)).toEqual([[h.tagihan]]);
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  });

  it('Stop this bill on his phone while her phone holds a ＋ Reserve not yet sent: it goes aside with the fund on both', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    await putInSinkingExtra(h.wife.database, h.fam(h.wife), bill, { amountMinor: 25_000, date: DAY, today: DAY });
    await deleteExpenseTemplate(h.husband.database, h.fam(h.husband), bill);
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      const [aside] = await d.database.db.values<[string]>(sql`SELECT bill_id FROM sinking_funds WHERE archived_reason = 'ended'`);
      expect(aside).toBeDefined();
      const extras = await d.database.db.values(sql`SELECT bill_id, amount_minor FROM sinking_fund_entries WHERE kind = 'extra'`);
      expect(extras).toEqual([[aside![0], 25_000]]);
      expect(await d.database.db.values(sql`SELECT count(*) FROM sinking_fund_entries WHERE bill_id = ${bill}`)).toEqual([[0]]);
    }
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  });

  for (const via of ['the account picker', 'the bill form'] as const) {
    it(`None on her phone (${via}) while his phone holds a ＋ Reserve not yet sent: the fund is put aside as ended on both, his reserve with it`, async () => {
      const h = await household();
      const bill = await insuranceWithFund(h);
      await putInSinkingExtra(h.husband.database, h.fam(h.husband), bill, { amountMinor: 40_000, date: DAY, today: DAY });
      if (via === 'the account picker') await setBillFundAccount(h.wife.database, h.fam(h.wife), bill, null, DAY);
      else {
        const category = await categoryOf(h.wife.database, h.family, 'Groceries');
        await saveExpenseTemplate(h.wife.database, h.fam(h.wife), {
          id: bill, name: 'Health insurance', categoryAccountId: category, moneyAccountId: h.wife.bank, amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 3, fund: null,
        });
      }
      await h.home.settle();
      for (const d of [h.wife, h.husband]) {
        const funds = await d.database.db.values<[string, string | null, string | null]>(sql`SELECT bill_id, archived_reason, archived_bill_id FROM sinking_funds`);
        expect(funds).toEqual([[expect.stringMatching(new RegExp(`^${bill}~`)), 'ended', bill]]);
        const aside = funds[0]![0];
        expect(await d.database.db.values(sql`SELECT kind, amount_minor FROM sinking_fund_entries WHERE bill_id = ${aside} AND kind IN ('opening', 'extra') ORDER BY kind`)).toEqual([
          ['extra', 40_000],
          ['opening', 500_000],
        ]);
        expect(await d.database.db.values(sql`SELECT count(*) FROM sinking_fund_entries WHERE bill_id = ${bill}`)).toEqual([[0]]);
        expect(await sinkingFundViews(d.database, h.fam(d), DAY)).toEqual([]);
      }
      expect(await h.wife.database.db.values(sql`SELECT account_id FROM sinking_funds`)).toEqual([[h.tagihan]]);
      expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
      expect(await skipsOf(h.wife.database)).toEqual([]);
      expect(await skipsOf(h.husband.database)).toEqual([]);
    });
  }

  it('None, then an account picked again, while his ＋ Reserve is not yet sent: it stays with the round it was put in, on both, once', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    const category = await categoryOf(h.wife.database, h.family, 'Groceries');
    const form = { id: bill, name: 'Health insurance', categoryAccountId: category, moneyAccountId: h.wife.bank, amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly' as const, repeatMonth: 3 };
    // Her phone, offline: None (the fund put aside as ended)…
    await setBillFundAccount(h.wife.database, h.fam(h.wife), bill, null, DAY);
    // …his phone, offline: ＋ Reserve on the fund as it still stands there…
    await putInSinkingExtra(h.husband.database, h.fam(h.husband), bill, { amountMinor: 100_000, date: DAY, today: DAY });
    // …her phone again, a minute on: an account picked again, a new fund under the bill.
    vi.setSystemTime(new Date(`${DAY}T09:01:00Z`));
    await saveExpenseTemplate(h.wife.database, h.fam(h.wife), { ...form, fund: { accountId: h.tagihan } });
    await h.home.settle();
    await runSharedBookRepairs(h.husband.database, h.family);
    await runSharedBookRepairs(h.wife.database, h.family);
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      const [aside] = (await d.database.db.values<[string]>(sql`SELECT bill_id FROM sinking_funds WHERE archived_reason = 'ended'`))[0]!;
      // His 100.000 went with the fund he put it in: the ended round, never the new fund's Reserved.
      expect(await d.database.db.values(sql`SELECT bill_id FROM sinking_fund_entries WHERE kind = 'extra'`)).toEqual([[aside]]);
      expect((await fundOn(h, d, bill))?.entries.filter((e) => e.kind === 'extra')).toEqual([]);
    }
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    expect(await fundOn(h, h.husband, bill)).toEqual(await fundOn(h, h.wife, bill));
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  });

  it('his edit of the fund made offline arrives after her payment: the next round stays, one round put aside, his edit applied', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    const category = await categoryOf(h.husband.database, h.family, 'Groceries');
    vi.setSystemTime(new Date('2027-03-09T09:00:00Z'));
    // His first edit of the fund row: a new amount, so a new monthly, the fund otherwise as it was (made at O).
    await saveExpenseTemplate(h.husband.database, h.fam(h.husband), {
      id: bill, name: 'Health insurance', categoryAccountId: category, moneyAccountId: h.husband.bank, amountMinor: 1_320_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 3,
      fund: { accountId: `private:${h.wife.memberId}`, monthlyMinor: 150_000, alreadySavedMinor: 500_000 },
    });
    expect(await h.husband.database.db.values(sql`SELECT monthly_custom, created_at FROM sinking_funds`)).toEqual([[1, `${DAY}T09:00:00.000Z`]]);
    vi.setSystemTime(new Date('2027-03-10T09:00:00Z'));
    await recordBillPayments(h.wife.database, h.fam(h.wife), { paidOn: '2027-03-10', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000 }] });
    await h.home.settle();
    await runSharedBookRepairs(h.wife.database, h.family);
    await runSharedBookRepairs(h.husband.database, h.family);
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      const keys = await d.database.db.values<[string, string | null, string]>(sql`SELECT bill_id, archived_reason, created_at FROM sinking_funds ORDER BY bill_id`);
      expect(keys).toEqual([
        [bill, null, '2027-03-01T00:00:00.000Z'],
        [`${bill}~paid~2027-03`, 'paid', `${DAY}T09:00:00.000Z`],
      ]);
      expect(await d.database.db.values(sql`SELECT amount_minor FROM expense_templates WHERE id = ${bill}`)).toEqual([[1_320_000]]);
    }
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    expect(await fundOn(h, h.husband, bill, '2027-03-10')).toEqual(await fundOn(h, h.wife, bill, '2027-03-10'));
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  });

  it('a round paid twice here never makes a fund the partner made apart read as the same one', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    vi.setSystemTime(new Date('2027-03-10T09:00:00Z'));
    // Paid, the payment taken back, and paid again: the round is put aside a second time, the next one started again.
    const [first] = await recordBillPayments(h.wife.database, h.fam(h.wife), { paidOn: '2027-03-10', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000 }] });
    await undoBillPayments(h.wife.database, h.fam(h.wife), [first!]);
    await recordBillPayments(h.wife.database, h.fam(h.wife), { paidOn: '2027-03-10', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000 }] });
    const keys = await h.wife.database.db.values<[string, string]>(sql`SELECT bill_id, created_at FROM sinking_funds ORDER BY bill_id`);
    expect(keys.map(([key]) => key)).toEqual([bill, `${bill}~paid~2027-03`, `${bill}~paid~2027-03~2`]);
    // A fund of his own on this bill, made apart and later than hers (2027-03-01), arriving from his phone: a clash, hers kept.
    const husbandDevice = (await h.wife.database.db.values<[string]>(sql`SELECT device_id FROM book_devices WHERE member_id = ${h.husband.memberId}`))[0]![0];
    const verdict = await h.wife.database.transaction((tx) =>
      billFundClashTx(tx, { bookId: h.family, memberId: h.wife.memberId }, bill, { createdAt: '2027-03-05T09:00:00.000Z' }, h.husband.memberId, [], husbandDevice),
    );
    expect(verdict).toBe('skip');
  });

  it('both phones paying the round before either sees the other: one round put aside, one next round', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    await recordBillPayments(h.wife.database, h.fam(h.wife), { paidOn: DAY, payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000 }] });
    await recordBillPayments(h.husband.database, h.fam(h.husband), { paidOn: DAY, payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: h.husband.bank }] });
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      const keys = (await d.database.db.values<[string, string | null]>(sql`SELECT bill_id, archived_reason FROM sinking_funds ORDER BY bill_id`)).map(([key, reason]) => [key, reason]);
      expect(keys).toEqual([
        [bill, null],
        [`${bill}~paid~2027-03`, 'paid'],
      ]);
    }
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    expect(await fundOn(h, h.husband, bill)).toEqual(await fundOn(h, h.wife, bill));
    expect(await fundOn(h, h.wife, bill)).toMatchObject({ startedMonth: '2027-03', dueMonth: '2028-03', entries: [] });
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  });

  it('only his phone pays the round of her fund: one round put aside, a fresh next round, and his later edits still reach her', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    vi.setSystemTime(new Date('2027-03-10T09:00:00Z'));
    await recordBillPayments(h.husband.database, h.fam(h.husband), { paidOn: '2027-03-10', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: h.husband.bank }] });
    await h.home.settle();
    await runSharedBookRepairs(h.wife.database, h.family);
    await runSharedBookRepairs(h.husband.database, h.family);
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      const keys = await d.database.db.values<[string, string | null]>(sql`SELECT bill_id, archived_reason FROM sinking_funds ORDER BY bill_id`);
      expect(keys).toEqual([
        [bill, null],
        [`${bill}~paid~2027-03`, 'paid'],
      ]);
      // Her Reserved went with the round it was put in, counted there once.
      const opening = await d.database.db.values(sql`SELECT bill_id FROM sinking_fund_entries WHERE kind = 'opening'`);
      expect(opening).toEqual([[`${bill}~paid~2027-03`]]);
    }
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    const hers = await fundOn(h, h.wife, bill, '2027-03-10');
    expect(hers).toMatchObject({ startedMonth: '2027-03', dueMonth: '2028-03', entries: [] });
    expect(await fundOn(h, h.husband, bill, '2027-03-10')).toEqual(hers);

    // Later, on his phone: a skipped month and a reserve on the new round reach her phone too.
    await setSinkingMonthSkipped(h.husband.database, h.fam(h.husband), bill, '2027-03', true, '2027-03-10');
    await putInSinkingExtra(h.husband.database, h.fam(h.husband), bill, { amountMinor: 40_000, date: '2027-03-10', today: '2027-03-10' });
    vi.setSystemTime(new Date('2027-03-11T09:00:00Z'));
    const category = await categoryOf(h.husband.database, h.family, 'Groceries');
    await saveExpenseTemplate(h.husband.database, h.fam(h.husband), {
      id: bill, name: 'Health insurance', categoryAccountId: category, moneyAccountId: h.husband.bank, amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 3,
      fund: { accountId: `private:${h.wife.memberId}`, alreadySavedMinor: 70_000 },
    });
    await h.home.settle();
    const after = await fundOn(h, h.wife, bill, '2027-03-11');
    expect(after?.entries.map((e) => e.kind)).toEqual(expect.arrayContaining(['extra', 'opening', 'skip']));
    expect(after?.entries.find((e) => e.kind === 'opening')?.amountMinor).toBe(70_000);
    expect(await fundOn(h, h.husband, bill, '2027-03-11')).toEqual(after);
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  });

  it('edits on both phones offline converge: one Reserved (the last typed, never the sum), both reserves, the same fund', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    const category = await categoryOf(h.wife.database, h.family, 'Groceries');
    const base = { id: bill, name: 'Health insurance', amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly' as const, repeatMonth: 3 };
    await saveExpenseTemplate(h.wife.database, h.fam(h.wife), { ...base, categoryAccountId: category, moneyAccountId: h.wife.bank, fund: { accountId: h.tagihan, alreadySavedMinor: 650_000 } });
    await putInSinkingExtra(h.wife.database, h.fam(h.wife), bill, { amountMinor: 20_000, date: DAY, today: DAY });
    const his = await categoryOf(h.husband.database, h.family, 'Groceries');
    await saveExpenseTemplate(h.husband.database, h.fam(h.husband), { ...base, categoryAccountId: his, moneyAccountId: h.husband.bank, fund: { accountId: `private:${h.wife.memberId}`, alreadySavedMinor: 700_000 } });
    await putInSinkingExtra(h.husband.database, h.fam(h.husband), bill, { amountMinor: 30_000, date: DAY, today: DAY });
    await h.home.settle();
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    const hers = await fundOn(h, h.wife, bill);
    expect(await fundOn(h, h.husband, bill)).toEqual(hers);
    const openings = hers!.entries.filter((e) => e.kind === 'opening');
    expect(openings).toHaveLength(1);
    expect([650_000, 700_000]).toContain(openings[0]!.amountMinor);
    expect(hers!.entries.filter((e) => e.kind === 'extra').map((e) => e.amountMinor).sort()).toEqual([20_000, 30_000]);
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  });

  it('Reserved cleared on one phone and set again on the other comes back on both', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    const category = await categoryOf(h.wife.database, h.family, 'Groceries');
    const base = { id: bill, name: 'Health insurance', categoryAccountId: category, moneyAccountId: h.wife.bank, amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly' as const, repeatMonth: 3 };
    await saveExpenseTemplate(h.wife.database, h.fam(h.wife), { ...base, fund: { accountId: h.tagihan, alreadySavedMinor: 0 } });
    await h.home.settle();
    expect((await fundOn(h, h.husband, bill))?.entries.filter((e) => e.kind === 'opening')).toEqual([]);
    await saveExpenseTemplate(h.wife.database, h.fam(h.wife), { ...base, fund: { accountId: h.tagihan, alreadySavedMinor: 400_000 } });
    await h.home.settle();
    expect((await fundOn(h, h.husband, bill))?.entries.filter((e) => e.kind === 'opening')).toEqual([expect.objectContaining({ amountMinor: 400_000 })]);
    expect(await fundOn(h, h.husband, bill)).toEqual(await fundOn(h, h.wife, bill));
  });
});

/** A figure as both phones must read it: the account named on each in its own way (an id there, whose it is here). */
function withoutAccounts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAccounts);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'accountId' && key !== 'accountName').map(([key, each]) => [key, withoutAccounts(each)]));
  }
  return value;
}

describe("a Family bill's fund in the Plan, Left to spend and the pot", () => {
  it('reads the same on both phones, before the bill and in the month its fund pays it', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    const read = async (d: Device, month: string, today: string) => ({
      plan: withoutAccounts(await planBillsMonthly(d.database, h.fam(d), { today })),
      sheet: withoutAccounts(await budgetSheetFor(d.database, h.fam(d), month)),
      pot: withoutAccounts(await paydayPotFor(d.database, h.fam(d), { day: 25, weekend: 'before', today })),
    });
    const december = await read(h.wife, '2026-12', DAY);
    expect((december.plan as { setAsideMinor: number }).setAsideMinor).toBe(233_334);
    expect(await read(h.husband, '2026-12', DAY)).toEqual(december);

    vi.setSystemTime(new Date('2027-03-10T09:00:00Z'));
    await recordBillPayments(h.wife.database, h.fam(h.wife), { paidOn: '2027-03-10', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000 }] });
    // His phone takes her payment a few minutes later: recorded there after her phone put the round aside.
    vi.setSystemTime(new Date('2027-03-10T09:05:00Z'));
    await h.home.settle();
    const march = await read(h.wife, '2027-03', '2027-03-10');
    expect(await read(h.husband, '2027-03', '2027-03-10')).toEqual(march);
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
  });
});

describe("her phone's Savings, whoever records the payment", () => {
  it('reads the same reserves in every month, the paid round counted in her own account either way', async () => {
    const figures = async (payer: 'wife' | 'husband') => {
      vi.setSystemTime(new Date(`${DAY}T09:00:00Z`));
      const h = await household();
      // Kept in an everyday bank account of hers: what it reserves there month by month is Savings (flow-saved.ts).
      const everyday = (await createAccount(h.wife.database, h.fam(h.wife), { name: 'BCA Harian', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 8_000_000, openedOn: '2026-01-01' })).id;
      const bill = await insuranceWithFund(h, 500_000, everyday);
      vi.setSystemTime(new Date('2027-03-10T09:00:00Z'));
      const by = payer === 'wife' ? h.wife : h.husband;
      await recordBillPayments(by.database, h.fam(by), { paidOn: '2027-03-10', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: by.bank }] });
      await h.home.settle();
      expect(await h.wife.database.db.values(sql`SELECT account_id FROM sinking_funds ORDER BY bill_id`)).toEqual([[everyday], [everyday]]);
      const out: number[] = [];
      for (const [from, to] of [['2026-12-01', '2026-12-31'], ['2027-01-01', '2027-01-31'], ['2027-02-01', '2027-02-28']] as const) {
        out.push((await savedAndInvestedIn(h.wife.database, h.fam(h.wife), { from, to }, { today: '2027-03-10', local: true })).savingsParts.billFundReservesMinor);
      }
      return out;
    };
    const hers = await figures('wife');
    expect(hers.some((each) => each > 0)).toBe(true);
    expect(await figures('husband')).toEqual(hers);
  });
});

describe('while his phone is on 0.5.20', () => {
  /** A Family budget with its fund in her savings, as a build before 4 Dec 2026 saved it. */
  async function fundedBudget(h: House) {
    const category = await categoryOf(h.wife.database, h.family, 'Groceries');
    await saveBudgetAmounts(
      h.wife.database,
      h.fam(h.wife),
      { categoryAccountId: category, amounts: [{ amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-03', fund: { accountId: h.tagihan } }] },
      '2026-11-27',
    );
    await h.home.settle();
    return category;
  }
  const budgetFundOf = async (h: House, d: Device, category: string) =>
    (await listBudgets(d.database, h.fam(d), '2026-12')).find((row) => row.categoryAccountId === category)?.amounts[0]?.fund ?? null;

  it('sends him nothing of a bill fund, holds the move, and breaks nothing on his phone', async () => {
    const h = await household({ husband: OLDER });
    const category = await fundedBudget(h);
    const bill = await insuranceWithFund(h);
    expect(await h.husband.database.db.values(sql`SELECT count(*) FROM sinking_funds`)).toEqual([[0]]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
    expect((await runSharedBookRepairs(h.wife.database, h.family)).billFunds).toBeNull();
    expect(await moveBudgetFundsOnOpen(h.wife.database, h.fam(h.wife), DAY)).toEqual({ moved: 0, behind: ["Husband's phone"] });
    expect(await budgetFundOf(h, h.wife, category)).toMatchObject({ accountId: h.tagihan });
    expect(await budgetFundOf(h, h.husband, category)).toMatchObject({ accountId: `private:${h.wife.memberId}` });
    expect(bill).toBeTruthy();
  });

  it('once he updates: every fund goes across, and the move runs once — on her phone, never doubled', async () => {
    const h = await household({ husband: OLDER });
    const category = await fundedBudget(h);
    const bill = await insuranceWithFund(h);
    await update(h.husband);
    await h.home.settle();
    expect((await runSharedBookRepairs(h.wife.database, h.family)).billFunds).toBeGreaterThan(0);
    await h.home.settle();
    expect(await fundOn(h, h.husband, bill)).toEqual(await fundOn(h, h.wife, bill));

    // Both phones open: only hers holds the budget fund's account, so only hers moves it.
    expect(await moveBudgetFundsOnOpen(h.husband.database, h.fam(h.husband), DAY)).toEqual({ moved: 0, behind: [] });
    expect(await moveBudgetFundsOnOpen(h.wife.database, h.fam(h.wife), DAY)).toEqual({ moved: 1, behind: [] });
    await h.home.settle();
    expect(await moveBudgetFundsOnOpen(h.husband.database, h.fam(h.husband), DAY)).toEqual({ moved: 0, behind: [] });
    expect(await moveBudgetFundsOnOpen(h.wife.database, h.fam(h.wife), DAY)).toEqual({ moved: 0, behind: [] });
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      expect(await budgetFundOf(h, d, category)).toBeNull();
      // The budget's fund went to a goal (the bill already had its own fund), or to the bill: never both, never twice.
      const running = await d.database.db.values<[number]>(sql`SELECT count(*) FROM sinking_funds WHERE archived_at IS NULL`);
      expect(running).toEqual([[1]]);
    }
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    expect(await skipsOf(h.husband.database)).toEqual([]);
    expect(await skipsOf(h.wife.database)).toEqual([]);
  });

  it('a Family budget fund with its bill moves to that bill on her phone, and his phone reads the same bill fund', async () => {
    const h = await household({ husband: OLDER });
    const category = await categoryOf(h.wife.database, h.family, 'Groceries');
    const bill = await saveExpenseTemplate(h.wife.database, h.fam(h.wife), {
      name: 'Health insurance', categoryAccountId: category, moneyAccountId: h.wife.bank, amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 3,
    });
    await saveBudgetAmounts(
      h.wife.database,
      h.fam(h.wife),
      { categoryAccountId: category, amounts: [{ amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-03', copiedFromTemplateId: bill, fund: { accountId: h.tagihan } }] },
      '2026-11-27',
    );
    await h.home.settle();
    await update(h.husband);
    await h.home.settle();
    await runSharedBookRepairs(h.wife.database, h.family);
    expect(await moveBudgetFundsOnOpen(h.wife.database, h.fam(h.wife), DAY)).toEqual({ moved: 1, behind: [] });
    await h.home.settle();
    const hers = await fundOn(h, h.wife, bill);
    expect(hers).toMatchObject({ startedMonth: '2027-01', dueMonth: '2027-03' });
    expect(await fundOn(h, h.husband, bill)).toEqual(hers);
    expect(await budgetFundOf(h, h.husband, category)).toBeNull();
    expect(await moveBudgetFundsOnOpen(h.wife.database, h.fam(h.wife), DAY)).toEqual({ moved: 0, behind: [] });
  });

  it('two funds set on one bill, one on each phone, before they met: the first made stays on both, the other is put aside', async () => {
    const h = await household({ husband: OLDER });
    const bill = await insuranceWithFund(h, 500_000);
    // On his phone, still on 0.5.20, a fund of his own on the same Family bill, set a day later.
    vi.setSystemTime(new Date('2026-12-06T09:00:00Z'));
    const savings = await createAccount(h.husband.database, h.fam(h.husband), { name: 'Tabungan Suami', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 3_000_000, openedOn: '2026-01-01' });
    await h.husband.database.execScript(`ALTER TABLE sinking_funds ADD COLUMN account_label TEXT; ALTER TABLE sinking_funds ADD COLUMN account_currency TEXT;`);
    await h.husband.database.execScript(`
      INSERT INTO sinking_funds (bill_id, workspace_id, account_id, monthly_minor, started_month, extra_minor, created_at, monthly_custom)
        VALUES ('${bill}', '${h.husband.ws.workspaceId}', '${savings.id}', 100000, '2026-12', 0, '2026-12-06T09:00:00.000Z', 0);
      INSERT INTO sinking_fund_entries (id, bill_id, workspace_id, kind, month, amount_minor, occurred_on, created_at)
        VALUES ('his-opening', '${bill}', '${h.husband.ws.workspaceId}', 'opening', NULL, 300000, '2026-12-06', '2026-12-06T09:00:00.000Z');
      ALTER TABLE sinking_funds DROP COLUMN account_label; ALTER TABLE sinking_funds DROP COLUMN account_currency;`);
    await update(h.husband);
    await h.home.settle();
    // He sends his first, then she pulls it and sends hers, then he pulls hers: each phone meets the other's.
    await runSharedBookRepairs(h.husband.database, h.family);
    await h.home.settle();
    await runSharedBookRepairs(h.wife.database, h.family);
    await h.home.settle();
    await runSharedBookRepairs(h.husband.database, h.family);
    await h.home.settle();
    await runSharedBookRepairs(h.wife.database, h.family);
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      const view = await fundOn(h, d, bill, '2026-12-06');
      // Hers, made first: her Reserved alone, never his on top.
      expect(view?.entries.filter((e) => e.kind === 'opening').map((e) => e.amountMinor)).toEqual([500_000]);
      const aside = await d.database.db.values(sql`SELECT bill_id, archived_reason FROM sinking_funds WHERE archived_at IS NOT NULL`);
      expect(aside).toEqual([[`${bill}~clash~2026-12-06T09:00:00.000Z`, 'clash']]);
      const theirs = await d.database.db.values(sql`SELECT bill_id FROM sinking_fund_entries WHERE id = 'his-opening'`);
      expect(theirs).toEqual([[`${bill}~clash~2026-12-06T09:00:00.000Z`]]);
    }
    expect((await sinkingFundViews(h.husband.database, h.fam(h.husband), '2026-12-06'))[0]).toMatchObject({ accountId: `private:${h.wife.memberId}`, accountHeld: false });
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    expect(await skipsOf(h.husband.database)).toEqual([]);
    expect(await skipsOf(h.wife.database)).toEqual([]);

    // Then his phone, whose fund lost, pays the round: the same as any payment, never a second clash.
    vi.setSystemTime(new Date('2027-03-10T09:00:00Z'));
    await recordBillPayments(h.husband.database, h.fam(h.husband), { paidOn: '2027-03-10', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: h.husband.bank }] });
    await h.home.settle();
    await runSharedBookRepairs(h.wife.database, h.family);
    await runSharedBookRepairs(h.husband.database, h.family);
    await h.home.settle();
    for (const d of [h.wife, h.husband]) {
      const keys = await d.database.db.values<[string, string | null]>(sql`SELECT bill_id, archived_reason FROM sinking_funds ORDER BY bill_id`);
      expect(keys).toEqual([
        [bill, null],
        [`${bill}~clash~2026-12-06T09:00:00.000Z`, 'clash'],
        [`${bill}~paid~2027-03`, 'paid'],
      ]);
      expect(await d.database.db.values(sql`SELECT bill_id FROM sinking_fund_entries WHERE kind = 'opening' ORDER BY id`)).toEqual(
        expect.arrayContaining([[`${bill}~paid~2027-03`], [`${bill}~clash~2026-12-06T09:00:00.000Z`]]),
      );
    }
    expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
    const hers = await fundOn(h, h.wife, bill, '2027-03-10');
    expect(hers).toMatchObject({ startedMonth: '2027-03', entries: [] });
    expect(await fundOn(h, h.husband, bill, '2027-03-10')).toEqual(hers);
    expect(await skipsOf(h.husband.database)).toEqual([]);
    expect(await skipsOf(h.wife.database)).toEqual([]);
  });
});

describe('a held removal of a fund entry never beats a later change by anyone (review, fix/standby-version)', () => {
  const skipsIn = async (d: Device) => d.database.db.values(sql`SELECT month FROM sinking_fund_entries WHERE kind = 'skip' ORDER BY month`);
  const later = (minutes: number) => vi.setSystemTime(new Date(new Date(`${DAY}T09:00:00Z`).getTime() + minutes * 60_000));

  it('she adds December back at T1, he skips it again at T2; her gate opens first: his skip stands on both phones', async () => {
    const h = await household();
    const bill = await insuranceWithFund(h);
    await setSinkingMonthSkipped(h.wife.database, h.fam(h.wife), bill, '2026-12', true, DAY);
    await h.home.settle();
    expect(await skipsIn(h.husband)).toEqual([['2026-12']]);

    // Each phone reads the other below 0.5.21 (a Mac standing by on an older build): both hold their fund rows.
    await h.wife.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.husband.deviceId}`);
    await h.husband.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.wife.deviceId}`);
    later(1);
    await setSinkingMonthSkipped(h.wife.database, h.fam(h.wife), bill, '2026-12', false, DAY); // T1, held
    later(2);
    await setSinkingMonthSkipped(h.husband.database, h.fam(h.husband), bill, '2026-12', false, DAY); // held
    later(3);
    await setSinkingMonthSkipped(h.husband.database, h.fam(h.husband), bill, '2026-12', true, DAY); // T2 > T1, held
    await h.home.settle();
    expect(await skipsIn(h.wife)).toEqual([]);
    expect(await skipsIn(h.husband)).toEqual([['2026-12']]);

    later(4);
    await h.wife.database.db.run(sql`UPDATE book_devices SET app_version = ${BUILD} WHERE book_id = ${h.family} AND device_id = ${h.husband.deviceId}`);
    expect((await runSharedBookRepairs(h.wife.database, h.family)).billFunds).toBeGreaterThan(0);
    await h.home.settle();
    expect(await skipsIn(h.husband)).toEqual([['2026-12']]);
    later(5);
    await h.husband.database.db.run(sql`UPDATE book_devices SET app_version = ${BUILD} WHERE book_id = ${h.family} AND device_id = ${h.wife.deviceId}`);
    expect((await runSharedBookRepairs(h.husband.database, h.family)).billFunds).toBeGreaterThan(0);
    await h.home.settle();
    expect(await skipsIn(h.wife)).toEqual([['2026-12']]);
    expect(await skipsIn(h.husband)).toEqual([['2026-12']]);
    expect(await fundOn(h, h.husband, bill)).toEqual(await fundOn(h, h.wife, bill));

    // Again: nothing goes, nothing changes.
    later(6);
    expect((await runSharedBookRepairs(h.wife.database, h.family)).billFunds).toBeNull();
    expect((await runSharedBookRepairs(h.husband.database, h.family)).billFunds).toBeNull();
    await h.home.settle();
    expect(await skipsIn(h.wife)).toEqual([['2026-12']]);
    expect(await skipsIn(h.husband)).toEqual([['2026-12']]);
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  });
});

describe('a resend is no re-make: a fund row goes again from the clock it was made at (review, fix/resend-row-clock)', () => {
  /** This build: its apply reads a resent row's own clock (RESEND_ROW_CLOCK_MIN_APP_VERSION). */
  const NEW = '0.5.23';
  const skipsIn = async (d: Device) => d.database.db.values(sql`SELECT bill_id, month FROM sinking_fund_entries WHERE kind = 'skip' ORDER BY bill_id, month`);
  const later = (minutes: number) => vi.setSystemTime(new Date(new Date(`${DAY}T09:00:00Z`).getTime() + minutes * 60_000));
  /** Each phone reads the other below 0.5.21 (a Mac standing by on an older build): both hold their fund rows. */
  const close = async (h: House) => {
    await h.wife.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.husband.deviceId}`);
    await h.husband.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.wife.deviceId}`);
  };
  const openInTurn = async (h: House, first: 'his' | 'hers', from: number, version: string) => {
    const order = first === 'his' ? [h.husband, h.wife] : [h.wife, h.husband];
    for (const [i, d] of order.entries()) {
      later(from + i);
      await d.database.db.run(sql`UPDATE book_devices SET app_version = ${version} WHERE book_id = ${h.family} AND device_id = ${(d === h.wife ? h.husband : h.wife).deviceId}`);
      await runSharedBookRepairs(d.database, h.family);
      await h.home.settle();
    }
  };
  const rerunChangesNothing = async (h: House, at: number) => {
    const before = [await rowsOf(h.wife), await rowsOf(h.husband)];
    later(at);
    expect((await runSharedBookRepairs(h.wife.database, h.family)).billFunds).toBeNull();
    expect((await runSharedBookRepairs(h.husband.database, h.family)).billFunds).toBeNull();
    await h.home.settle();
    expect([await rowsOf(h.wife), await rowsOf(h.husband)]).toEqual(before);
    expect(await skipsOf(h.wife.database)).toEqual([]);
    expect(await skipsOf(h.husband.database)).toEqual([]);
  };
  /** A second bill of hers with a fund: where his held change goes, apart from the first. */
  async function carTax(h: House): Promise<string> {
    const category = await categoryOf(h.wife.database, h.family, 'Groceries');
    const id = await saveExpenseTemplate(h.wife.database, h.fam(h.wife), {
      name: 'Car tax',
      categoryAccountId: category,
      moneyAccountId: h.wife.bank,
      amountMinor: 2_400_000,
      dayOfMonth: 10,
      repeat: 'yearly',
      repeatMonth: 9,
      fund: { accountId: h.tagihan },
    });
    await h.home.settle();
    return id;
  }

  for (const first of ['his', 'hers'] as const) {
    it(`her December skip, added back on his phone while held, she reserves 25.000; ${first} gate opens first: December stays added back on both`, async () => {
      const h = await household();
      const bill = await insuranceWithFund(h);
      await setSinkingMonthSkipped(h.wife.database, h.fam(h.wife), bill, '2026-12', true, DAY);
      await h.home.settle();
      expect(await skipsIn(h.husband)).toEqual([[bill, '2026-12']]);

      await close(h);
      later(1);
      await setSinkingMonthSkipped(h.husband.database, h.fam(h.husband), bill, '2026-12', false, DAY); // held at Y1
      later(2);
      await putInSinkingExtra(h.wife.database, h.fam(h.wife), bill, { amountMinor: 25_000, date: DAY, today: DAY }); // held
      await h.home.settle();

      // Her R17 sends December's skip again, as she still has it — from the clock she made it at, not a fresh one.
      await openInTurn(h, first, 3, NEW);
      expect(await skipsIn(h.wife)).toEqual([]);
      expect(await skipsIn(h.husband)).toEqual([]);
      expect((await fundOn(h, h.husband, bill))?.entries.some((e) => e.amountMinor === 25_000)).toBe(true);
      expect(await fundOn(h, h.husband, bill)).toEqual(await fundOn(h, h.wife, bill));
      expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
      await rerunChangesNothing(h, 9);
    });

    it(`her December skip taken back while held on a build before the fix, he skips it again later; ${first} gate opens first: his skip stands on both`, async () => {
      const h = await household();
      const bill = await insuranceWithFund(h);
      await setSinkingMonthSkipped(h.wife.database, h.fam(h.wife), bill, '2026-12', true, DAY);
      await h.home.settle();

      await close(h);
      later(1);
      await setSinkingMonthSkipped(h.wife.database, h.fam(h.wife), bill, '2026-12', false, DAY); // T1, held
      // As a build before the held-removals fix left it: the tombstone alone, and no sweep run yet.
      await h.wife.database.db.run(sql`DELETE FROM settings WHERE key LIKE 'sync.held-removals%'`);
      later(2);
      await setSinkingMonthSkipped(h.husband.database, h.fam(h.husband), bill, '2026-12', false, DAY); // held
      later(3);
      await setSinkingMonthSkipped(h.husband.database, h.fam(h.husband), bill, '2026-12', true, DAY); // T2 > T1, held
      await h.home.settle();

      await openInTurn(h, first, 4, NEW);
      expect(await skipsIn(h.wife)).toEqual([[bill, '2026-12']]);
      expect(await skipsIn(h.husband)).toEqual([[bill, '2026-12']]);
      expect(await fundOn(h, h.husband, bill)).toEqual(await fundOn(h, h.wife, bill));
      expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
      await rerunChangesNothing(h, 9);
    });

    for (const version of [BUILD, NEW]) {
      it(`her fund set to None while held, his skip on another bill held; ${first} gate opens first, devices on ${version}: no fund comes back on either phone`, async () => {
        const h = await household();
        const bill = await insuranceWithFund(h);
        const car = await carTax(h);

        await close(h);
        later(1);
        await setBillFundAccount(h.wife.database, h.fam(h.wife), bill, null, DAY); // the running fund's removal held at Y1
        later(2);
        await setSinkingMonthSkipped(h.husband.database, h.fam(h.husband), car, '2026-12', true, DAY); // held
        await h.home.settle();

        await openInTurn(h, first, 3, version);
        if (version === BUILD) {
          // Below 0.5.23 his R17 sends every row at a fresh clock, as before this build: the fund may come back, but
          // alike on both phones (review: never skipped there, so no phone is left apart).
          expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
          await rerunChangesNothing(h, 9);
          return;
        }
        // His R17 has her running fund (made on her phone, from the log): it is never sent again, so it cannot come back.
        for (const d of [h.wife, h.husband]) {
          expect(await d.database.db.values(sql`SELECT count(*) FROM sinking_funds WHERE bill_id = ${bill}`)).toEqual([[0]]);
          expect(await d.database.db.values(sql`SELECT archived_reason FROM sinking_funds WHERE archived_bill_id = ${bill}`)).toEqual([['ended']]);
          expect((await sinkingFundViews(d.database, h.fam(d), DAY)).map((view) => view.billId)).toEqual([car]);
        }
        expect(await skipsIn(h.wife)).toEqual([[car, '2026-12']]);
        expect(await rowsOf(h.husband)).toEqual(await rowsOf(h.wife));
        await rerunChangesNothing(h, 9);
      });
    }
  }
});
