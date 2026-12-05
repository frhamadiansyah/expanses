import { expenseLines, monthPeriod } from '@expanses/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  budgetSheetFor,
  categoryTotalsIn,
  createAccount,
  inBook,
  linkPurchaseToBill,
  listAccounts,
  monthBillItems,
  monthlyBills,
  personalBook,
  postTransaction,
  recordBillPayments,
  saveBudget,
  saveExpenseTemplate,
  setBookMonthStart,
  skipBill,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * A bill paid early (owner, 5 Dec 2026): months start on the 25th; a school fee out on the 30th, due by the 10th, moved
 * to out on the 1st after its payments were linked. December's bill (25 Nov – 24 Dec) was paid on 14 Nov, November's on
 * 26 Oct, October's skipped. December's spending must hold December's bill, November's November's, January's neither.
 * Figures and names invented.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const TODAY = '2026-12-05';
const DEC_FEE = 3_500_000;
const NOV_FEE = 3_530_000;

async function school() {
  current = await setupDb();
  const { database } = current;
  const book = await personalBook(database, current.ws);
  const ws = inBook(current.ws, book.id);
  const card = await createAccount(database, ws, { name: 'Kartu Melati', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
  const tuition = (await listAccounts(database, ws)).find((a) => a.systemKey === 'education.tuition_fees')!.id;
  await setBookMonthStart(database, ws, book.id, 25);
  const fields = { name: 'Sekolah Cendekia', categoryAccountId: tuition, moneyAccountId: card.id, amountMinor: DEC_FEE, payByDay: 10 };
  const bill = await saveExpenseTemplate(database, ws, { ...fields, dayOfMonth: 30, startsMonth: '2026-10' });
  await skipBill(database, ws, bill, '2026-10');
  await saveBudget(database, ws, { categoryAccountId: tuition, amountMinor: 7_000_000 });
  const purchase = (occurredOn: string, amountMinor: number) =>
    postTransaction(database, ws, { occurredOn, description: 'Sekolah Cendekia', lines: expenseLines({ categoryAccountId: tuition, paymentAccountId: card.id, amountMinor, currency: 'IDR' }) });
  const pay = async (paidOn: string, billMonth: string, amountMinor: number) =>
    (await recordBillPayments(database, ws, { paidOn, payments: [{ templateId: bill, billMonth, amountMinor, moneyAccountId: card.id }] }))[0]!;
  const link = async (occurredOn: string, billMonth: string, amountMinor: number) => {
    const id = await purchase(occurredOn, amountMinor);
    await linkPurchaseToBill(database, ws, { templateId: bill, billMonth, transactionId: id, today: TODAY });
    return id;
  };
  /** Bill row on the Add form: one purchase that settles a bill's month (`billLinks`), no bill of its own. */
  const billRow = (occurredOn: string, billMonth: string, amountMinor: number) =>
    postTransaction(database, ws, {
      occurredOn,
      description: 'Sekolah Cendekia',
      lines: expenseLines({ categoryAccountId: tuition, paymentAccountId: card.id, amountMinor, currency: 'IDR' }),
      billLinks: [{ templateId: bill, billMonth }],
    });
  /** Edited today: out on the 1st, due by the 10th. */
  const moveToFirst = () => saveExpenseTemplate(database, ws, { ...fields, id: bill, dayOfMonth: 1 });
  const spent = async (month: string) => {
    const sheet = await budgetSheetFor(database, ws, month);
    const walk = (lines: typeof sheet.lines): number | undefined => {
      for (const line of lines) {
        if (line.id === tuition) return line.totalMinor;
        const found = walk(line.children);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    return walk(sheet.lines) ?? 0;
  };
  const totals = async (month: string) => {
    const { from, to } = monthPeriod(month, 25);
    return (await categoryTotalsIn(database, ws, 'expense', from, to, { billMonths: true })).rows.find((r) => r.accountId === tuition)?.amountBaseMinor ?? 0;
  };
  const paidInItems = async (month: string) => {
    const item = (await monthBillItems(database, ws, { month, today: TODAY })).find((i) => i.billId === bill && i.kind === 'bill');
    return item ? { paid: item.paid, paidMinor: item.paidMinor[tuition] ?? 0 } : null;
  };
  return { database, ws, book, card, tuition, bill, pay, link, billRow, moveToFirst, spent, totals, paidInItems };
}

type School = Awaited<ReturnType<typeof school>>;

async function expectMonths(h: School) {
  expect({ nov: await h.spent('2026-11'), dec: await h.spent('2026-12'), jan: await h.spent('2027-01') }).toEqual({ nov: NOV_FEE, dec: DEC_FEE, jan: 0 });
  expect({ nov: await h.totals('2026-11'), dec: await h.totals('2026-12'), jan: await h.totals('2027-01') }).toEqual({ nov: NOV_FEE, dec: DEC_FEE, jan: 0 });
  // The bills page agrees: December's bill (out 1 Dec) is paid, and Spending's bill line holds its payment.
  expect((await monthlyBills(h.database, h.ws, TODAY)).find((b) => b.id === h.bill)).toMatchObject({ billMonth: '2026-12', state: 'paid', paidOn: '2026-11-14' });
  expect(await h.paidInItems('2026-12')).toEqual({ paid: true, paidMinor: DEC_FEE });
}

describe('a school fee paid early, moved from out on the 30th to the 1st', () => {
  it('paid with Pay from the card', async () => {
    const h = await school();
    await h.pay('2026-10-26', '2026-11', NOV_FEE);
    await h.pay('2026-11-14', '2026-12', DEC_FEE);
    await h.moveToFirst();
    await expectMonths(h);
  });

  it('card purchases linked afterwards (Link a purchase, from the bill or the receipt)', async () => {
    const h = await school();
    await h.link('2026-10-26', '2026-11', NOV_FEE);
    await h.link('2026-11-14', '2026-12', DEC_FEE);
    await h.moveToFirst();
    await expectMonths(h);
  });

  it('November paid with Pay, December linked afterwards', async () => {
    const h = await school();
    await h.pay('2026-10-26', '2026-11', NOV_FEE);
    await h.link('2026-11-14', '2026-12', DEC_FEE);
    await h.moveToFirst();
    await expectMonths(h);
  });

  it('linked by the Bill row of the Add form', async () => {
    const h = await school();
    await h.billRow('2026-10-26', '2026-11', NOV_FEE);
    await h.billRow('2026-11-14', '2026-12', DEC_FEE);
    await h.moveToFirst();
    await expectMonths(h);
  });

  it('one purchase linked to two bills of December counts in December; to bills of two months, where it was spent', async () => {
    const h = await school();
    await h.moveToFirst();
    // A uniform bill out on the 3rd, beside the fee out on the 1st (by then): December's both, 1 Dec and 3 Dec.
    const uniform = await saveExpenseTemplate(h.database, h.ws, { name: 'Seragam', categoryAccountId: h.tuition, moneyAccountId: h.card.id, amountMinor: 400_000, dayOfMonth: 3, startsMonth: '2026-11' });
    await postTransaction(h.database, h.ws, {
      occurredOn: '2026-11-14',
      description: 'Sekolah Cendekia',
      lines: expenseLines({ categoryAccountId: h.tuition, paymentAccountId: h.card.id, amountMinor: 3_900_000, currency: 'IDR' }),
      billLinks: [{ templateId: uniform, billMonth: '2026-12' }, { templateId: h.bill, billMonth: '2026-12' }],
    });
    expect({ nov: await h.totals('2026-11'), dec: await h.totals('2026-12') }).toEqual({ nov: 0, dec: 3_900_000 });
    // November's uniform and January's fee in one purchase: no one month to move it to.
    await postTransaction(h.database, h.ws, {
      occurredOn: '2026-11-20',
      description: 'Sekolah Cendekia',
      lines: expenseLines({ categoryAccountId: h.tuition, paymentAccountId: h.card.id, amountMinor: 3_900_000, currency: 'IDR' }),
      billLinks: [{ templateId: uniform, billMonth: '2026-11' }, { templateId: h.bill, billMonth: '2027-01' }],
    });
    expect({ nov: await h.totals('2026-11'), dec: await h.totals('2026-12'), jan: await h.totals('2027-01') }).toEqual({ nov: 3_900_000, dec: 3_900_000, jan: 0 });
  });
});
