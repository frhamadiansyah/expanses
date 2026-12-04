import { afterEach, describe, expect, it } from 'vitest';
import {
  BudgetError,
  budgetSheetFor,
  createAccount,
  inBook,
  listBudgets,
  personalBook,
  postTransaction,
  budgetFundClaims,
  saveBudgetAmounts,
  saveExpenseTemplate,
  sinkingFundOf,
  setAsideView,
  setBookBaseCurrency,
  setBookMonthStart,
  upsertRate,
} from '../src/index';
import { isoDate } from '@expanses/core';
import { setupDb, type TestDb } from './helpers';

/*
 * A budget's sinking fund (0140; owner 27 Nov 2026, mockup "Sinking funds"). After school club: 1.500.000 every 6 months,
 * paid in January and July, set up on 27 November 2026 in Tabungan Tagihan. Every name and figure is invented.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const SET_UP = '2026-11-27';

async function setup(balance = 6_400_000) {
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const tagihan = await createAccount(database, ws, { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: balance, openedOn: '2026-11-01' });
  const bca = await createAccount(database, ws, { name: 'BCA Tahapan', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-11-01' });
  const card = await createAccount(database, ws, { name: 'Visa Gold', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
  const club = await createAccount(database, ws, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null });
  const pay = (accountId: string, minor: number, on = '2027-01-08') =>
    postTransaction(database, ws, {
      occurredOn: on,
      description: 'After school club',
      lines: [
        { accountId: club.id, amountMinor: minor, currency: 'IDR' },
        { accountId, amountMinor: -minor, currency: 'IDR' },
      ],
    });
  const row = async (month: string) => (await listBudgets(database, ws, month)).find((r) => r.categoryAccountId === club.id)!;
  const line = async (month: string) => (await budgetSheetFor(database, ws, month)).lines.find((l) => l.id === club.id)!;
  // Saved as the sheet saves it: the stored amount keeps its id.
  const save = async (fund: { accountId: string } | null, today = SET_UP, amountMinor = 1_500_000) => {
    const id = (await listBudgets(database, ws, '2026-11')).find((r) => r.categoryAccountId === club.id)?.amounts[0]?.id;
    return saveBudgetAmounts(database, ws, { categoryAccountId: club.id, amounts: [{ id, amountMinor, frequency: 'months', every: 6, startsIn: '2027-01', fund }] }, today);
  };
  return { database, ws, tagihan, bca, card, club, pay, save, row, line };
}

describe('a budget with a sinking fund', () => {
  it('marks 750.000 in December and January, then 250.000 a month, and reads monthly on Budget', async () => {
    const { save, row, pay, tagihan } = await setup();
    await save({ accountId: tagihan.id });
    const november = await row('2026-11');
    expect(november.amounts[0]!.fund).toEqual({ accountId: tagihan.id, startedMonth: '2026-11', openingMinor: 0 });
    // The month it was set up in marks nothing: the amount reads as it always did, and the Plan shows the first mark.
    expect(november).toMatchObject({ planMinor: 0, setAsideMinor: 0, averageMinor: 750_000 });
    expect(november.amounts[0]!.fundRead).toMatchObject({ month: null, planMinor: 750_000, line: { kind: 'catch-up', monthlyMinor: 750_000, untilMonth: '2027-01', thenMinor: 250_000 } });
    expect(await row('2026-12')).toMatchObject({ planMinor: 750_000, amountMinor: 750_000, setAsideMinor: 750_000, averageMinor: 750_000 });
    expect(await row('2027-01')).toMatchObject({ planMinor: 750_000, setAsideMinor: 750_000 });
    // Nothing paid in January: the fund keeps the 1.500.000 for July, and marks nothing more.
    expect(await row('2027-02')).toMatchObject({ planMinor: 0 });
    await pay(tagihan.id, 1_500_000);
    expect(await row('2027-01')).toMatchObject({ planMinor: 750_000, fundPaidMinor: 1_500_000 });
    expect(await row('2027-02')).toMatchObject({ planMinor: 250_000, setAsideMinor: 250_000, averageMinor: 250_000 });
  });

  it('uses the set-aside as the month\'s budget: 0 left, and the January payment is not counted again', async () => {
    const { save, line, pay, tagihan } = await setup();
    await save({ accountId: tagihan.id });
    expect(await line('2026-12')).toMatchObject({ capMinor: 750_000, totalMinor: 750_000, setAsideMinor: 750_000, overMinor: 0 });
    await pay(tagihan.id, 1_500_000);
    expect(await line('2027-01')).toMatchObject({ capMinor: 750_000, totalMinor: 750_000, setAsideMinor: 750_000, overMinor: 0 });
    expect(await line('2027-02')).toMatchObject({ capMinor: 250_000, totalMinor: 250_000 });
  });

  it('marks money in the account on the 1st, lets it go when paid, and lists the fund with what it saves for', async () => {
    const { save, pay, tagihan, database, ws } = await setup();
    await save({ accountId: tagihan.id });
    expect((await setAsideView(database, ws, tagihan.id, { date: '2026-11-28' }))?.funds).toMatchObject([{ promisedMinor: 0, targetMinor: 1_500_000, dueMonth: '2027-01' }]);
    const december = (await setAsideView(database, ws, tagihan.id, { date: '2026-12-01' }))!;
    expect(december).toMatchObject({ setAsideMinor: 750_000, freeMinor: 6_400_000 - 750_000 });
    expect(december.funds).toEqual([expect.objectContaining({ name: 'After school club', billId: null, promisedMinor: 750_000, coveredMinor: 750_000, shortMinor: 0, targetMinor: 1_500_000, dueMonth: '2027-01' })]);
    expect((await setAsideView(database, ws, tagihan.id, { date: '2027-01-05' }))!.setAsideMinor).toBe(1_500_000);
    await pay(tagihan.id, 1_500_000);
    const paid = (await setAsideView(database, ws, tagihan.id, { date: '2027-01-10' }))!;
    expect(paid.setAsideMinor).toBe(0);
    expect(paid.funds[0]).toMatchObject({ promisedMinor: 0, dueMonth: '2027-07' });
  });

  it('paid from another account still counts for the fund, and the money marked is let go', async () => {
    const { save, pay, line, tagihan, bca, database, ws } = await setup();
    await save({ accountId: tagihan.id });
    await pay(bca.id, 1_500_000);
    expect(await line('2027-01')).toMatchObject({ totalMinor: 750_000, overMinor: 0 });
    expect((await setAsideView(database, ws, tagihan.id, { date: '2027-01-10' }))!.setAsideMinor).toBe(0);
  });

  it('paid more: anything over what it holds is plain spending that month; paid less: the rest stays for July', async () => {
    const more = await setup();
    await more.save({ accountId: more.tagihan.id });
    await more.pay(more.tagihan.id, 1_800_000);
    expect(await more.line('2027-01')).toMatchObject({ capMinor: 750_000, totalMinor: 1_050_000, overMinor: 300_000 });
    current?.executor.close();

    const less = await setup();
    await less.save({ accountId: less.tagihan.id });
    await less.pay(less.tagihan.id, 1_200_000);
    expect(await less.line('2027-01')).toMatchObject({ totalMinor: 750_000, overMinor: 0 });
    expect((await setAsideView(less.database, less.ws, less.tagihan.id, { date: '2027-01-10' }))!.setAsideMinor).toBe(300_000);
    // 1.200.000 left over February to July.
    expect(await less.row('2027-02')).toMatchObject({ planMinor: 200_000 });
  });

  it('set back to None lets the marked money go, and the budget reads every 6 months again', async () => {
    const { save, row, tagihan, database, ws } = await setup();
    await save({ accountId: tagihan.id });
    await save(null, '2026-12-10');
    expect((await row('2026-12')).amounts[0]!.fund).toBeNull();
    expect(await row('2026-12')).toMatchObject({ planMinor: 0, setAsideMinor: 0 });
    expect(await row('2027-01')).toMatchObject({ planMinor: 1_500_000 });
    expect(await setAsideView(database, ws, tagihan.id, { date: '2026-12-15' })).toBeNull();
  });

  it('set back to None in February keeps December and January as they were: no month already read is rewritten', async () => {
    const { save, line, row, pay, tagihan } = await setup();
    await save({ accountId: tagihan.id });
    await pay(tagihan.id, 1_500_000);
    await save(null, '2027-02-10');
    expect(await line('2026-12')).toMatchObject({ capMinor: 750_000, totalMinor: 750_000, setAsideMinor: 750_000, overMinor: 0 });
    expect(await line('2027-01')).toMatchObject({ capMinor: 750_000, totalMinor: 750_000, overMinor: 0 });
    // From February it reads every 6 months again: nothing in February, 1.500.000 in July.
    expect(await row('2027-02')).toMatchObject({ planMinor: 0, setAsideMinor: 0 });
    expect(await row('2027-07')).toMatchObject({ planMinor: 1_500_000 });
  });

  it('raised to 2.400.000 in March: December to February stay as they were, March on saves the rest', async () => {
    const { save, line, row, pay, tagihan } = await setup();
    await save({ accountId: tagihan.id });
    await pay(tagihan.id, 1_500_000);
    await save({ accountId: tagihan.id }, '2027-03-05', 2_400_000);
    expect(await line('2026-12')).toMatchObject({ capMinor: 750_000, totalMinor: 750_000, overMinor: 0 });
    expect(await line('2027-01')).toMatchObject({ capMinor: 750_000, totalMinor: 750_000, overMinor: 0 });
    expect(await line('2027-02')).toMatchObject({ capMinor: 250_000, totalMinor: 250_000, overMinor: 0 });
    // 2.400.000 less the 250.000 held, over March to July.
    expect(await row('2027-03')).toMatchObject({ planMinor: 430_000, setAsideMinor: 430_000 });
  });

  it('a change of the workspace\'s money carries the months kept with it; a running fund in the old money refuses it', async () => {
    const { save, line, pay, tagihan, database, ws } = await setup();
    await save({ accountId: tagihan.id });
    await upsertRate(database, { fromCurrency: 'IDR', toCurrency: 'SGD', onDate: isoDate(), rate: 0.000083, source: 'manual', sourceDate: isoDate() });
    const refused = await setBookBaseCurrency(database, ws, ws.bookId!, 'SGD').catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'FUND_CURRENCY' });
    await pay(tagihan.id, 1_500_000);
    await save(null, '2027-02-10');
    await setBookBaseCurrency(database, ws, ws.bookId!, 'SGD');
    // Rp 750.000 is S$62,25: December reads its mark in the new money, not 750.000 cents of it.
    expect(await line('2026-12')).toMatchObject({ capMinor: 6_225, setAsideMinor: 6_225 });
  });

  it('moving the fund keeps the month it was set up in', async () => {
    const { save, row, tagihan, bca } = await setup();
    await save({ accountId: tagihan.id });
    await save({ accountId: bca.id }, '2026-12-20');
    expect((await row('2026-12')).amounts[0]!.fund).toEqual({ accountId: bca.id, startedMonth: '2026-11', openingMinor: 0 });
  });

  it('shows the missing part when the account holds too little', async () => {
    const { save, tagihan, database, ws } = await setup(500_000);
    await save({ accountId: tagihan.id });
    const view = (await setAsideView(database, ws, tagihan.id, { date: '2026-12-02' }))!;
    expect(view.funds[0]).toMatchObject({ promisedMinor: 750_000, coveredMinor: 500_000, shortMinor: 250_000 });
  });

  it('is refused on an amount that is not every few months, and on a card', async () => {
    const { database, ws, club, tagihan, card } = await setup();
    const monthly = await saveBudgetAmounts(database, ws, { categoryAccountId: club.id, amounts: [{ amountMinor: 250_000, frequency: 'monthly', fund: { accountId: tagihan.id } }] }).catch((e: unknown) => e);
    expect(monthly).toBeInstanceOf(BudgetError);
    expect(monthly).toMatchObject({ code: 'FUND_REPEAT' });
    const onCard = await saveBudgetAmounts(database, ws, {
      categoryAccountId: club.id,
      amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: card.id } }],
    }).catch((e: unknown) => e);
    expect(onCard).toMatchObject({ code: 'FUND_ACCOUNT' });
  });
});

/*
 * Already saved (owner, 3 Dec 2026, mockup "Sinking fund flow"): Health insurance 1.200.000 a year, paid in March, set up
 * on 3 December 2026 in City Savings, with 500.000 already in the account for it. Every name and figure is invented.
 */
