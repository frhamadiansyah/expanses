import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAccount,
  createBook,
  deleteExpenseTemplate,
  inBook,
  listBudgets,
  saveBudgetAmounts,
  yearlyBudgetFor,
  listAccounts,
  personalBook,
  planBillsFor,
  planBillsMonthly,
  recordBillPayments,
  saveExpenseTemplate,
  setBookMonthStart,
  skipBill,
  upsertRate,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * Plan without dates (owner, 3 Dec 2026, N1): the Plan tab's Fixed budget is every bill at its usual month — monthly as
 * it is, every N months ÷ N, a year ÷ 12, every N weeks × 52 ÷ (12·N) — the same in every month. Invented bank, names
 * and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

async function setup() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T12:00:00'));
  current = await setupDb();
  const { database } = current;
  const book = (await personalBook(database, current.ws)).id;
  const ws = inBook(current.ws, book);
  const all = await listAccounts(database, ws);
  const category = (key: string) => all.find((a) => a.systemKey === key)!.id;
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 50_000_000, openedOn: '2026-01-01' })).id;
  const savings = (await createAccount(database, ws, { name: 'Tabungan Contoh', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-01-01' })).id;
  const electricity = category('utilities.electricity');
  const internet = category('utilities.internet_provider');
  const bill = (input: Parameters<typeof saveExpenseTemplate>[2]) => saveExpenseTemplate(database, ws, input);
  return { database, ws, book, bank, savings, electricity, internet, bill };
}

const read = async (h: Awaited<ReturnType<typeof setup>>, today = '2026-12-03') => planBillsMonthly(h.database, h.ws, { today });
const figures = (r: Awaited<ReturnType<typeof read>>) => r.bills.map((bill) => [bill.name, bill.minor, bill.approx]);

describe('the Plan tab reads every bill at its usual month (owner, 3 Dec 2026)', () => {
  it('a monthly bill as it is; a yearly one ÷ 12; every 6 months ÷ 6; a week × 52 ÷ 12 — by name, the total added', async () => {
    const h = await setup();
    await h.bill({ name: 'Estate fee', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 380_000, dayOfMonth: 5, startsMonth: '2026-09' });
    await h.bill({ name: 'Car tax', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 2_400_000, dayOfMonth: 20, repeat: 'yearly', repeatMonth: 1 });
    await h.bill({ name: 'Insurance', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 1_500_000, dayOfMonth: 10, repeat: 'months', repeatMonth: 3, repeatEvery: 6 });
    await h.bill({ name: 'Laundry', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 350_000, dayOfMonth: 1, repeat: 'weeks', repeatEvery: 1, startsOn: '2026-12-01' });
    const plan = await read(h);
    expect(figures(plan)).toEqual([
      ['Car tax', 200_000, false],
      ['Estate fee', 380_000, false],
      ['Insurance', 250_000, false],
      // 350.000 × 52 ÷ 12 = 1.516.667, shown to the 1.000 with ≈.
      ['Laundry', 1_517_000, true],
    ]);
    expect(plan.minor).toBe(200_000 + 380_000 + 250_000 + 1_517_000);
    expect(plan.currency).toBe('IDR');
    expect(plan.missing).toEqual([]);
    const car = plan.bills.find((bill) => bill.name === 'Car tax')!;
    expect(car).toMatchObject({ billId: car.id, categoryId: h.internet, exactMinor: 200_000, setting: { amountMinor: 2_400_000, currency: 'IDR', repeat: 'yearly', every: 12 } });
    expect(plan.bills.find((bill) => bill.name === 'Laundry')!.setting).toEqual({ amountMinor: 350_000, currency: 'IDR', repeat: 'weeks', every: 1 });
    expect(plan.bills.find((bill) => bill.name === 'Estate fee')!.setting).toEqual({ amountMinor: 380_000, currency: 'IDR', repeat: 'monthly', every: 1 });
  });

  it('every 3 weeks: the figure a budget set the same way shows — 1.003.500 is ≈1.450.000; 900.000 is ≈1.300.000', async () => {
    const h = await setup();
    await h.bill({ name: 'Power token', categoryAccountId: h.electricity, moneyAccountId: h.bank, amountMinor: 1_003_500, dayOfMonth: 3, repeat: 'weeks', repeatEvery: 3, startsOn: '2026-11-03' });
    await h.bill({ name: 'Water token', categoryAccountId: h.electricity, moneyAccountId: h.bank, amountMinor: 900_000, dayOfMonth: 3, repeat: 'weeks', repeatEvery: 3, startsOn: '2026-11-03' });
    const plan = await read(h);
    expect(plan.bills.map((bill) => [bill.name, bill.exactMinor, bill.minor, bill.approx])).toEqual([
      ['Power token', 1_449_500, 1_450_000, true],
      ['Water token', 1_300_000, 1_300_000, true],
    ]);
  });

  it('is the same Plan in every month: a bill due outside this budget month, or a yearly one months away, still counts', async () => {
    const h = await setup();
    // Months from the 25th: a bill on the 30th falls in next budget month, the yearly one in March.
    await setBookMonthStart(h.database, h.ws, h.book, 25);
    await h.bill({ name: 'Cleaner', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 650_000, dayOfMonth: 30, startsMonth: '2026-12' });
    await h.bill({ name: 'Car tax', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 1_200_000, dayOfMonth: 5, repeat: 'yearly', repeatMonth: 3 });
    const dated = await planBillsFor(h.database, h.ws, { today: '2026-12-03' });
    expect(dated.bills.map((bill) => bill.name)).toEqual([]);
    const december = await read(h, '2026-12-03');
    const january = await read(h, '2027-01-10');
    expect(figures(december)).toEqual([
      ['Car tax', 100_000, false],
      ['Cleaner', 650_000, false],
    ]);
    expect(january).toEqual(december);
  });

  it('leaves out a bill turned off or archived; a skipped or paused month changes nothing', async () => {
    const h = await setup();
    const internet = await h.bill({ name: 'Internet', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 310_000, dayOfMonth: 12, startsMonth: '2026-09' });
    await h.bill({ name: 'Old gym', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 200_000, dayOfMonth: 12, startsMonth: '2026-09', active: false });
    const gone = await h.bill({ name: 'Old phone', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 100_000, dayOfMonth: 12, startsMonth: '2026-09' });
    await deleteExpenseTemplate(h.database, h.ws, gone);
    await skipBill(h.database, h.ws, internet, '2026-12');
    expect(figures(await read(h))).toEqual([['Internet', 310_000, false]]);
  });

  it('a bill with no amount counts what it came to last time; one never paid is left out', async () => {
    const h = await setup();
    const water = await h.bill({ name: 'Water', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: null, dayOfMonth: 8, startsMonth: '2026-10' });
    await h.bill({ name: 'Gas', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: null, dayOfMonth: 8, startsMonth: '2026-10' });
    await recordBillPayments(h.database, h.ws, { paidOn: '2026-10-08', payments: [{ templateId: water, billMonth: '2026-10', amountMinor: 120_000 }] });
    await recordBillPayments(h.database, h.ws, { paidOn: '2026-11-08', payments: [{ templateId: water, billMonth: '2026-11', amountMinor: 145_000 }] });
    const plan = await read(h);
    expect(figures(plan)).toEqual([['Water', 145_000, false]]);
    expect(plan.minor).toBe(145_000);
  });

  it("a bill in another currency at today's rate; with no rate it is left out and named", async () => {
    const h = await setup();
    await upsertRate(h.database, { fromCurrency: 'SGD', toCurrency: 'IDR', onDate: '2026-12-01', rate: 12_000, source: 'manual', sourceDate: '2026-12-01' });
    await h.bill({ name: 'Life cover', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 12_000, dayOfMonth: 5, repeat: 'yearly', repeatMonth: 6, currency: 'SGD' });
    await h.bill({ name: 'Cloud storage', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 999, dayOfMonth: 5, startsMonth: '2026-09', currency: 'USD' });
    const plan = await read(h);
    // SGD 120,00 a year at 12.000 is 1.440.000 a year: 120.000 a month.
    expect(figures(plan)).toEqual([['Life cover', 120_000, false]]);
    expect(plan.bills[0]!.setting).toEqual({ amountMinor: 12_000, currency: 'SGD', repeat: 'yearly', every: 12 });
    expect(plan.missing.map((miss) => miss.currency)).toEqual(['USD']);
  });

  it('a bill with a sinking fund is under Set aside at what its fund really puts aside this month (owner, 4 Dec 2026, 2A)', async () => {
    const h = await setup();
    // Health insurance: 1.200.000 a year, paid 15 March, 500.000 already reserved on 3 December: 700.000 over
    // December..February is 233.334 a month — not 1.200.000 ÷ 12.
    await h.bill({ name: 'Health insurance', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 1_200_000, dayOfMonth: 15, repeat: 'yearly', repeatMonth: 3, fund: { accountId: h.savings, alreadySavedMinor: 500_000 } });
    await h.bill({ name: 'Estate fee', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 380_000, dayOfMonth: 5, startsMonth: '2026-09' });
    const plan = await read(h);
    expect(figures(plan)).toEqual([['Estate fee', 380_000, false]]);
    expect(plan.minor).toBe(380_000);
    expect(plan.setAside.map((bill) => [bill.name, bill.minor, bill.approx, bill.accountName])).toEqual([['Health insurance', 233_334, false, 'Tabungan Contoh']]);
    expect(plan.setAsideMinor).toBe(233_334);
    expect(plan.setAside[0]!.setting).toMatchObject({ amountMinor: 1_200_000, repeat: 'yearly', every: 12 });
    // Left to spend reads the same 233.334 as the month's "· reserved".
    const dated = await planBillsFor(h.database, h.ws, { today: '2026-12-03' });
    expect(dated.bills.find((bill) => bill.name === 'Health insurance · reserved')?.minor).toBe(233_334);
  });

  it('a fund that already holds the whole bill puts nothing aside this month: Set aside shows 0', async () => {
    const h = await setup();
    await h.bill({ name: 'Car tax', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 1_200_000, dayOfMonth: 5, repeat: 'yearly', repeatMonth: 3, fund: { accountId: h.savings, alreadySavedMinor: 1_200_000 } });
    const plan = await read(h);
    expect(plan.bills).toEqual([]);
    expect(plan.setAside.map((bill) => [bill.name, bill.minor])).toEqual([['Car tax', 0]]);
  });

  it('reads only the open book’s bills', async () => {
    const h = await setup();
    await h.bill({ name: 'Internet', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 310_000, dayOfMonth: 12, startsMonth: '2026-09' });
    const business = await createBook(h.database, h.ws, { name: 'Business', kind: 'business', baseCurrency: 'IDR' });
    const office = await createAccount(h.database, inBook(h.ws, business), { name: 'Office rent', kind: 'expense', subtype: 'category', currency: null });
    await saveExpenseTemplate(h.database, inBook(h.ws, business), { name: 'Office', categoryAccountId: office.id, moneyAccountId: h.bank, amountMinor: 2_000_000, dayOfMonth: 1, startsMonth: '2026-09' });
    expect(figures(await read(h))).toEqual([['Internet', 310_000, false]]);
    expect(figures(await planBillsMonthly(h.database, inBook(h.ws, business), { today: '2026-12-03' }))).toEqual([['Office', 2_000_000, false]]);
  });
});

describe('a bill saving up, copied into a yearly budget amount (review, 4 Dec 2026): counted once', () => {
  it('Set aside on the Monthly budget, absent from the Yearly budget', async () => {
    const h = await setup();
    const insurance = await h.bill({ name: 'Home insurance', categoryAccountId: h.internet, moneyAccountId: h.bank, amountMinor: 1_200_000, dayOfMonth: 15, repeat: 'yearly', repeatMonth: 3, fund: { accountId: h.savings, alreadySavedMinor: 500_000 } });
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: h.internet, amounts: [{ amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-03', copiedFromTemplateId: insurance }] }, '2026-12-03');
    const amount = (await listBudgets(h.database, h.ws, '2026-12')).find((row) => row.categoryAccountId === h.internet)!.amounts[0]!;
    expect(amount.billFund).toBe(true);
    expect((await read(h)).setAside.map((bill) => [bill.name, bill.minor])).toEqual([['Home insurance', 233_334]]);
    const yearly = await yearlyBudgetFor(h.database, h.ws, '2027', '2026-12-03');
    expect(JSON.stringify(yearly.rows)).not.toContain(h.internet);
  });
});
