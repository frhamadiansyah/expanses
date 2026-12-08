import { afterEach, describe, expect, it } from 'vitest';
import { accountNumberLast4s, addCard, archiveAccount, archiveCard, cardsSchema, createAccount, createCardAccount, deleteUnusedAccount, listAccounts, saveCardTerms, saveExpenseTemplate, getAssetProfile, listCards, listIssuers, listWalletLast4, openCashAccount, saveAssetProfile, saveCardIdentity, updateCard, setAccountNumberLast4, setWalletLast4 } from '../src/index';
import { setupDb, type TestDb } from './helpers';

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function workspace() {
  current = await setupDb();
  const { database, ws } = current;
  const card = async (name: string, issuer: string) => {
    const account = await createAccount(database, ws, { name, kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
    await saveCardIdentity(database, ws, { accountId: account.id, issuer });
    return account;
  };
  return { database, ws, card };
}

describe('deleting a card opened by mistake (owner, 8 Dec 2026: removed, digits and all; with transactions only archive)', () => {
  it('removes the card itself, its digits, bank and terms: a new card at that bank takes the same name and digits', async () => {
    const { database, ws } = await workspace();
    const old = await createCardAccount(database, ws, { name: 'BCA Everyday', subtype: 'credit_card', currency: 'IDR', issuer: 'BCA', last4: '3001' });
    await saveCardTerms(database, ws, { accountId: old.id, statementDay: 20, dueDay: 5, creditLimitMinor: 1_000_000_000, annualFeeMinor: null });

    await deleteUnusedAccount(database, ws, old.id);

    const all = await listAccounts(database, ws, { includeArchived: true });
    expect(all.find((row) => row.id === old.id)).toBeUndefined();
    expect(await listCards(database, ws, undefined, { withArchived: true })).toEqual([]);
    const again = await createCardAccount(database, ws, { name: 'BCA Everyday', subtype: 'credit_card', currency: 'IDR', issuer: 'BCA', last4: '3001' });
    expect((await listCards(database, ws, again.id))[0]!.last4).toBe('3001');
  });

  it('refuses while a bill still pays from it, and keeps everything', async () => {
    const { database, ws } = await workspace();
    const card = await createCardAccount(database, ws, { name: 'BCA Everyday', subtype: 'credit_card', currency: 'IDR', issuer: 'BCA', last4: '3001' });
    const internet = (await listAccounts(database, ws)).find((row) => row.systemKey === 'utilities.internet_provider')!.id;
    await saveExpenseTemplate(database, ws, { name: 'Biznet Home', categoryAccountId: internet, moneyAccountId: card.id, amountMinor: 395_000, dayOfMonth: 10, startsMonth: '2026-10' });

    await expect(deleteUnusedAccount(database, ws, card.id)).rejects.toThrow('BCA Everyday is still used by a bill. Change it there first.');
    expect((await listCards(database, ws, card.id))[0]!.last4).toBe('3001');
  });
});

describe('the plastic on an account', () => {
  it('takes a supplementary card beside the primary, each with its own digits', async () => {
    const { database, ws, card } = await workspace();
    const bonvoy = await card('Mandiri Marriott Bonvoy', 'Mandiri');

    await addCard(database, ws, { accountId: bonvoy.id, last4: '1467', holderName: 'Fandrian', isPrimary: true });
    await addCard(database, ws, { accountId: bonvoy.id, last4: '8802', holderName: 'Spouse' });

    // One statement, one limit, two pieces of plastic — which is the whole point of recording them.
    expect((await listCards(database, ws, bonvoy.id)).map((row) => [row.last4, row.holderName])).toEqual([
      ['8802', 'Spouse'],
      ['1467', 'Fandrian'],
    ]);
  });

  it('lets the same four digits repeat at another bank, but not at the same one', async () => {
    const { database, ws, card } = await workspace();
    const mandiri = await card('Mandiri Marriott Bonvoy', 'Mandiri');
    const bca = await card('BCA KrisFlyer', 'BCA');
    const mandiriToo = await card('Mandiri Prioritas', 'Mandiri');

    await addCard(database, ws, { accountId: mandiri.id, last4: '1467', isPrimary: true });
    // A different bank happening to end 1467 is a different card.
    await expect(addCard(database, ws, { accountId: bca.id, last4: '1467', isPrimary: true })).resolves.toEqual(expect.any(String));
    // The same bank twice is the same card typed twice, whichever account it is filed under.
    await expect(addCard(database, ws, { accountId: mandiriToo.id, last4: '1467', isPrimary: true })).rejects.toThrow(/already recorded for Mandiri/);
  });

  it('insists on four digits, and allows none at all', async () => {
    const { database, ws, card } = await workspace();
    const bca = await card('BCA KrisFlyer', 'BCA');

    await expect(addCard(database, ws, { accountId: bca.id, last4: '146' })).rejects.toThrow(/four numbers/);
    await expect(addCard(database, ws, { accountId: bca.id, last4: 'ABCD' })).rejects.toThrow(/four numbers/);
    // Not everyone wants the digits recorded, and the card is still a card.
    await expect(addCard(database, ws, { accountId: bca.id, last4: null })).resolves.toEqual(expect.any(String));
  });

  it('hangs a debit card off a bank account, and refuses accounts that carry no card', async () => {
    const { database, ws } = await workspace();
    const bca = await createAccount(database, ws, { name: 'BCA Tahapan', kind: 'asset', subtype: 'bank', currency: 'IDR' });
    const gold = await createAccount(database, ws, { name: 'Antam', kind: 'asset', subtype: 'investment', currency: 'IDR' });

    await expect(addCard(database, ws, { accountId: bca.id, last4: '3311', isPrimary: true })).resolves.toEqual(expect.any(String));
    await expect(addCard(database, ws, { accountId: gold.id, last4: '3312' })).rejects.toThrow(/carries no card|Only a credit card/);
  });

  it('frees the digits again once a card is archived', async () => {
    const { database, ws, card } = await workspace();
    const mandiri = await card('Mandiri Marriott Bonvoy', 'Mandiri');
    const id = await addCard(database, ws, { accountId: mandiri.id, last4: '1467', isPrimary: true });

    await archiveCard(database, ws, id);

    expect(await listCards(database, ws, mandiri.id)).toEqual([]);
    // A replacement card after a lost one carries the same digits often enough.
    await expect(addCard(database, ws, { accountId: mandiri.id, last4: '1467', isPrimary: true })).resolves.toEqual(expect.any(String));
  });

  it('lists archived cards too when asked, marked as archived, so a row that named one still reads its digits', async () => {
    const { database, ws, card } = await workspace();
    const octo = await card('Lintas Rewards', 'Nusa');
    const primary = await addCard(database, ws, { accountId: octo.id, last4: '1467', holderName: 'Fandrian', isPrimary: true });
    const supplementary = await addCard(database, ws, { accountId: octo.id, last4: '8802', holderName: 'Spouse' });

    await archiveCard(database, ws, supplementary);

    expect((await listCards(database, ws)).map((row) => row.id)).toEqual([primary]);
    const all = await listCards(database, ws, undefined, { withArchived: true });
    expect(all.map((row) => [row.last4, row.archived])).toEqual([
      ['8802', true],
      ['1467', false],
    ]);
  });

  it('keeps a wallet’s phone digits out of the cards, so no card list, chooser or duplicate check ever sees them', async () => {
    const { database, ws } = await workspace();
    const wallet = await createAccount(database, ws, { name: 'Pay wallet', kind: 'asset', subtype: 'ewallet', currency: 'IDR' });
    // No bank named, as the wallet names none: the two would read as the same issuer to the duplicate check.
    const plain = await createAccount(database, ws, { name: 'Plain Card', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });

    await setWalletLast4(database, ws, wallet.id, '5521');

    expect(await listCards(database, ws)).toEqual([]);
    expect(await listCards(database, ws, wallet.id)).toEqual([]);
    // A card ending like the phone number is a card of its own, never refused as typed twice.
    await expect(addCard(database, ws, { accountId: plain.id, last4: '5521', isPrimary: true })).resolves.toEqual(expect.any(String));
  });

  it('leaves exactly the two new cards after the primary is removed and a primary and a supplementary are added again', async () => {
    const { database, ws } = await workspace();
    // Opened with its card, as the Add a card account form does: the plastic recorded is the primary.
    const bonvoy = await createCardAccount(database, ws, { name: 'Mandiri Marriott Bonvoy', subtype: 'credit_card', currency: 'IDR', issuer: 'Mandiri', last4: '4410' });
    const [first] = await listCards(database, ws, bonvoy.id);
    await archiveCard(database, ws, first!.id);

    // The card page marks the first card added to an account with none as its primary, and the next as supplementary.
    await addCard(database, ws, { accountId: bonvoy.id, last4: '4410', holderName: 'Fandrian', isPrimary: (await listCards(database, ws, bonvoy.id)).length === 0 });
    await addCard(database, ws, { accountId: bonvoy.id, last4: '7723', holderName: 'Spouse', isPrimary: (await listCards(database, ws, bonvoy.id)).length === 0 });

    // The removed card is gone from every list, the account's and the workspace's: no third row is left behind.
    for (const rows of [await listCards(database, ws, bonvoy.id), await listCards(database, ws)]) {
      expect(rows.map((row) => [row.last4, row.isPrimary]).sort()).toEqual([
        ['4410', true],
        ['7723', false],
      ]);
    }
  });

  it('lists a removed card, marked as removed, only when asked for removed cards too', async () => {
    const { database, ws, card } = await workspace();
    const octo = await card('Octo Card', 'CIMB Niaga');
    const old = await addCard(database, ws, { accountId: octo.id, last4: '1467', isPrimary: true });
    const fresh = await addCard(database, ws, { accountId: octo.id, last4: '7781' });
    await archiveCard(database, ws, old);

    // Every list a purchase is paid from leaves it out, and says nothing of removal: every card it lists is in use.
    expect(await listCards(database, ws, octo.id)).toEqual([{ id: fresh, accountId: octo.id, last4: '7781', holderName: null, isPrimary: false }]);
    // An older purchase that names it still has its digits to show.
    const all = await listCards(database, ws, octo.id, { withArchived: true });
    expect(all.map((row) => [row.last4, row.archived]).sort()).toEqual([
      ['1467', true],
      ['7781', false],
    ]);
  });

  it('offers the issuers the workspace already uses', async () => {
    const { database, ws, card } = await workspace();
    await card('Mandiri Marriott Bonvoy', 'Mandiri');
    await card('BCA KrisFlyer', 'BCA');

    expect(await listIssuers(database, ws)).toEqual(['BCA', 'Mandiri']);
  });
});

describe('the last four digits of a wallet’s phone number', () => {
  async function withWallets() {
    const { database, ws } = await workspace();
    const wallet = await createAccount(database, ws, { name: 'Pay wallet', kind: 'asset', subtype: 'ewallet', currency: 'IDR' });
    const other = await createAccount(database, ws, { name: 'Kantong', kind: 'asset', subtype: 'ewallet', currency: 'IDR' });
    return { database, ws, wallet, other };
  }

  it('records them once, reads them back by account, and replaces them when they change', async () => {
    const { database, ws, wallet } = await withWallets();

    await setWalletLast4(database, ws, wallet.id, '5521');
    expect(await listWalletLast4(database, ws)).toEqual({ [wallet.id]: '5521' });

    await setWalletLast4(database, ws, wallet.id, '7310');
    expect(await listWalletLast4(database, ws)).toEqual({ [wallet.id]: '7310' });
  });

  it('keeps one row for them, changed in place, however often they change or are cleared', async () => {
    const { database, ws, wallet } = await withWallets();

    for (const digits of ['5521', '7310', null, '0042']) await setWalletLast4(database, ws, wallet.id, digits);

    const rows = await database.db.select({ last4: cardsSchema.cards.last4, archivedAt: cardsSchema.cards.archivedAt }).from(cardsSchema.cards);
    expect(rows).toEqual([{ last4: '0042', archivedAt: null }]);
  });

  it('is never a card: a wallet is refused a card of its own', async () => {
    const { database, ws, wallet } = await withWallets();

    await expect(addCard(database, ws, { accountId: wallet.id, last4: '5521', isPrimary: true })).rejects.toThrow(/Only a credit card or a bank account carries cards/);
  });

  it('removes them when they are cleared', async () => {
    const { database, ws, wallet } = await withWallets();
    await setWalletLast4(database, ws, wallet.id, '5521');

    await setWalletLast4(database, ws, wallet.id, null);
    await setWalletLast4(database, ws, wallet.id, '  ');

    expect(await listWalletLast4(database, ws)).toEqual({});
  });

  it('lets two wallets on the same phone carry the same digits', async () => {
    const { database, ws, wallet, other } = await withWallets();

    await setWalletLast4(database, ws, wallet.id, '5521');
    await setWalletLast4(database, ws, other.id, '5521');

    expect(await listWalletLast4(database, ws)).toEqual({ [wallet.id]: '5521', [other.id]: '5521' });
  });

  it('insists on exactly four digits, and only on a wallet', async () => {
    const { database, ws, wallet } = await withWallets();
    const bank = await createAccount(database, ws, { name: 'Everyday bank', kind: 'asset', subtype: 'bank', currency: 'IDR' });

    await expect(setWalletLast4(database, ws, wallet.id, '552')).rejects.toThrow(/four numbers/);
    await expect(setWalletLast4(database, ws, wallet.id, '55210')).rejects.toThrow(/four numbers/);
    await expect(setWalletLast4(database, ws, bank.id, '5521')).rejects.toThrow(/digital wallet/);
    expect(await listWalletLast4(database, ws)).toEqual({});
  });
});

describe('a bank account’s number, by its last four digits (0080)', () => {
  it('is kept on a bank or savings account, cleared with blanks, and refused on anything else', async () => {
    const { database, ws } = await setupDb();
    const bank = await createAccount(database, ws, { name: 'Everyday bank', kind: 'asset', subtype: 'bank', currency: 'IDR' });
    const wallet = await createAccount(database, ws, { name: 'Phone wallet', kind: 'asset', subtype: 'ewallet', currency: 'IDR' });
    await setAccountNumberLast4(database, ws, bank.id, '4321');
    expect(await accountNumberLast4s(database, ws)).toEqual({ [bank.id]: '4321' });
    await expect(setAccountNumberLast4(database, ws, bank.id, '43')).rejects.toThrow(/four numbers/);
    await expect(setAccountNumberLast4(database, ws, wallet.id, '4321')).rejects.toThrow(/bank or savings/);
    await setAccountNumberLast4(database, ws, bank.id, '  ');
    expect(await accountNumberLast4s(database, ws)).toEqual({});
  });
});

describe('a fund account’s number, read off its tax report row', () => {
  /** A broker's cash account whose number was typed where its Settings asks for it: the tax report's Account number. */
  async function fundNumbered(number: string) {
    current = await setupDb();
    const { database, ws } = current;
    const fund = await openCashAccount(database, ws, { item: 'fund', name: 'Sekuritas Contoh', currency: 'IDR', bank: 'Bank Contoh' });
    const profile = (await getAssetProfile(database, ws, fund.id))!;
    await saveAssetProfile(database, ws, { ...profile, coretaxFields: { ...profile.coretaxFields, acct: number } });
    return { database, ws, fund };
  }

  it('shows the last four digits of the number, as a bank account’s own are shown', async () => {
    const { database, ws, fund } = await fundNumbered('0072-1938-5046');
    expect(await accountNumberLast4s(database, ws)).toEqual({ [fund.id]: '5046' });
  });

  it('shows nothing for a number shorter than four digits, or none, or an account put away', async () => {
    const short = await fundNumbered('083');
    expect(await accountNumberLast4s(short.database, short.ws)).toEqual({});
    current?.executor.close();

    const kept = await fundNumbered('7781 2290');
    await archiveAccount(kept.database, kept.ws, kept.fund.id);
    expect(await accountNumberLast4s(kept.database, kept.ws)).toEqual({});
  });

  it('never reads a bank account’s tax report number over the digits kept on the account itself', async () => {
    current = await setupDb();
    const { database, ws } = current;
    const bank = await openCashAccount(database, ws, { item: 'bank', name: 'Bank Contoh', currency: 'IDR' });
    await setAccountNumberLast4(database, ws, bank.id, '3310');
    const profile = (await getAssetProfile(database, ws, bank.id))!;
    // A whole number that ends otherwise: the account's own digits stand.
    await saveAssetProfile(database, ws, { ...profile, coretaxFields: { acct: '5512 8870' } });
    expect(await accountNumberLast4s(database, ws)).toEqual({ [bank.id]: '3310' });
  });
});

describe('putting a plastic right', () => {
  it('changes the digits and whose card, leaving primary alone', async () => {
    const { database, ws, card } = await workspace();
    const bonvoy = await card('Mandiri Marriott Bonvoy', 'Mandiri');
    const id = await addCard(database, ws, { accountId: bonvoy.id, last4: '1467', holderName: 'Fandrian', isPrimary: true });
    await updateCard(database, ws, { cardId: id, last4: '1468', holderName: '  Spouse ' });
    const row = (await listCards(database, ws, bonvoy.id))[0]!;
    expect([row.last4, row.holderName, row.isPrimary]).toEqual(['1468', 'Spouse', true]);
    await updateCard(database, ws, { cardId: id, last4: '1468', holderName: '' });
    expect((await listCards(database, ws, bonvoy.id))[0]!.holderName).toBeNull();
  });

  it('frees a deleted or archived card’s digits at its bank: a new card there may take them', async () => {
    const { database, ws, card } = await workspace();
    const old = await card('BCA Everyday', 'BCA');
    await addCard(database, ws, { accountId: old.id, last4: '3001', isPrimary: true });
    const replacement = await card('BCA Everyday new', 'BCA');
    const plastic = await addCard(database, ws, { accountId: replacement.id, last4: '3002', isPrimary: true });
    // Archiving a card account keeps its plastic row, for the old rows' digits.
    await archiveAccount(database, ws, old.id);

    await updateCard(database, ws, { cardId: plastic, last4: '3001' });
    expect((await listCards(database, ws, replacement.id))[0]!.last4).toBe('3001');
    // Adding or opening one with the digits of a card gone from the bank is no duplicate either.
    const third = await card('BCA Third', 'BCA');
    await archiveAccount(database, ws, replacement.id);
    await expect(addCard(database, ws, { accountId: third.id, last4: '3001' })).resolves.toBeTruthy();
  });

  it('refuses non-digits and a duplicate at the same bank, but not its own digits', async () => {
    const { database, ws, card } = await workspace();
    const a = await card('Mandiri A', 'Mandiri');
    const b = await card('Mandiri B', 'Mandiri');
    const bca = await card('BCA', 'BCA');
    const first = await addCard(database, ws, { accountId: a.id, last4: '1111', isPrimary: true });
    const second = await addCard(database, ws, { accountId: b.id, last4: '2222', isPrimary: true });
    await addCard(database, ws, { accountId: bca.id, last4: '3333', isPrimary: true });
    await expect(updateCard(database, ws, { cardId: second, last4: '12a4' })).rejects.toMatchObject({ code: 'LAST4' });
    await expect(updateCard(database, ws, { cardId: second, last4: '1111' })).rejects.toMatchObject({ code: 'DUPLICATE' });
    await updateCard(database, ws, { cardId: first, last4: '1111', holderName: 'Me' });
    await updateCard(database, ws, { cardId: second, last4: '3333' });
  });
});
