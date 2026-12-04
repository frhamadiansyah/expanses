import { expenseLines, incomeLines } from '@expanses/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addCard,
  confirmDraft,
  createAccount,
  createCardAccount,
  createDraft,
  editDraft,
  guessCategoryFromHistory,
  lastPaidWith,
  listAccounts,
  listDrafts,
  listTransactions,
  noteMatches,
  noteSuggestions,
  postTransaction,
  uncategorisedCategory,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function workspace() {
  current = await setupDb();
  const { database, ws } = current;
  const all = await listAccounts(database, ws);
  const key = (k: string) => all.find((a) => a.systemKey === k)!.id;
  return { database, ws, key };
}

describe('a draft typed into the table', () => {
  it('keeps the card it names all the way into the ledger', async () => {
    const { database, ws, key } = await workspace();
    const bonvoy = await createCardAccount(database, ws, { name: 'Mandiri Marriott Bonvoy', issuer: 'Mandiri', subtype: 'credit_card', currency: 'IDR', last4: '1467' });
    const spouse = await addCard(database, ws, { accountId: bonvoy.id, last4: '8802', holderName: 'Spouse' });

    const id = await createDraft(database, ws, { source: 'manual', occurredOn: '2026-09-15', description: 'Ranch Market', amountMinor: 450_000, currency: 'IDR', accountId: bonvoy.id });
    // Filled in cell by cell, the way the table does it.
    await editDraft(database, ws, id, { cardId: spouse, categoryAccountId: key('household.groceries') });
    expect((await listDrafts(database, ws))[0]).toMatchObject({ id, cardId: spouse });

    const { transactionId } = await confirmDraft(database, ws, id);
    // Dated before the card was added, it is paid off beside its settlement: the purchase is the one with this id.
    const posted = (await listTransactions(database, ws, { accountId: bonvoy.id })).find((tx) => tx.id === transactionId);
    expect(posted).toMatchObject({ id: transactionId, cardId: spouse });
  });

  it('takes a row even when one like it is already there', async () => {
    const { database, ws } = await workspace();
    const draft = { source: 'manual' as const, occurredOn: '2026-09-15', description: 'Kopi', amountMinor: 32_000, currency: 'IDR' };
    await createDraft(database, ws, draft);
    await createDraft(database, ws, draft);
    // Two coffees in a day is ordinary; only an import is deduplicated.
    expect(await listDrafts(database, ws)).toHaveLength(2);
  });
});

describe('guessing a category from history', () => {
  async function spend(t: Awaited<ReturnType<typeof workspace>>, bank: string, occurredOn: string, description: string, categoryKey: string) {
    await postTransaction(t.database, t.ws, {
      occurredOn,
      description,
      lines: expenseLines({ categoryAccountId: t.key(categoryKey), paymentAccountId: bank, amountMinor: 100_000, currency: 'IDR' }),
    });
  }

  it('uses the category last chosen for that merchant, however the name was written', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await spend(t, bank, '2026-08-01', 'SUPERINDO KEBAYORAN 0801', 'household.groceries');
    await spend(t, bank, '2026-09-01', 'Superindo Kebayoran', 'household.supplies');

    // The later choice wins: re-filing a merchant changes the next guess.
    expect(await guessCategoryFromHistory(t.database, t.ws, 'superindo kebayoran')).toBe(t.key('household.supplies'));
  });

  it('matches a shop named shorter or longer than before, but an exact name comes first', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await spend(t, bank, '2026-08-01', 'SUPERINDO KEBAYORAN 0801', 'household.groceries');
    await spend(t, bank, '2026-08-02', 'Grab Food', 'food_beverage.takeaways');

    expect(await guessCategoryFromHistory(t.database, t.ws, 'Superindo')).toBe(t.key('household.groceries'));
    // A whole word has to match: Grabcar is not Grab.
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Grabcar')).toBeNull();

    await spend(t, bank, '2026-08-03', 'Superindo', 'household.supplies');
    await spend(t, bank, '2026-09-01', 'Superindo Pondok', 'food_beverage.takeaways');
    expect(await guessCategoryFromHistory(t.database, t.ws, 'superindo')).toBe(t.key('household.supplies'));
  });

  it('knows nothing about a merchant never seen', async () => {
    const t = await workspace();
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Toko Bangunan Jaya')).toBeNull();
    expect(await guessCategoryFromHistory(t.database, t.ws, '')).toBeNull();
  });

  it('skips a purchase split across categories, which says nothing about either', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await spend(t, bank, '2026-08-01', 'Lotte Mart', 'household.groceries');
    await postTransaction(t.database, t.ws, {
      occurredOn: '2026-09-01',
      description: 'Lotte Mart',
      lines: [
        { accountId: t.key('household.groceries'), amountMinor: 60_000, currency: 'IDR' },
        { accountId: t.key('shopping.electronics'), amountMinor: 40_000, currency: 'IDR' },
        { accountId: bank, amountMinor: -100_000, currency: 'IDR' },
      ],
    });

    expect(await guessCategoryFromHistory(t.database, t.ws, 'Lotte Mart')).toBe(t.key('household.groceries'));
  });
});

