import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  billChoicesForPurchase,
  billDetail,
  billLinkMonth,
  billOfPurchase,
  createAccount,
  fixBillFirstMonthsOnce,
  linkPurchaseToBill,
  listAccounts,
  listExpenseTemplates,
  postTransaction,
  saveExpenseTemplate,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * The owner's "Mazda Service" (26 Nov 2026): every 6 months from October, due by the 1st, added today — after
 * October 2026 had passed — and then the card purchase of 2 Oct 2026 linked to it. Its page said "October 2027 bill ·
 * ✓ Paid 2 Oct · Out and due 1 Oct 2027", and the payment "Paid in 2027".
 */
const TODAY = '2026-11-26';

let current: TestDb | undefined;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00`));
});
afterEach(() => {
  vi.useRealTimers();
  current?.executor.close();
  current = undefined;
});

async function setup() {
  current = await setupDb();
  const { database, ws } = current;
  const card = await createAccount(database, ws, { name: 'BCA Visa', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
  const category = (await listAccounts(database, ws)).find((a) => a.systemKey === 'transportation.vehicle_maintenance')!.id;
  const service = await postTransaction(database, ws, {
    occurredOn: '2026-10-02',
    description: 'Mazda service',
    lines: [
      { accountId: category, amountMinor: 5_000_000_00, currency: 'IDR' },
      { accountId: card.id, amountMinor: -5_000_000_00, currency: 'IDR' },
    ],
  });
  const save = () =>
    saveExpenseTemplate(database, ws, {
      name: 'Mazda Service', categoryAccountId: category, moneyAccountId: card.id, amountMinor: 5_000_000_00, dayOfMonth: 1, repeat: 'months', repeatMonth: 10, repeatEvery: 6,
    });
  const startsMonth = async (id: string) => (await listExpenseTemplates(database, ws)).find((t) => t.id === id)!.startsMonth;
  return { database, ws, card, category, service, save, startsMonth };
}

it('a bill added after its starting month is first owed at the next occurrence of its gap: April 2027, not October 2027', async () => {
  const h = await setup();
  const bill = await h.save();
  expect(await h.startsMonth(bill)).toBe('2027-04');
  const { bill: row } = await billDetail(h.database, h.ws, bill, TODAY);
  expect(row).toMatchObject({ billMonth: '2027-04', state: 'upcoming', window: { opensOn: '2027-04-01', payBy: '2027-04-01' } });
});

it('the purchase of 2 Oct 2026 links to the October 2026 occurrence, and the page then speaks for April 2027', async () => {
  const h = await setup();
  const bill = await h.save();
  expect(await billLinkMonth(h.database, h.ws, { templateId: bill, purchasedOn: '2026-10-02', today: TODAY })).toMatchObject({ month: '2026-10', ask: true });
  // The purchase's own form offers the bill at the same month.
  expect((await billChoicesForPurchase(h.database, h.ws, { purchasedOn: '2026-10-02', today: TODAY })).filter((c) => c.templateId === bill).map((c) => c.billMonth)).toEqual(['2026-10']);
  await linkPurchaseToBill(h.database, h.ws, { templateId: bill, billMonth: '2026-10', transactionId: h.service, today: TODAY });
  const detail = await billDetail(h.database, h.ws, bill, TODAY);
  expect(detail.bill).toMatchObject({ billMonth: '2027-04', state: 'upcoming' });
  expect(detail.history.map((r) => [r.month, r.state, r.paidOn])).toEqual([['2026-10', 'paid', '2026-10-02']]);
});

it('a bill saved by an older build (first month October 2027, the purchase linked to it) is put right once', async () => {
  const h = await setup();
  const bill = await h.save();
  // As the older build left it.
  await h.database.db.run(sql`UPDATE bill_windows SET starts_month = '2027-10' WHERE template_id = ${bill}`);
  await h.database.db.run(sql`INSERT INTO bill_payments (transaction_id, workspace_id, template_id, bill_month) VALUES (${h.service}, ${h.ws.workspaceId}, ${bill}, '2027-10')`);
  expect((await billDetail(h.database, h.ws, bill, TODAY)).bill).toMatchObject({ billMonth: '2027-10', state: 'paid' });

  expect(await fixBillFirstMonthsOnce(h.database, h.ws, TODAY)).toEqual({ starts: 1, links: 1 });
  expect(await h.startsMonth(bill)).toBe('2027-04');
  expect(await billOfPurchase(h.database, h.ws, h.service)).toMatchObject({ templateId: bill, billMonth: '2026-10' });
  const detail = await billDetail(h.database, h.ws, bill, TODAY);
  expect(detail.bill).toMatchObject({ billMonth: '2027-04', state: 'upcoming' });
  expect(detail.history.find((r) => r.month === '2026-10')).toMatchObject({ state: 'paid', paidOn: '2026-10-02' });
  expect(detail.history.find((r) => r.month === '2027-10')).toBeUndefined();

  // Once: asked again it does nothing, even to a link made by hand since.
  await h.database.db.run(sql`UPDATE bill_payments SET bill_month = '2027-10' WHERE transaction_id = ${h.service}`);
  expect(await fixBillFirstMonthsOnce(h.database, h.ws, TODAY)).toEqual({ starts: 0, links: 0 });
  expect(await billOfPurchase(h.database, h.ws, h.service)).toMatchObject({ billMonth: '2027-10' });
});

it('moves the link too when the partner\'s phone already put the first month right', async () => {
  const h = await setup();
  const bill = await h.save();
  // The first month came back from the other phone as April 2027; the link is still October 2027 here.
  await h.database.db.run(sql`INSERT INTO bill_payments (transaction_id, workspace_id, template_id, bill_month) VALUES (${h.service}, ${h.ws.workspaceId}, ${bill}, '2027-10')`);
  expect(await fixBillFirstMonthsOnce(h.database, h.ws, TODAY)).toEqual({ starts: 0, links: 1 });
  expect(await billOfPurchase(h.database, h.ws, h.service)).toMatchObject({ billMonth: '2026-10' });
});

it('leaves a bill whose first month is right, and a link made to its first occurrence paid early', async () => {
  const h = await setup();
  // Every 6 months from December, added 26 Nov: December 2026 is the next one, and a 20 Nov purchase pays it early.
  const early = await postTransaction(h.database, h.ws, {
    occurredOn: '2026-11-20',
    description: 'Tyres',
    lines: [
      { accountId: h.category, amountMinor: 1_200_000_00, currency: 'IDR' },
      { accountId: h.card.id, amountMinor: -1_200_000_00, currency: 'IDR' },
    ],
  });
  const tyres = await saveExpenseTemplate(h.database, h.ws, {
    name: 'Tyres', categoryAccountId: h.category, moneyAccountId: h.card.id, amountMinor: 1_200_000_00, dayOfMonth: 1, repeat: 'months', repeatMonth: 12, repeatEvery: 6,
  });
  expect(await h.startsMonth(tyres)).toBe('2026-12');
  await linkPurchaseToBill(h.database, h.ws, { templateId: tyres, billMonth: '2026-12', transactionId: early, today: TODAY });
  expect(await fixBillFirstMonthsOnce(h.database, h.ws, TODAY)).toEqual({ starts: 0, links: 0 });
  expect(await h.startsMonth(tyres)).toBe('2026-12');
  expect(await billOfPurchase(h.database, h.ws, early)).toMatchObject({ billMonth: '2026-12' });
});
