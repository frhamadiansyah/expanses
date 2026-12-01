import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  categoryIdsByKey,
  categoryTotalsIn,
  createAccount,
  essentialSplitIn,
  getSpendingGuide,
  postTransaction,
  resetSpendingGuide,
  saveCategoryNeed,
  saveEvent,
  saveSpendingGuide,
  schema,
  tagTransaction,
  SpendingGuideError,
} from '../src/index';
import type { Database, WorkspaceContext } from '../src/index';
import { setupDb } from './helpers';

async function categoryId(database: Database, ws: WorkspaceContext, name: string): Promise<string> {
  const [row] = await database.db
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.workspaceId, ws.workspaceId), eq(schema.accounts.name, name)));
  return row!.id;
}

// Invented month: Rp 18.600.000 in, a restaurant bill with a refund, groceries, and a transfer between own accounts.
async function month() {
  const { database, ws } = await setupDb();
  const bank = await createAccount(database, ws, { name: 'Bank A', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  const pot = await createAccount(database, ws, { name: 'Pot B', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  const salary = await categoryId(database, ws, 'Salary & wages');
  const restaurants = await categoryId(database, ws, 'Restaurants');
  const groceries = await categoryId(database, ws, 'Groceries');
  const pay = (on: string, description: string, category: string, amount: number) =>
    postTransaction(database, ws, {
      occurredOn: on,
      description,
      lines: [
        { accountId: category, amountMinor: amount, currency: 'IDR' },
        { accountId: bank.id, amountMinor: -amount, currency: 'IDR' },
      ],
    });
  await pay('2026-08-02', 'Pay', salary, -18_600_000);
  await pay('2026-08-04', 'Dinner', restaurants, 1_270_000);
  await pay('2026-08-06', 'Dinner refund', restaurants, -170_000);
  await pay('2026-08-08', 'Market', groceries, 2_340_000);
  await postTransaction(database, ws, {
    occurredOn: '2026-08-10',
    description: 'To the pot',
    lines: [
      { accountId: pot.id, amountMinor: 5_000_000, currency: 'IDR' },
      { accountId: bank.id, amountMinor: -5_000_000, currency: 'IDR' },
    ],
  });
  return { database, ws, bank, pay, restaurants, groceries };
}

/**
 * The same month with a Bali trip (invented): a flight bought in July, a hotel and a refunded tour in August, and a
 * wedding gift in August too. Cashflow leaves all of it out; Income page 2 takes August's part off the income first.
 */
async function monthWithTrips() {
  const held = await month();
  const { database, ws, pay } = held;
  const keys = await categoryIdsByKey(database, ws);
  const flights = keys['travel.flights']!;
  const hotels = keys['travel.hotels']!;
  const gifts = keys['gift_giving.wedding']!;
  const bali = await saveEvent(database, ws, { name: 'Bali trip', startsOn: '2026-08-20', endsOn: '2026-08-25' });
  const wedding = await saveEvent(database, ws, { name: 'Wedding', startsOn: '2026-08-29', endsOn: '2026-08-29' });
  const tag = async (eventId: string, made: Promise<string>) => tagTransaction(database, ws, await made, eventId);
  await tag(bali, pay('2026-07-15', 'Flight to Bali', flights, 3_100_000));
  await tag(bali, pay('2026-08-21', 'Hotel in Ubud', hotels, 2_450_000));
  await tag(bali, pay('2026-08-22', 'Tour', hotels, 600_000));
  await tag(bali, pay('2026-08-23', 'Tour refund', hotels, -600_000));
  return { ...held, bali, wedding, gifts, tag };
}

describe('essentialSplitIn with events kept apart', () => {
  const august = ['2026-08-01', '2026-08-31'] as const;

  it('takes the event spending paid in the month off the income first; Not spent yet no longer holds it', async () => {
    const { database, ws, bali } = await monthWithTrips();
    const plain = await essentialSplitIn(database, ws, ...august, { excludeEvents: true });
    const apart = await essentialSplitIn(database, ws, ...august, { excludeEvents: true, eventsApart: true });

    // Only August's hotel counts, its tour netted out by its refund; July's flight stays in July.
    expect(apart.events).toEqual([{ eventId: bali, name: 'Bali trip', amountMinor: 2_450_000 }]);
    expect(apart.split.incomeMinor).toBe(18_600_000);
    expect(apart.split.apartMinor).toBe(2_450_000);
    expect(apart.split.baseMinor).toBe(18_600_000 - 2_450_000);
    expect(apart.split.essentialMinor).toBe(plain.split.essentialMinor);
    expect(apart.split.lifestyleMinor).toBe(plain.split.lifestyleMinor);
    expect(apart.split.debtsSavingsMinor).toBe(plain.split.debtsSavingsMinor);
    expect(apart.split.notSpentMinor).toBe(plain.split.notSpentMinor - 2_450_000);
    const { essential, lifestyle, debtsSavings, notSpent } = apart.split.percents!;
    expect(essential + lifestyle + debtsSavings + notSpent).toBe(100);
    expect(essential).toBe(Math.round((plain.split.essentialMinor / apart.split.baseMinor) * 100));

    // Without the ask, the reading is today's: Budget and Financial health read it so.
    expect(plain.events).toEqual([]);
    expect(plain.split.apartMinor).toBe(0);
    // The 5.000.000 moved to the pot is put away; the rest is not spent yet.
    expect(plain.split.debtsSavingsMinor).toBe(5_000_000);
    expect(plain.split.notSpentMinor).toBe(18_600_000 - 1_270_000 + 170_000 - 2_340_000 - 5_000_000);
  });

  it('counts a flight in the month it was bought', async () => {
    const { database, ws, bali } = await monthWithTrips();
    const july = await essentialSplitIn(database, ws, '2026-07-01', '2026-07-31', { excludeEvents: true, eventsApart: true });
    expect(july.events).toEqual([{ eventId: bali, name: 'Bali trip', amountMinor: 3_100_000 }]);
    expect(july.split.apartMinor).toBe(3_100_000);
  });

  it('takes nothing off when the workspace counts events in its budget: the events are in the three parts already', async () => {
    const { database, ws } = await monthWithTrips();
    const counted = await essentialSplitIn(database, ws, ...august, { excludeEvents: false, eventsApart: true });
    const before = await essentialSplitIn(database, ws, ...august, { excludeEvents: false });
    expect(counted.events).toEqual([]);
    expect(counted.split).toEqual(before.split);
    // The hotel is in the three parts there, as Cashflow's ring shows it.
    expect(counted.split.spendingMinor).toBe(1_100_000 + 2_340_000 + 2_450_000);
  });

  it('lists each event that spent in the month, biggest first, all of them off the income', async () => {
    const { database, ws, pay, bali, wedding, gifts, tag } = await monthWithTrips();
    await tag(wedding, pay('2026-08-29', 'Wedding gift', gifts, 1_500_000));
    const { events, split } = await essentialSplitIn(database, ws, ...august, { excludeEvents: true, eventsApart: true });
    expect(events.map((event) => [event.eventId, event.amountMinor])).toEqual([
      [bali, 2_450_000],
      [wedding, 1_500_000],
    ]);
    expect(split.apartMinor).toBe(3_950_000);
    expect(split.baseMinor).toBe(18_600_000 - 3_950_000);
  });

  it('drops an event whose month came to nought', async () => {
    const { database, ws, pay, bali, groceries, tag } = await monthWithTrips();
    await tag(bali, pay('2026-09-02', 'Snacks', groceries, 80_000));
    await tag(bali, pay('2026-09-03', 'Snacks back', groceries, -80_000));
    const september = await essentialSplitIn(database, ws, '2026-09-01', '2026-09-30', { excludeEvents: true, eventsApart: true });
    expect(september.events).toEqual([]);
  });
});

describe('essentialSplitIn', () => {
  it('reads the same income and spending Cashflow’s rings read, split by each category’s mark', async () => {
    const { database, ws, restaurants } = await month();
    await saveCategoryNeed(database, ws, restaurants, 'lifestyle');

    const { split, currency } = await essentialSplitIn(database, ws, '2026-08-01', '2026-08-31', { excludeEvents: true });
    const spent = await categoryTotalsIn(database, ws, 'expense', '2026-08-01', '2026-08-31', { excludeEvents: true, billMonths: true });
    const earned = await categoryTotalsIn(database, ws, 'income', '2026-08-01', '2026-08-31', { excludeEvents: true, billMonths: true });

    expect(currency).toBe('IDR');
    expect(split.incomeMinor).toBe(earned.rows.reduce((sum, row) => sum + row.amountBaseMinor, 0));
    expect(split.spendingMinor).toBe(spent.rows.reduce((sum, row) => sum + row.amountBaseMinor, 0));
    // The refund nets against its own category; the move to the pot is no one's spending, it is put away.
    expect(split.lifestyleMinor).toBe(1_100_000);
    expect(split.essentialMinor).toBe(2_340_000);
    expect(split.putAwayMinor).toBe(5_000_000);
    expect(split.debtsSavingsMinor).toBe(5_000_000);
    expect(split.notSpentMinor).toBe(18_600_000 - 1_100_000 - 2_340_000 - 5_000_000);
    expect(split.percents).toEqual({ essential: 12, lifestyle: 6, debtsSavings: 27, notSpent: 55 });
  });

  it('moves a category marked Debts & savings out of Essential and into Debts & savings', async () => {
    const { database, ws, groceries } = await month();
    const before = (await essentialSplitIn(database, ws, '2026-08-01', '2026-08-31', { excludeEvents: true })).split;
    await saveCategoryNeed(database, ws, groceries, 'debts_savings');
    const { split } = await essentialSplitIn(database, ws, '2026-08-01', '2026-08-31', { excludeEvents: true });
    expect(split.essentialMinor).toBe(before.essentialMinor - 2_340_000);
    expect(split.lifestyleMinor).toBe(before.lifestyleMinor);
    expect(split.debtsSavingsMinor).toBe(before.debtsSavingsMinor + 2_340_000);
    expect(split.debtsSavingsSpentMinor).toBe(2_340_000);
    expect(split.spendingMinor).toBe(before.spendingMinor);
  });
});

describe('the spending guide', () => {
  it('reads 50 / 30 / 20 until one is saved, keeps it, and resets', async () => {
    const { database, ws } = await setupDb();
    expect(await getSpendingGuide(database, ws)).toEqual({ essential: 50, lifestyle: 30, debtsSavings: 20 });
    await saveSpendingGuide(database, ws, { essential: 60, lifestyle: 25, debtsSavings: 15 });
    expect(await getSpendingGuide(database, ws)).toEqual({ essential: 60, lifestyle: 25, debtsSavings: 15 });
    await resetSpendingGuide(database, ws);
    expect(await getSpendingGuide(database, ws)).toEqual({ essential: 50, lifestyle: 30, debtsSavings: 20 });
  });

  it('refuses three figures that do not add up to 100', async () => {
    const { database, ws } = await setupDb();
    await expect(saveSpendingGuide(database, ws, { essential: 60, lifestyle: 30, debtsSavings: 20 })).rejects.toBeInstanceOf(SpendingGuideError);
    expect(await getSpendingGuide(database, ws)).toEqual({ essential: 50, lifestyle: 30, debtsSavings: 20 });
  });

  it('keeps each open workspace to its own guide', async () => {
    const { database, ws } = await setupDb();
    const business = { ...ws, bookId: 'book-business' };
    await saveSpendingGuide(database, business, { essential: 40, lifestyle: 20, debtsSavings: 40 });
    expect(await getSpendingGuide(database, business)).toEqual({ essential: 40, lifestyle: 20, debtsSavings: 40 });
    expect(await getSpendingGuide(database, ws)).toEqual({ essential: 50, lifestyle: 30, debtsSavings: 20 });
  });
});
