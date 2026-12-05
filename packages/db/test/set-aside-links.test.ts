import { transferLines } from '@expanses/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAccount,
  inBook,
  linkSetAside,
  markSetAsideHeld,
  monthBillItems,
  personalBook,
  postTransaction,
  replaceTransaction,
  saveExpenseTemplate,
  setAsideChoicesForTransfer,
  setAsideMonths,
  setAsideTransfers,
  sinkingFundViews,
  unlinkSetAside,
  voidTransaction,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * H5 and option c (owner, 5 Dec 2026): a transfer into a fund's account linked to a bill's set-aside month, or the month
 * marked "Already in the account". A confirmation only: the fund's saved total stays its plan. Invented names and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

async function world() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T12:00:00'));
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const bank = (await createAccount(database, ws, { name: 'Salary account', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
  const savings = (await createAccount(database, ws, { name: 'City Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 1_000_000, openedOn: '2026-01-01' })).id;
  const roads = (await createAccount(database, ws, { name: 'Road tax', kind: 'expense', subtype: 'category', currency: null })).id;
  const cover = (await createAccount(database, ws, { name: 'Cover', kind: 'expense', subtype: 'category', currency: null })).id;
  // 2.400.000 by September: 266.667 a month from December. 1.200.000 by March: 400.000 a month.
  const carTax = await saveExpenseTemplate(database, ws, { name: 'Car tax', categoryAccountId: roads, moneyAccountId: bank, amountMinor: 2_400_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 9, fund: { accountId: savings } });
  const health = await saveExpenseTemplate(database, ws, { name: 'Health cover', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 3, fund: { accountId: savings } });
  const move = (on: string, minor: number) => postTransaction(database, ws, { occurredOn: on, description: 'To savings', lines: transferLines({ fromAccountId: bank, toAccountId: savings, amountMinor: minor, currency: 'IDR' }) });
  return { database, ws, bank, savings, carTax, health, move };
}

const reserved = async (w: Awaited<ReturnType<typeof world>>, billId: string, month = '2026-12') =>
  (await monthBillItems(w.database, w.ws, { month, today: '2026-12-05' })).find((item) => item.billId === billId && item.kind === 'aside')?.reservedMinor;

describe('set-aside links', () => {
  it('a transfer split across two bills reserves each month; each fund’s saved total counts what was put by (B)', async () => {
    const w = await world();
    // Funds set from this version on: December needs its tick, so nothing is put by yet.
    expect((await sinkingFundViews(w.database, w.ws, '2026-12-05')).map((fund) => [fund.name, fund.savedMinor, fund.planSavedMinor])).toEqual([
      ['Health cover', 0, 400_000],
      ['Car tax', 0, 266_667],
    ]);
    const transfer = await w.move('2026-12-03', 500_000);
    // Linked with no figure: what the month still needs, from what is free of the transfer.
    expect(await linkSetAside(w.database, w.ws, { billId: w.carTax, month: '2026-12', transactionId: transfer })).toBe(266_667);
    expect(await linkSetAside(w.database, w.ws, { billId: w.health, month: '2026-12', transactionId: transfer })).toBe(233_333);
    expect(await reserved(w, w.carTax)).toBe(266_667);
    expect(await reserved(w, w.health)).toBe(233_333);
    // Nothing of it is free now.
    await expect(linkSetAside(w.database, w.ws, { billId: w.health, month: '2026-11', transactionId: transfer })).rejects.toThrow('All of that transfer is linked already');
    // Car tax's December is put by in full; Health cover's in part (233.333 of 400.000).
    expect((await sinkingFundViews(w.database, w.ws, '2026-12-05')).map((fund) => [fund.name, fund.savedMinor])).toEqual([
      ['Health cover', 233_333],
      ['Car tax', 266_667],
    ]);
    const listed = (await setAsideTransfers(w.database, w.ws, w.carTax, '2026-12', '2026-12-05')).transfers;
    expect(listed.map((row) => [row.amountMinor, row.freeMinor, row.linked.map((link) => link.billName).sort()])).toEqual([[500_000, 0, ['Car tax', 'Health cover']]]);
  });

  it('a month not begun yet takes no more than the fund’s monthly figure, never the whole transfer (review fix 5)', async () => {
    const w = await world();
    // Late in the month: a workspace month the fund has not begun yet.
    const transfer = await w.move('2026-12-28', 1_000_000);
    expect(await linkSetAside(w.database, w.ws, { billId: w.carTax, month: '2027-01', transactionId: transfer, today: '2026-12-28' })).toBe(266_667);
  });

  it('Already in the account reserves what the month still needs, and taken back reserves nothing', async () => {
    const w = await world();
    expect(await markSetAsideHeld(w.database, w.ws, { billId: w.carTax, month: '2026-12' })).toBe(266_667);
    const months = await setAsideMonths(w.database, w.ws, w.carTax, '2026-12-05');
    expect(months[0]).toMatchObject({ month: '2026-12', amountMinor: 266_667, reservedMinor: 266_667, leftMinor: 0, held: true });
    await expect(markSetAsideHeld(w.database, w.ws, { billId: w.carTax, month: '2026-12' })).resolves.toBe(266_667);
    await unlinkSetAside(w.database, w.ws, { billId: w.carTax, month: '2026-12', transactionId: null });
    expect(await reserved(w, w.carTax)).toBe(0);
  });

  it('an edited transfer keeps its link; a deleted one reserves nothing', async () => {
    const w = await world();
    const transfer = await w.move('2026-12-03', 300_000);
    await linkSetAside(w.database, w.ws, { billId: w.carTax, month: '2026-12', transactionId: transfer });
    const edited = await replaceTransaction(w.database, w.ws, transfer, { occurredOn: '2026-12-04', description: 'To savings', lines: transferLines({ fromAccountId: w.bank, toAccountId: w.savings, amountMinor: 300_000, currency: 'IDR' }) });
    expect(await reserved(w, w.carTax)).toBe(266_667);
    expect((await setAsideMonths(w.database, w.ws, w.carTax, '2026-12-05'))[0]!.transferDays).toEqual(['2026-12-04']);
    await voidTransaction(w.database, w.ws, edited);
    expect(await reserved(w, w.carTax)).toBe(0);
  });

  it('only a transfer into the fund’s account links; from the transfer, the bills saving there are offered', async () => {
    const w = await world();
    const elsewhere = await postTransaction(w.database, w.ws, { occurredOn: '2026-12-03', description: 'Back', lines: transferLines({ fromAccountId: w.savings, toAccountId: w.bank, amountMinor: 100_000, currency: 'IDR' }) });
    await expect(linkSetAside(w.database, w.ws, { billId: w.carTax, month: '2026-12', transactionId: elsewhere })).rejects.toThrow('Only a transfer into City Savings');
    expect(await setAsideChoicesForTransfer(w.database, w.ws, elsewhere, '2026-12-05')).toBeNull();
    const transfer = await w.move('2026-12-03', 200_000);
    await linkSetAside(w.database, w.ws, { billId: w.carTax, month: '2026-12', transactionId: transfer, amountMinor: 100_000 });
    const read = await setAsideChoicesForTransfer(w.database, w.ws, transfer, '2026-12-05');
    expect(read?.transfer.freeMinor).toBe(100_000);
    expect(read?.choices.map((row) => [row.name, row.month, row.leftMinor, row.linkedMinor])).toEqual([
      ['Car tax', '2026-12', 266_667, 100_000],
      ['Health cover', '2026-12', 400_000, 0],
    ]);
  });
});
