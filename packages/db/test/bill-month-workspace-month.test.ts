import { billMonthIn, billMonthName, expenseLines, monthPeriod } from '@expanses/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  billChoicesForPurchase,
  billDetail,
  billLinkCandidates,
  billLinkMonth,
  billMonthsBefore,
  billOfPurchase,
  billsInMonth,
  categoryTotalsIn,
  createAccount,
  createBook,
  inBook,
  linkPurchaseToBill,
  listAccounts,
  listTransactions,
  monthlyBills,
  paymentBills,
  personalBook,
  postTransaction,
  recordBillPayments,
  saveExpenseTemplate,
  setBookMonthStart,
  yearlyBills,
} from '../src/index';
import { billMonthStartOf } from '../src/repos/month-start';
import { yearlyBudgetFor } from '../src/repos/yearly-budget';
import { setupDb, type TestDb } from './helpers';

/*
 * A bill's month is NAMED by the workspace month its out date falls in (owner, 7 Dec 2026), and only named: every
 * stored month (payments, skips, pauses, first month, month of the year) keeps its calendar meaning, so a payment Pay
 * stored on an older build stays paid and both builds read each row alike. A Family workspace whose months start on
 * the 25th: "December" is 25 Nov – 24 Dec, so the bill out 30 Nov — stored "2026-11" — is called December's.
 * Every name, figure and date is invented.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function family() {
  current = await setupDb();
  const { database } = current;
  const personal = await personalBook(database, current.ws);
  const familyId = await createBook(database, current.ws, { name: 'Keluarga', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
  await setBookMonthStart(database, current.ws, familyId, 25);
  const ws = inBook(current.ws, familyId);
  const mine = inBook(current.ws, personal.id);
  const bank = await createAccount(database, current.ws, { name: 'Bank Merapi', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 90_000_000, openedOn: '2025-01-01' });
  const school = await createAccount(database, ws, { name: 'Uang sekolah', kind: 'expense', subtype: 'category', currency: null });
  const net = await createAccount(database, ws, { name: 'Internet rumah', kind: 'expense', subtype: 'category', currency: null });
  const insurance = await createAccount(database, ws, { name: 'Asuransi rumah', kind: 'expense', subtype: 'category', currency: null });
  const gym = (await listAccounts(database, mine)).find((a) => a.systemKey === 'utilities.internet_provider')!.id;
  return { database, root: current.ws, ws, mine, familyId, bank, school: school.id, net: net.id, insurance: insurance.id, gym };
}

type Home = Awaited<ReturnType<typeof family>>;

const spentIn = async (h: Home, month: string, categoryId: string) => {
  const { from, to } = monthPeriod(month, 25);
  return (await categoryTotalsIn(h.database, h.ws, 'expense', from, to, { billMonths: true })).rows.find((r) => r.accountId === categoryId)?.amountBaseMinor ?? 0;
};

const buy = (h: Home, categoryAccountId: string, occurredOn: string, amountMinor: number) =>
  postTransaction(h.database, h.ws, { occurredOn, description: 'Bayar', lines: expenseLines({ categoryAccountId, paymentAccountId: h.bank.id, amountMinor, currency: 'IDR' }) });

describe('(a) a payment Pay stored on the build before: stored "2026-11" for the bill out 27 Nov', () => {
  it('stays paid, and is named December', async () => {
    const h = await family();
    const bill = await saveExpenseTemplate(h.database, h.ws, { name: 'Indihome', categoryAccountId: h.net, moneyAccountId: h.bank.id, amountMinor: 420_000, dayOfMonth: 27, payByDay: null, startsMonth: '2026-11' });
    // What Pay stored on 28 Nov: the bill month of this month's bill, out 27 Nov — "2026-11".
    await recordBillPayments(h.database, h.ws, { paidOn: '2026-11-28', payments: [{ templateId: bill, billMonth: '2026-11', amountMinor: 420_000 }] });
    const row = (await monthlyBills(h.database, h.ws, '2026-12-07')).find((b) => b.id === bill)!;
    expect(row).toMatchObject({ billMonth: '2026-11', state: 'paid', paidOn: '2026-11-28', window: { opensOn: '2026-11-27' } });
    expect(billMonthName(row.billMonth, 27, 25)).toBe('2026-12');
    // Pay now offers the next one: stored "2026-12", out 27 Dec, named January.
    expect(row.payableMonths[0]).toBe('2026-12');
    expect(billMonthName(row.payableMonths[0]!, 27, 25)).toBe('2027-01');
    const paid = (await billDetail(h.database, h.ws, bill, '2026-12-07')).history.find((m) => m.month === '2026-11')!;
    expect(paid).toMatchObject({ state: 'paid', window: { opensOn: '2026-11-27' } });
    // Counted in December, as before.
    expect(await spentIn(h, '2026-12', h.net)).toBe(420_000);
    expect(await spentIn(h, '2026-11', h.net)).toBe(0);
  });
});

describe('(b) a yearly bill out 28 Dec 2025, stored "2025-12"', () => {
  it('stays paid and is named January 2026; the Yearly budget names it January too', async () => {
    const h = await family();
    const bill = await saveExpenseTemplate(h.database, h.ws, {
      name: 'Asuransi Griya', categoryAccountId: h.insurance, moneyAccountId: h.bank.id, amountMinor: 3_600_000, dayOfMonth: 28, payByDay: null, startsMonth: '2025-12', repeat: 'yearly', repeatMonth: 12,
    });
    await recordBillPayments(h.database, h.ws, { paidOn: '2025-12-28', payments: [{ templateId: bill, billMonth: '2025-12', amountMinor: 3_600_000 }] });
    const detail = await billDetail(h.database, h.ws, bill, '2026-01-10');
    const paid = detail.history.find((m) => m.month === '2025-12')!;
    expect(paid).toMatchObject({ state: 'paid', window: { opensOn: '2025-12-28' } });
    expect(billMonthName(paid.month, 28, 25)).toBe('2026-01');
    const row = (await yearlyBills(h.database, h.ws, '2026-01-10')).find((b) => b.id === bill)!;
    expect(row).toMatchObject({ billMonth: '2025-12', state: 'paid', repeatMonth: 12 });
    // Counted in January 2026 (25 Dec – 24 Jan).
    expect(await spentIn(h, '2026-01', h.insurance)).toBe(3_600_000);
    // The Yearly budget is due in January, and its Starts in names January.
    const year2027 = await yearlyBudgetFor(h.database, h.ws, '2027');
    expect(year2027.rows.find((r) => r.billId === bill)).toMatchObject({ dueMonths: ['2027-01'], startsIn: '2027-01' });
  });
});

describe('the bill out on the 30th, months from the 25th', () => {
  async function withSchool() {
    const h = await family();
    const fee = await saveExpenseTemplate(h.database, h.ws, {
      name: 'Sekolah Tunas', categoryAccountId: h.school, moneyAccountId: h.bank.id, amountMinor: 1_350_000, dayOfMonth: 30, payByDay: null, startsMonth: '2026-10',
    });
    return { ...h, fee };
  }

  it('December’s budget holds the bill out 30 Nov, stored "2026-11" and named December', async () => {
    const h = await withSchool();
    const dec = (await billsInMonth(h.database, h.ws, '2026-12', '2026-12-07', { workspaceMonth: true })).find((r) => r.bill.id === h.fee)!;
    expect(dec).toMatchObject({ month: '2026-11', window: { opensOn: '2026-11-30' } });
    expect(billMonthName(dec.month, 30, 25)).toBe('2026-12');
    // And back: December names the stored "2026-11".
    expect(billMonthIn('2026-12', 30, 25)).toBe('2026-11');
  });

  it('a purchase on 1 Dec links the bill out 30 Nov (stored "2026-11", named December)', async () => {
    const h = await withSchool();
    await recordBillPayments(h.database, h.ws, { paidOn: '2026-10-30', payments: [{ templateId: h.fee, billMonth: '2026-10', amountMinor: 1_350_000 }] });
    const early = await buy(h, h.school, '2026-12-01', 1_350_000);
    const choice = await billLinkMonth(h.database, h.ws, { templateId: h.fee, purchasedOn: '2026-12-01', today: '2026-12-07' });
    expect(choice).toMatchObject({ month: '2026-11', ask: false, opensOn: '2026-11-30' });
    await linkPurchaseToBill(h.database, h.ws, { templateId: h.fee, billMonth: choice.month, transactionId: early, today: '2026-12-07' });
    expect(await billOfPurchase(h.database, h.ws, early)).toMatchObject({ billMonth: '2026-11', dayOfMonth: 30 });
    expect((await monthlyBills(h.database, h.ws, '2026-12-07')).find((b) => b.id === h.fee)).toMatchObject({ billMonth: '2026-11', state: 'paid' });
  });

  it('the purchases offered for "December" are those of 25 Nov – 24 Dec', async () => {
    const h = await withSchool();
    await buy(h, h.school, '2026-11-20', 1_350_000);
    const inside = await buy(h, h.school, '2026-11-30', 1_350_000);
    const later = await buy(h, h.school, '2026-12-20', 1_350_000);
    await buy(h, h.school, '2026-12-26', 1_350_000);
    const offered = (await billLinkCandidates(h.database, h.ws, { templateId: h.fee, billMonth: '2026-11' })).map((c) => c.transactionId);
    expect(offered.sort()).toEqual([inside, later].sort());
  });

  it('the choices on a purchase and a payment of several bills carry the out day that names their month', async () => {
    const h = await withSchool();
    const tx = await buy(h, h.school, '2026-12-02', 1_350_000);
    const choices = await billChoicesForPurchase(h.database, h.ws, { purchasedOn: '2026-12-02', transactionId: tx, today: '2026-12-07' });
    expect(choices.find((c) => c.templateId === h.fee)).toMatchObject({ billMonth: '2026-11', dayOfMonth: 30 });
    const [paid] = await recordBillPayments(h.database, h.ws, { paidOn: '2026-12-02', payments: [{ templateId: h.fee, billMonth: '2026-11', amountMinor: 1_350_000 }] });
    expect((await paymentBills(h.database, h.ws, paid!))?.bills).toEqual([{ templateId: h.fee, name: 'Sekolah Tunas', billMonth: '2026-11', dayOfMonth: 30 }]);
  });
});

describe('Earlier months, from the 25th', () => {
  it('each month counts the purchases of the workspace month it is named by', async () => {
    const h = await family();
    const fee = await saveExpenseTemplate(h.database, h.ws, { name: 'Sekolah Tunas', categoryAccountId: h.school, moneyAccountId: h.bank.id, amountMinor: 1_350_000, dayOfMonth: 30, payByDay: null, startsMonth: '2026-10' });
    // "2026-09" (out 30 Sep) is named October: 25 Sep – 24 Oct, which holds neither of these. "2026-08" (out 30 Aug) is
    // named September: 25 Aug – 24 Sep, which holds both — by calendar month they would be split over two.
    await buy(h, h.school, '2026-08-29', 1_350_000);
    await buy(h, h.school, '2026-09-20', 1_350_000);
    const { months } = await billMonthsBefore(h.database, h.ws, { templateId: fee });
    expect(months.map((m) => [m.month, m.count])).toEqual([
      ['2026-09', 0],
      ['2026-08', 2],
    ]);
  });
});

describe('what does not move', () => {
  it('a bill on the 10th, from the 25th: stored and named December, out 10 Dec', async () => {
    const h = await family();
    const bill = await saveExpenseTemplate(h.database, h.ws, { name: 'PAM', categoryAccountId: h.net, moneyAccountId: h.bank.id, amountMinor: 210_000, dayOfMonth: 10, payByDay: null, startsMonth: '2026-10' });
    const row = (await billsInMonth(h.database, h.ws, '2026-12', '2026-12-07', { workspaceMonth: true })).find((r) => r.bill.id === bill)!;
    expect(row).toMatchObject({ month: '2026-12', window: { opensOn: '2026-12-10' } });
    expect(billMonthName(row.month, 10, 25)).toBe('2026-12');
  });

  it('a workspace from the 1st: the bill out 30 Dec is December’s, purchases by the calendar month', async () => {
    const h = await family();
    const bill = await saveExpenseTemplate(h.database, h.mine, { name: 'Gym Prima', categoryAccountId: h.gym, moneyAccountId: h.bank.id, amountMinor: 450_000, dayOfMonth: 30, payByDay: null, startsMonth: '2026-10' });
    expect((await billsInMonth(h.database, h.mine, '2026-12', '2026-12-07', { workspaceMonth: true })).find((r) => r.bill.id === bill)).toMatchObject({ month: '2026-12', window: { opensOn: '2026-12-30' } });
    expect(await billMonthStartOf(h.database.db, h.mine, h.gym)).toBe(1);
    expect(billMonthName('2026-12', 30, 1)).toBe('2026-12');
    const tx = await postTransaction(h.database, h.mine, { occurredOn: '2026-12-01', description: 'Gym', lines: expenseLines({ categoryAccountId: h.gym, paymentAccountId: h.bank.id, amountMinor: 450_000, currency: 'IDR' }) });
    expect((await billLinkCandidates(h.database, h.mine, { templateId: bill, billMonth: '2026-12' })).map((c) => c.transactionId)).toEqual([tx]);
  });

  it('Personal and Family in one database: each bill’s month is named by its own workspace’s start day', async () => {
    const h = await family();
    expect(await billMonthStartOf(h.database.db, h.ws, h.school)).toBe(25);
    expect(await billMonthStartOf(h.database.db, h.root, h.school)).toBe(25);
    expect(await billMonthStartOf(h.database.db, h.root, h.gym)).toBe(1);
  });

  it('a month start changed later: the stored link stays paid, and its name follows the day the workspace has now', async () => {
    const h = await family();
    const fee = await saveExpenseTemplate(h.database, h.ws, { name: 'Sekolah Tunas', categoryAccountId: h.school, moneyAccountId: h.bank.id, amountMinor: 1_350_000, dayOfMonth: 30, payByDay: null, startsMonth: '2026-10' });
    await recordBillPayments(h.database, h.ws, { paidOn: '2026-11-30', payments: [{ templateId: fee, billMonth: '2026-11', amountMinor: 1_350_000 }] });
    const before = (await billDetail(h.database, h.ws, fee, '2026-12-07')).history.find((m) => m.month === '2026-11')!;
    expect(before).toMatchObject({ state: 'paid', window: { opensOn: '2026-11-30' } });
    expect(billMonthName(before.month, 30, await billMonthStartOf(h.database.db, h.ws, h.school))).toBe('2026-12');
    await setBookMonthStart(h.database, h.root, h.familyId, 1);
    const after = (await billDetail(h.database, h.ws, fee, '2026-12-07')).history.find((m) => m.month === '2026-11')!;
    expect(after).toMatchObject({ state: 'paid', window: { opensOn: '2026-11-30' } });
    expect(billMonthName(after.month, 30, await billMonthStartOf(h.database.db, h.ws, h.school))).toBe('2026-11');
  });
});

describe('a receipt read with another workspace open (review of 2a36194b)', () => {
  it('a Family bill (from the 25th) carries its own start day, read owner-wide or in its workspace', async () => {
    const h = await family();
    const fee = await saveExpenseTemplate(h.database, h.ws, { name: 'Sekolah Tunas', categoryAccountId: h.school, moneyAccountId: h.bank.id, amountMinor: 1_350_000, dayOfMonth: 30, payByDay: null, startsMonth: '2026-11' });
    const [paid] = await recordBillPayments(h.database, h.ws, { paidOn: '2026-11-30', payments: [{ templateId: fee, billMonth: '2026-11', amountMinor: 1_350_000 }] });
    const owner = { workspaceId: h.root.workspaceId, baseCurrency: h.root.baseCurrency };
    for (const ws of [owner, h.ws]) {
      const tx = (await listTransactions(h.database, ws)).find((t) => t.id === paid)!;
      expect(tx.bills).toEqual([expect.objectContaining({ templateId: fee, billMonth: '2026-11', dayOfMonth: 30, monthStart: 25 })]);
    }
  });
});