describe('guessing a category from history, by kind', () => {
  it('guesses income from income and spending from spending, never across', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await postTransaction(t.database, t.ws, {
      occurredOn: '2026-09-25',
      description: 'Acme payroll',
      lines: incomeLines({ incomeAccountId: t.key('income.salary'), depositAccountId: bank, amountMinor: 9_000_000, currency: 'IDR' }),
    });
    await postTransaction(t.database, t.ws, {
      occurredOn: '2026-09-26',
      description: 'Kopi Kenangan',
      lines: expenseLines({ categoryAccountId: t.key('food_beverage.cafe_dessert'), paymentAccountId: bank, amountMinor: 30_000, currency: 'IDR' }),
    });

    expect(await guessCategoryFromHistory(t.database, t.ws, 'Acme payroll', 'income')).toBe(t.key('income.salary'));
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Acme payroll', 'expense')).toBeNull();
    // Spending is still the default, as the desktop table has always asked for it.
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Kopi Kenangan')).toBe(t.key('food_beverage.cafe_dessert'));
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Kopi Kenangan', 'income')).toBeNull();
  });

  it('never guesses Uncategorised: a note saved for later says nothing about its category', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await postTransaction(t.database, t.ws, {
      occurredOn: '2026-09-20',
      description: 'Kopi Kenangan',
      lines: expenseLines({ categoryAccountId: t.key('food_beverage.cafe_dessert'), paymentAccountId: bank, amountMinor: 30_000, currency: 'IDR' }),
    });
    const later = await uncategorisedCategory(t.database, t.ws, 'expense');
    await postTransaction(t.database, t.ws, {
      occurredOn: '2026-09-27',
      description: 'Kopi Kenangan',
      lines: expenseLines({ categoryAccountId: later, paymentAccountId: bank, amountMinor: 30_000, currency: 'IDR' }),
    });
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Kopi Kenangan')).toBe(t.key('food_beverage.cafe_dessert'));
  });
});

describe('guessing by the first word, only when it agrees', () => {
  async function spend(t: Awaited<ReturnType<typeof workspace>>, bank: string, occurredOn: string, description: string, categoryKey: string) {
    await postTransaction(t.database, t.ws, {
      occurredOn,
      description,
      lines: expenseLines({ categoryAccountId: t.key(categoryKey), paymentAccountId: bank, amountMinor: 50_000, currency: 'IDR' }),
    });
  }

  it('files a new shop of a known first word where every one before it went: Grabfood', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await spend(t, bank, '2026-09-01', 'Grabfood Miroso', 'food_beverage.takeaways');
    // Pasted in full, and typed partly.
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Grabfood Ayam Kremes')).toBe(t.key('food_beverage.takeaways'));
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Grabfood Ay')).toBe(t.key('food_beverage.takeaways'));
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Grabfood')).toBe(t.key('food_beverage.takeaways'));
  });

  it('guesses nothing when the first word’s notes were filed in different places: Gojek', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await spend(t, bank, '2026-09-01', 'Gojek Ride', 'transportation.ride_hailing');
    await spend(t, bank, '2026-09-02', 'Gojek Food', 'food_beverage.takeaways');
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Gojek Martabak')).toBeNull();
    // The same two words still answer, whatever the first word's other notes say.
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Gojek Ride to work')).toBe(t.key('transportation.ride_hailing'));
  });

  it('puts the same two words ahead of the first word', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await spend(t, bank, '2026-09-01', 'Grabfood Miroso', 'household.groceries');
    await spend(t, bank, '2026-09-02', 'Grabfood Bakmi', 'food_beverage.takeaways');
    await spend(t, bank, '2026-09-03', 'Grabfood Bakmi', 'food_beverage.takeaways');
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Grabfood Miroso')).toBe(t.key('household.groceries'));
    expect(await guessCategoryFromHistory(t.database, t.ws, 'Grabfood Sate')).toBeNull();
  });
});