describe('a budget sinking fund with money already saved', () => {
  const SET_UP_DEC = '2026-12-03';

  async function insurance(balance = 3_000_000) {
    current = await setupDb();
    const { database } = current;
    const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
    const city = await createAccount(database, ws, { name: 'City Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: balance, openedOn: '2026-11-01' });
    const health = await createAccount(database, ws, { name: 'Health insurance', kind: 'expense', subtype: 'category', currency: null });
    const row = async (month: string) => (await listBudgets(database, ws, month)).find((r) => r.categoryAccountId === health.id)!;
    const line = async (month: string) => (await budgetSheetFor(database, ws, month)).lines.find((l) => l.id === health.id)!;
    const save = async (fund: { accountId: string; openingMinor?: number } | null, today = SET_UP_DEC, amountMinor = 1_200_000) => {
      const id = (await listBudgets(database, ws, '2026-12')).find((r) => r.categoryAccountId === health.id)?.amounts[0]?.id;
      return saveBudgetAmounts(database, ws, { categoryAccountId: health.id, amounts: [{ id, amountMinor, frequency: 'months', every: 12, startsIn: '2027-03', fund }] }, today);
    };
    const pay = (minor: number, on = '2027-03-10') =>
      postTransaction(database, ws, {
        occurredOn: on,
        description: 'Health insurance',
        lines: [
          { accountId: health.id, amountMinor: minor, currency: 'IDR' },
          { accountId: city.id, amountMinor: -minor, currency: 'IDR' },
        ],
      });
    const reserved = async (date: string) => (await setAsideView(database, ws, city.id, { date }))!;
    return { database, ws, city, health, row, line, save, pay, reserved };
  }

  it('marks only what is still needed: 233.334, 233.333, 233.333, then 100.000 a month', async () => {
    const { save, row, pay, city } = await insurance();
    await save({ accountId: city.id, openingMinor: 500_000 });
    const december = await row('2026-12');
    expect(december.amounts[0]!.fund).toEqual({ accountId: city.id, startedMonth: '2026-12', openingMinor: 500_000 });
    expect(december.amounts[0]!.fundRead).toMatchObject({
      month: null,
      heldMinor: 500_000,
      waiting: false,
      planMinor: 233_334,
      line: { kind: 'catch-up', monthlyMinor: 233_334, untilMonth: '2027-03', thenMinor: 100_000 },
    });
    expect(await row('2027-01')).toMatchObject({ planMinor: 233_334, setAsideMinor: 233_334 });
    expect(await row('2027-02')).toMatchObject({ planMinor: 233_333 });
    expect(await row('2027-03')).toMatchObject({ planMinor: 233_333 });
    await pay(1_200_000);
    expect(await row('2027-04')).toMatchObject({ planMinor: 100_000 });
  });

  it('is reserved in the account from the day it is saved, the set-up month too', async () => {
    const { save, reserved, city, pay, database, ws } = await insurance();
    await save({ accountId: city.id, openingMinor: 500_000 });
    const december = await reserved('2026-12-03');
    expect(december).toMatchObject({ setAsideMinor: 500_000, freeMinor: 2_500_000 });
    expect(december.funds[0]).toMatchObject({ promisedMinor: 500_000, targetMinor: 1_200_000, dueMonth: '2027-03', startsOn: null, monthlyMinor: 233_334 });
    expect((await reserved('2027-01-02')).setAsideMinor).toBe(733_334);
    expect((await reserved('2027-02-02')).setAsideMinor).toBe(966_667);
    expect((await reserved('2027-03-02')).setAsideMinor).toBe(1_200_000);
    await pay(1_200_000);
    expect((await reserved('2027-03-11')).setAsideMinor).toBe(0);
    // The bill page and the yearly view read the same claim.
    const [claim] = await budgetFundClaims(database, ws, '2026-12-03');
    expect(claim).toMatchObject({ heldMinor: 500_000, monthlyMinor: 233_334, paidInMonth: '2027-03', startsOn: null });
  });

  it('is never counted in a month\'s budget: not spent, not budgeted, not left to spend', async () => {
    const { save, line, pay, city } = await insurance();
    await save({ accountId: city.id, openingMinor: 500_000 });
    expect(await line('2026-12')).toMatchObject({ totalMinor: 0, overMinor: 0 });
    expect((await line('2026-12')).setAsideMinor ?? 0).toBe(0);
    expect(await line('2027-01')).toMatchObject({ capMinor: 233_334, totalMinor: 233_334, setAsideMinor: 233_334, overMinor: 0 });
    await pay(1_200_000);
    // The 1.200.000 comes out of the fund (500.000 of it saved before): March counts only its own mark.
    expect(await line('2027-03')).toMatchObject({ capMinor: 233_333, totalMinor: 233_333, overMinor: 0 });
  });

  it('cannot be more than the amount, nor below nothing', async () => {
    const { save, city, row } = await insurance();
    const over = await save({ accountId: city.id, openingMinor: 1_200_001 }).catch((e: unknown) => e);
    expect(over).toBeInstanceOf(BudgetError);
    expect(over).toMatchObject({ code: 'FUND_OPENING', message: 'Reserved cannot be more than the amount' });
    expect(await save({ accountId: city.id, openingMinor: -1 }).catch((e: unknown) => e)).toMatchObject({ code: 'FUND_OPENING' });
    expect(await row('2026-12')).toBeUndefined();
    // The whole amount already saved: nothing more to mark before March.
    await save({ accountId: city.id, openingMinor: 1_200_000 });
    expect(await row('2027-01')).toMatchObject({ planMinor: 0 });
  });

  it('changed in February counts from February on: January stays as it was', async () => {
    const { save, row, line, reserved, city } = await insurance();
    await save({ accountId: city.id, openingMinor: 500_000 });
    await save({ accountId: city.id, openingMinor: 700_000 }, '2027-02-05');
    const february = await row('2027-02');
    expect(february.amounts[0]!.fund).toEqual({ accountId: city.id, startedMonth: '2026-12', openingMinor: 700_000 });
    expect(await line('2027-01')).toMatchObject({ capMinor: 233_334, totalMinor: 233_334 });
    // 1.200.000 less 700.000 and January's 233.334, over February and March.
    expect(february).toMatchObject({ planMinor: 133_333 });
    expect(await row('2027-03')).toMatchObject({ planMinor: 133_333 });
    expect((await reserved('2027-02-05')).setAsideMinor).toBe(700_000 + 233_334 + 133_333);
  });

  it('changed in the month it was set up in reads afresh; left as it was, it is kept', async () => {
    const { save, row, city } = await insurance();
    await save({ accountId: city.id, openingMinor: 500_000 });
    await save({ accountId: city.id, openingMinor: 200_000 }, '2026-12-20');
    expect((await row('2026-12')).amounts[0]!.fundPins).toEqual({});
    expect(await row('2027-01')).toMatchObject({ planMinor: 333_334 });
    // An older sheet sends no Already saved: what is stored stays.
    await save({ accountId: city.id }, '2026-12-21');
    expect((await row('2026-12')).amounts[0]!.fund).toMatchObject({ openingMinor: 200_000 });
  });

  it('set to None clears it; set up again, it starts from nothing', async () => {
    const { save, row, reserved, city, database, ws } = await insurance();
    await save({ accountId: city.id, openingMinor: 500_000 });
    await save(null, '2026-12-10');
    expect((await row('2026-12')).amounts[0]!.fund).toBeNull();
    expect(await setAsideView(database, ws, city.id, { date: '2026-12-10' })).toBeNull();
    await save({ accountId: city.id }, '2026-12-11');
    expect((await row('2026-12')).amounts[0]!.fund).toMatchObject({ openingMinor: 0 });
    expect((await reserved('2026-12-11')).setAsideMinor).toBe(0);
  });

  it('without money already saved it waits: its row says it starts on the first day of the next budget month', async () => {
    const { save, row, city, database, ws } = await insurance();
    await setBookMonthStart(database, ws, ws.bookId!, 25);
    await save({ accountId: city.id });
    expect((await row('2026-12')).amounts[0]!.fundRead).toMatchObject({ heldMinor: 0, waiting: true, planMinor: 400_000 });
    const [claim] = await budgetFundClaims(database, ws, '2026-12-03');
    // Months start on the 25th: January is 25 Dec – 24 Jan.
    expect(claim).toMatchObject({ heldMinor: 0, monthlyMinor: 400_000, paidInMonth: '2027-03', startsOn: '2026-12-25' });
    const view = (await setAsideView(database, ws, city.id, { date: '2026-12-03' }))!;
    expect(view.funds[0]).toMatchObject({ promisedMinor: 0, startsOn: '2026-12-25', monthlyMinor: 400_000 });
    // From the first mark on it holds money and reads as a bar again.
    const [january] = await budgetFundClaims(database, ws, '2026-12-26');
    expect(january).toMatchObject({ heldMinor: 400_000, startsOn: null });
  });
});

describe('a fund is set on the bill only (owner, 4 Dec 2026, 1A)', () => {
  it('a bill copied into a budget with no fund keeps its Sinking fund on the bill, never on the budget', async () => {
    const { database, ws, tagihan, bca, club, row } = await setup();
    const bill = await saveExpenseTemplate(database, ws, { name: 'Club fee', categoryAccountId: club.id, moneyAccountId: bca.id, amountMinor: 1_500_000, dayOfMonth: 10, repeat: 'months', repeatMonth: 1, repeatEvery: 6 });
    await saveBudgetAmounts(database, ws, { categoryAccountId: club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', copiedFromTemplateId: bill }] }, SET_UP);
    await saveExpenseTemplate(database, ws, { id: bill, name: 'Club fee', categoryAccountId: club.id, moneyAccountId: bca.id, amountMinor: 1_500_000, dayOfMonth: 10, repeat: 'months', repeatMonth: 1, repeatEvery: 6, fund: { accountId: tagihan.id } });
    expect(await sinkingFundOf(database, ws, bill)).toMatchObject({ accountId: tagihan.id });
    expect((await row(isoDate().slice(0, 7))).amounts[0]!.fund).toBeNull();
  });
});