describe('the card a note was paid with decides first', () => {
  /*
   * A bank's message names a ride and a meal alike ("ACMERIDE* <code>"): the card that paid is what tells them apart.
   * Rides on card A long ago, meals on card B lately.
   */
  async function rides() {
    const t = await workspace();
    const cardA = (await createAccount(t.database, t.ws, { name: 'Card A', kind: 'liability', subtype: 'credit_card', currency: 'IDR' })).id;
    const cardB = (await createAccount(t.database, t.ws, { name: 'Card B', kind: 'liability', subtype: 'credit_card', currency: 'IDR' })).id;
    const cardC = (await createAccount(t.database, t.ws, { name: 'Card C', kind: 'liability', subtype: 'credit_card', currency: 'IDR' })).id;
    const spend = (paid: string, occurredOn: string, description: string, categoryKey: string) =>
      postTransaction(t.database, t.ws, {
        occurredOn,
        description,
        lines: expenseLines({ categoryAccountId: t.key(categoryKey), paymentAccountId: paid, amountMinor: 37_000, currency: 'IDR' }),
      });
    await spend(cardA, '2026-08-03', 'ACMERIDE* A-7QWE', 'transportation.ride_hailing');
    await spend(cardB, '2026-09-04', 'ACMERIDE* B-2KQ9', 'food_beverage.takeaways');
    await spend(cardB, '2026-09-18', 'ACMERIDE* C-5ZXC', 'food_beverage.takeaways');
    return { ...t, cardA, cardB, cardC };
  }

  it('takes the newest of the same note on the same card, however old', async () => {
    const t = await rides();
    expect(await guessCategoryFromHistory(t.database, t.ws, 'ACMERIDE* D-9MNB', 'expense', t.cardA)).toBe(t.key('transportation.ride_hailing'));
    expect(await guessCategoryFromHistory(t.database, t.ws, 'ACMERIDE* D-9MNB', 'expense', t.cardB)).toBe(t.key('food_beverage.takeaways'));
  });

  it('falls back to the note alone on a card that never paid it, or with no card named', async () => {
    const t = await rides();
    expect(await guessCategoryFromHistory(t.database, t.ws, 'ACMERIDE* D-9MNB', 'expense', t.cardC)).toBe(t.key('food_beverage.takeaways'));
    expect(await guessCategoryFromHistory(t.database, t.ws, 'ACMERIDE* D-9MNB')).toBe(t.key('food_beverage.takeaways'));
    expect(await guessCategoryFromHistory(t.database, t.ws, 'ACMERIDE* D-9MNB', 'expense', null)).toBe(t.key('food_beverage.takeaways'));
  });

  it('counts only a purchase filed under one category on that card', async () => {
    const t = await rides();
    // Card C's own ACMERIDE was split, which says nothing about either part: the note alone decides.
    await postTransaction(t.database, t.ws, {
      occurredOn: '2026-09-20',
      description: 'ACMERIDE* E-3RTY',
      lines: [
        { accountId: t.key('transportation.ride_hailing'), amountMinor: 20_000, currency: 'IDR' },
        { accountId: t.key('food_beverage.takeaways'), amountMinor: 17_000, currency: 'IDR' },
        { accountId: t.cardC, amountMinor: -37_000, currency: 'IDR' },
      ],
    });
    expect(await guessCategoryFromHistory(t.database, t.ws, 'ACMERIDE* D-9MNB', 'expense', t.cardC)).toBe(t.key('food_beverage.takeaways'));
  });
});

describe('suggesting a note from history', () => {
  async function spend(t: Awaited<ReturnType<typeof workspace>>, bank: string, occurredOn: string, description: string, categoryKey: string) {
    await postTransaction(t.database, t.ws, {
      occurredOn,
      description,
      lines: expenseLines({ categoryAccountId: t.key(categoryKey), paymentAccountId: bank, amountMinor: 100_000, currency: 'IDR' }),
    });
  }

  it('matches the start of a note or of any word in it, ignoring case', () => {
    expect(noteMatches('Grabfood Gudeg Jogja', 'Grabfood G')).toBe(true);
    expect(noteMatches('Grabfood Gudeg Jogja', 'gudeg')).toBe(true);
    expect(noteMatches('Grabfood Gudeg Jogja', 'jogja')).toBe(true);
    expect(noteMatches('Grabfood Gudeg Jogja', 'deg')).toBe(false);
    expect(noteMatches('Grabfood Gudeg Jogja', 'g')).toBe(false);
    expect(noteMatches('Grabfood Gudeg Jogja', 'grabfood gudeg jogja')).toBe(false);
  });

  it('offers each past note once, newest first, with the category it was last filed under', async () => {
    const t = await workspace();
    const bank = (await createAccount(t.database, t.ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    await spend(t, bank, '2026-08-01', 'Grabfood Gudeg Jogja', 'household.groceries');
    await spend(t, bank, '2026-08-05', 'Grabfood Bakmi GM', 'food_beverage.takeaways');
    await spend(t, bank, '2026-09-01', 'grabfood gudeg jogja', 'food_beverage.takeaways');
    await spend(t, bank, '2026-09-02', 'Superindo', 'household.groceries');

    const found = await noteSuggestions(t.database, t.ws, 'Grabfood G', 'expense');
    expect(found).toEqual([{ description: 'grabfood gudeg jogja', categoryId: t.key('food_beverage.takeaways') }]);

    const all = await noteSuggestions(t.database, t.ws, 'grab', 'expense');
    expect(all.map((s) => s.description)).toEqual(['grabfood gudeg jogja', 'Grabfood Bakmi GM']);

    // Income notes are not offered to a purchase, and a single letter offers nothing.
    expect(await noteSuggestions(t.database, t.ws, 'grab', 'income')).toEqual([]);
    expect(await noteSuggestions(t.database, t.ws, 'g', 'expense')).toEqual([]);
  });
});

describe('the account a shop was last paid with', () => {
  it('gives the account and card the same shop was last paid with', async () => {
    const { database, ws, key } = await workspace();
    const bank = (await createAccount(database, ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
    const card = await createCardAccount(database, ws, { name: 'Test Visa', issuer: 'Testbank', subtype: 'credit_card', currency: 'IDR', last4: '7720' });
    const cardId = await addCard(database, ws, { accountId: card.id, last4: '7721', holderName: 'Spouse' });
    await postTransaction(database, ws, {
      occurredOn: '2026-09-01',
      description: 'Kopi Pagi',
      lines: expenseLines({ categoryAccountId: key('food_beverage.cafe_dessert'), paymentAccountId: bank, amountMinor: 30_000, currency: 'IDR' }),
    });
    await postTransaction(database, ws, {
      occurredOn: '2026-09-05',
      description: 'KOPI PAGI 0912',
      cardId,
      lines: expenseLines({ categoryAccountId: key('food_beverage.cafe_dessert'), paymentAccountId: card.id, amountMinor: 31_000, currency: 'IDR' }),
    });
    expect(await lastPaidWith(database, ws, 'kopi pagi')).toEqual({ accountId: card.id, cardId });
  });

  it('knows nothing about a shop never seen', async () => {
    const { database, ws } = await workspace();
    expect(await lastPaidWith(database, ws, 'Toko Sepatu')).toBeNull();
  });
});
