import { evaluateAmount, expenseLines, incomeLines, isoDate, parseMajor, refundLines, splitExpenseLines } from '@expanses/core';
import type { AccountRow, TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { doorOfForm } from '../goals/set-aside-question';
import {
  pastMarkOn,
  pastMoveRow,
  amountAfterDone,
  amountAfterEnter,
  amountFace,
  amountFields,
  autoCategoryOutOfSet,
  billMinor,
  canDuplicate,
  canRefile,
  categoryFromNote,
  categoryLater,
  chargedIsEstimate,
  currencyShown,
  chargedInNeeded,
  currencyChoosable,
  DECIMALS_REFUSAL,
  detailsToggleLabel,
  duplicateDraft,
  emptyForm,
  estimatedCharge,
  extraRowRefusal,
  excludedPartsOf,
  excludedWhole,
  extraRows,
  type FormDraft,
  formFromTransaction,
  formToPost,
  initialCategorySource,
  isRefund,
  KEYPAD_LAYOUT,
  NOT_COUNTED,
  NOT_COUNTED_ALONE,
  keypadAction,
  keypadBottom,
  keypadKeys,
  keypadPress,
  postingCurrency,
  prefilledCharge,
  rateDateFor,
  receivedField,
  refiledPost,
  recentCurrencies,
  SPLIT_WITH_REFUSAL,
  splitBasis,
  splitCentsRefusal,
  type SplitRow,
  splitTotalMinor,
  suggestedRate,
  typedCurrency,
  withCategoryLater,
  withExcludedWhole,
  withoutStrayRefund,
  withoutRefundMinusFrom,
  withPartExcluded,
  withShares,
  withSplitCategory,
} from './tx-form';

const accounts = [
  { id: 'acct-bank', name: 'BCA Tahapan', kind: 'asset', subtype: 'bank', currency: 'IDR' },
  { id: 'acct-card', name: 'BCA KrisFlyer', kind: 'liability', subtype: 'credit_card', currency: 'IDR' },
  { id: 'acct-cny', name: 'Alipay', kind: 'asset', subtype: 'cash', currency: 'CNY' },
  // Exponent 2, so a figure read in the wrong currency is off by 100 rather than quietly identical. Every
  // split assertion used to be IDR, which has exponent 0 and cannot tell a currency mistake from a correct read.
  { id: 'acct-usd', name: 'Wise USD', kind: 'asset', subtype: 'bank', currency: 'USD' },
  // Something to buy and sell, so the trade tab's own draft has a holding with a currency of its own.
  { id: 'acct-gold', name: 'Antam gold', kind: 'asset', subtype: 'investment', currency: 'IDR' },
  // A foreign holding, paid from an IDR account: the one shape I6 needs, where `formToPost`'s door and the
  // paying account's currency (not the holding's) must agree on what "Charged in" is read in.
  { id: 'acct-aapl', name: 'AAPL', kind: 'asset', subtype: 'investment', currency: 'USD' },
  { id: 'cat-restaurants', name: 'Restaurants', kind: 'expense', subtype: 'category', currency: null },
] as AccountRow[];

/** An ordinary expense off the bank account: the case every other draft below is a variation on. */
const draft: FormDraft = {
  ...emptyForm('ws-1'),
  moneyId: 'acct-bank',
  categoryId: 'cat-restaurants',
  amount: '120000',
  currency: 'IDR',
  description: 'Warung Steak',
  occurredOn: '2026-09-17',
};
/** The same expense typed in CNY off an IDR account, so C2's "Charged in IDR" row applies. */
const foreign: FormDraft = { ...draft, currency: 'CNY', amount: '120', chargedAmount: '272400' };
/** The accounts with a Hotel category and a Groceries one, for a purchase split in two or three. */
const withHotel = [
  ...accounts,
  { id: 'cat-hotel', name: 'Hotel', kind: 'expense', subtype: 'category', currency: null },
  { id: 'cat-groceries', name: 'Groceries', kind: 'expense', subtype: 'category', currency: null },
] as AccountRow[];
/** A transfer with no From chosen yet, for the error message. */
const transfer: FormDraft = { ...emptyForm('ws-1'), mode: 'transfer', toId: 'acct-card', amount: '500000' };
/** The same accounts plus the system account `exchangeLines` books a cross-currency difference against. */
const withExchange = [
  ...accounts,
  { id: 'acct-fx', name: 'Currency exchange', kind: 'equity', subtype: 'equity', currency: null, systemKey: 'currency_exchange' },
] as AccountRow[];

/** Four views built the way `dinner()` is in receipt-view.test.ts: only the facts each assertion turns on. */
const view = (over: Partial<TransactionView>): TransactionView =>
  ({
    id: 'tx-1',
    occurredOn: '2026-09-17',
    description: 'Dinner',
    status: 'posted',
    originalCurrency: null,
    originalAmountMinor: null,
    mcc: null,
    cardId: null,
    entries: [],
    ...over,
  }) as TransactionView;

const paid = (amountMinor: number, currency = 'IDR') => ({
  accountId: 'acct-card',
  accountKind: 'liability',
  accountName: 'BCA KrisFlyer',
  amountMinor,
  amountBaseMinor: amountMinor,
  currency,
});
const spent = (accountId: string, amountMinor: number, currency = 'IDR') => ({
  accountId,
  accountKind: 'expense',
  accountName: 'Restaurants',
  amountMinor,
  amountBaseMinor: amountMinor,
  currency,
});

const plainExpense = view({ entries: [paid(-400_000), spent('cat-restaurants', 400_000)] as TransactionView['entries'] });
const splitPurchase = view({
  entries: [paid(-400_000), spent('cat-restaurants', 250_000), spent('cat-groceries', 150_000)] as TransactionView['entries'],
});
const transferTx = view({
  entries: [
    paid(-500_000),
    { accountId: 'acct-bank', accountKind: 'asset', accountName: 'BCA Tahapan', amountMinor: 500_000, amountBaseMinor: 500_000, currency: 'IDR' },
  ] as TransactionView['entries'],
});
const foreignPurchase = view({
  originalCurrency: 'CNY',
  originalAmountMinor: 12_000,
  entries: [paid(-272_400), spent('cat-restaurants', 272_400)] as TransactionView['entries'],
});

describe('what the form adds up to', () => {
  // `formToPost` returns a discriminated result, so every assertion about what was built reaches through `input`.
  it('builds an expense exactly as the old form did', () => {
    expect(formToPost(draft, accounts)).toMatchObject({
      kind: 'post',
      input: { lines: expenseLines({ categoryAccountId: 'cat-restaurants', paymentAccountId: 'acct-bank', amountMinor: 120_000, currency: 'IDR' }) },
    });
  });

  it('keeps the typed currency as the original, and the charged amount as the posting', () => {
    expect(formToPost(foreign, accounts)).toMatchObject({ kind: 'post', input: { originalCurrency: 'CNY', originalAmountMinor: 12_000 } });
    // The posting itself is what the account was charged, in the account's own currency — not the 120 typed.
    expect(formToPost(foreign, accounts)).toMatchObject({
      kind: 'post',
      input: { lines: expenseLines({ categoryAccountId: 'cat-restaurants', paymentAccountId: 'acct-bank', amountMinor: 272_400, currency: 'IDR' }) },
    });
  });

  it('clears the original pair when the currency is the account’s own', () => {
    expect(formToPost(draft, accounts)).toMatchObject({ kind: 'post', input: { originalCurrency: null, originalAmountMinor: null } });
  });

  it('asks for the charged amount only when the currencies differ', () => {
    expect(chargedInNeeded(foreign, accounts)).toBe(true);
    expect(chargedInNeeded(draft, accounts)).toBe(false);
    // An account paid in its own currency never asks, whichever currency that is.
    expect(chargedInNeeded({ ...draft, moneyId: 'acct-cny', currency: 'CNY' }, accounts)).toBe(false);
  });

  it('passes the channel, the exclusion, the event and the photos through', () => {
    expect(formToPost({ ...draft, channel: 'online', excluded: true, eventId: 'ev-1', photoIds: ['p1'] }, accounts)).toMatchObject({
      kind: 'post',
      input: { channel: 'online', excludedFromReport: true, eventId: 'ev-1', photoIds: ['p1'] },
    });
  });

  // Three cases, three assertions: the title promised three and one covered only the first.
  it('offers MCC only on a card, With only on a new expense, and the rate row only when one is missing', () => {
    expect(extraRows(draft, accounts, { missingRate: null })).toEqual(['event', 'split', 'with', 'channel', 'photos', 'exclude']);
    expect(extraRows({ ...draft, moneyId: 'acct-card' }, accounts, { missingRate: null })).toEqual([
      'event',
      'split',
      'with',
      'mcc',
      'channel',
      'photos',
      'exclude',
    ]);
    // Editing rather than adding: With is not offered, because splitBill posts a differently shaped transaction (§15.6).
    expect(extraRows({ ...draft, editing: true }, accounts, { missingRate: null })).toEqual(['event', 'split', 'channel', 'photos', 'exclude']);
    // The rate row is last, and only when resolveRates says one is missing.
    expect(extraRows(foreign, accounts, { missingRate: { from: 'CNY', to: 'IDR', onDate: '2026-09-17' } })).toEqual([
      'event',
      'split',
      'with',
      'channel',
      'photos',
      'exclude',
      'rate',
    ]);
  });

  it('offers no With row in a shared book (household sharing spec §4.4 last line)', () => {
    expect(extraRows(draft, accounts, { missingRate: null, sharedBook: true })).toEqual(['event', 'split', 'channel', 'photos', 'exclude']);
    // A book that is not shared keeps With exactly as before; the option defaults to off.
    expect(extraRows(draft, accounts, { missingRate: null, sharedBook: false })).toEqual(['event', 'split', 'with', 'channel', 'photos', 'exclude']);
    expect(extraRows(draft, accounts, { missingRate: null })).toEqual(['event', 'split', 'with', 'channel', 'photos', 'exclude']);
  });

  it('keeps Add more details to §4 table: no event and no goal on money that never left', () => {
    // §4: Event appears "always, on Expense and Income"; Photos and Exclude appear always. There is no goal
    // row at all — §3.5 puts For goal on the transfer's own second card, and §3.6 on the trade's.
    expect(extraRows({ ...transfer, moneyId: 'acct-bank' }, accounts, { missingRate: null })).toEqual(['photos', 'exclude']);
    expect(extraRows({ ...transfer, moneyId: 'acct-bank' }, accounts, { missingRate: null })).not.toContain('goal');
    expect(extraRows({ ...draft, mode: 'trade' }, accounts, { missingRate: null })).toEqual(['photos', 'exclude']);
    // Income keeps the event, and never offers a split, the people to share with, or a channel only points rules read.
    expect(extraRows({ ...draft, mode: 'income' }, accounts, { missingRate: null })).toEqual(['event', 'photos', 'exclude']);
  });

  it('sends a split with several people to splitBill, not to postTransaction', () => {
    const shared = formToPost({ ...draft, with: [{ debtAccountId: '', name: 'Andi', amount: '100000' }] }, accounts);
    expect(shared).toMatchObject({ kind: 'split' });
    // What Andi owes is what was typed, and the rest of the 120.000 stays as your own spending.
    expect(shared).toMatchObject({
      kind: 'split',
      input: { totalMinor: 120_000, ownShareMinor: 20_000, shares: [{ person: { name: 'Andi', currency: 'IDR' }, amountMinor: 100_000 }] },
    });
  });

  it('routes a transfer tagged to a goal to recordTaggedTransfer, and checks the same two accounts', () => {
    expect(formToPost({ ...transfer, moneyId: 'acct-bank', goalId: 'goal-1' }, accounts)).toMatchObject({
      kind: 'transfer-goal',
      input: { amountMinor: 500_000, fromAccountId: 'acct-bank', toAccountId: 'acct-card', goalId: 'goal-1' },
    });
    // The From/To check is the same one the untagged transfer makes — one message, both paths.
    expect(() => formToPost({ ...transfer, moneyId: 'acct-card', goalId: 'goal-1' }, accounts)).toThrow('From and To must differ');
  });

  it('carries a fee on a transfer tagged to a goal, with its category, as the untagged transfer does', () => {
    const tagged = { ...transfer, moneyId: 'acct-bank', goalId: 'goal-1', amount: '1000000', fee: '2500', feeCategoryId: 'cat-restaurants' };
    expect(formToPost(tagged, accounts)).toMatchObject({
      kind: 'transfer-goal',
      input: { amountMinor: 1_000_000, feeMinor: 2_500, feeCategoryId: 'cat-restaurants', goalId: 'goal-1' },
    });
    // No fee typed, no fee sent.
    const plain = formToPost({ ...tagged, fee: '' }, accounts);
    expect(plain.kind === 'transfer-goal' && plain.input.feeMinor).toBeFalsy();
    expect(() => formToPost({ ...tagged, feeCategoryId: '' }, accounts)).toThrow('Choose a category for the fee');
  });

  it('keeps the exclusion, the event and the photos on a transfer tagged to a goal', () => {
    // §4: Photos and Exclude from report appear "always". The untagged branch carried all three; tagging the
    // transfer to a goal used to throw them away without a word.
    const tagged = { ...transfer, moneyId: 'acct-bank', goalId: 'goal-1', excluded: true, eventId: 'ev-1', photoIds: ['p1'] };
    expect(formToPost(tagged, accounts)).toMatchObject({
      kind: 'transfer-goal',
      input: { excludedFromReport: true, eventId: 'ev-1', photoIds: ['p1'] },
    });
    // And the untagged transfer, the branch this one is measured against, is unchanged.
    expect(formToPost({ ...tagged, goalId: '' }, accounts)).toMatchObject({
      kind: 'post',
      input: { excludedFromReport: true, eventId: 'ev-1', photoIds: ['p1'] },
    });
  });

  it('keeps the receipt on a bill once someone else is added to it', () => {
    // Attach the photo, then add Andi: the photo used to vanish, because SplitBillInput had no room for it.
    expect(formToPost({ ...draft, photoIds: ['p1', 'p2'], with: [{ debtAccountId: '', name: 'Andi', amount: '100000' }] }, accounts)).toMatchObject({
      kind: 'split',
      input: { photoIds: ['p1', 'p2'] },
    });
  });

  it('keeps the original pair on a foreign income, not only on a foreign expense', () => {
    // §3.3: the two columns are kept for "any expense or income" whose currency differs from the account's.
    // The charged figure is what posts in IDR; the 120 CNY is what the payer sent.
    expect(formToPost({ ...foreign, mode: 'income', categoryId: 'inc-salary' }, accounts)).toMatchObject({
      kind: 'post',
      input: { originalCurrency: 'CNY', originalAmountMinor: 12_000, lines: incomeLines({ incomeAccountId: 'inc-salary', depositAccountId: 'acct-bank', amountMinor: 272_400, currency: 'IDR' }) },
    });
    // An income in the account's own currency still clears both, exactly as an expense does.
    expect(formToPost({ ...draft, mode: 'income', categoryId: 'inc-salary' }, accounts)).toMatchObject({
      kind: 'post',
      input: { originalCurrency: null, originalAmountMinor: null },
    });
    // A card's own facts stay a purchase's: income on a card carries no MCC and no card id.
    expect(formToPost({ ...draft, mode: 'income', categoryId: 'inc-salary', moneyId: 'acct-card', mcc: '5814', cardId: 'card-1' }, accounts)).toMatchObject({
      kind: 'post',
      input: { mcc: null, cardId: null },
    });
  });
});

describe('a bill spread over several categories', () => {
  it('posts a split typed from scratch, with no figure in the amount row', () => {
    // A split has no top-level amount — the rows are the figure. Asking for one made every split unsaveable.
    expect(
      formToPost(
        {
          ...emptyForm('ws-1'),
          moneyId: 'acct-bank',
          currency: 'IDR',
          splits: [
            { categoryId: 'cat-restaurants', amount: '250000' },
            { categoryId: 'cat-groceries', amount: '150000' },
          ],
        },
        accounts,
      ),
    ).toMatchObject({
      kind: 'post',
      input: {
        lines: splitExpenseLines({
          paymentAccountId: 'acct-bank',
          currency: 'IDR',
          splits: [
            { categoryAccountId: 'cat-restaurants', amountMinor: 250_000 },
            { categoryAccountId: 'cat-groceries', amountMinor: 150_000 },
          ],
        }),
      },
    });
  });

  it('reopens a split and saves it again as the same posting', () => {
    const form = formFromTransaction(splitPurchase, accounts);
    expect(form).toMatchObject({ amount: '', splits: [{ categoryId: 'cat-restaurants', amount: '250000' }, { categoryId: 'cat-groceries', amount: '150000' }] });
    expect(formToPost(form, accounts)).toMatchObject({
      kind: 'post',
      input: {
        lines: splitExpenseLines({
          paymentAccountId: 'acct-card',
          currency: 'IDR',
          splits: [
            { categoryAccountId: 'cat-restaurants', amountMinor: 250_000 },
            { categoryAccountId: 'cat-groceries', amountMinor: 150_000 },
          ],
        }),
      },
    });
  });

  it('reads each split row in the account’s own currency, not in rupiah', () => {
    // USD has exponent 2 and IDR has none, so `10.50` is 1050 minor units here and unreadable as IDR. Every
    // other split case on this page is IDR, where a currency mistake and a correct read give the same number.
    expect(
      formToPost(
        {
          ...emptyForm('ws-1'),
          moneyId: 'acct-usd',
          currency: 'USD',
          splits: [
            { categoryId: 'cat-restaurants', amount: '10.50' },
            { categoryId: 'cat-groceries', amount: '5.25' },
          ],
        },
        accounts,
      ),
    ).toMatchObject({
      kind: 'post',
      input: {
        lines: splitExpenseLines({
          paymentAccountId: 'acct-usd',
          currency: 'USD',
          splits: [
            { categoryAccountId: 'cat-restaurants', amountMinor: 1050 },
            { categoryAccountId: 'cat-groceries', amountMinor: 525 },
          ],
        }),
      },
    });
  });

  it('agrees with a sum typed in the amount row, in the currency that row is read in', () => {
    // The amount row accepts an expression — that is what the keypad and the desktop's Enter are for — so the
    // check that the rows add up must read it the same way, through `evaluateAmount`, and not through a
    // second, weaker reader that answers `250000+150000` with "Invalid amount".
    const sum = {
      ...draft,
      amount: '250000+150000',
      splits: [
        { categoryId: 'cat-restaurants', amount: '250000' },
        { categoryId: 'cat-groceries', amount: '150000' },
      ],
    };
    expect(formToPost(sum, accounts)).toMatchObject({ kind: 'post', input: { lines: [expect.objectContaining({ amountMinor: 250_000 }), expect.objectContaining({ amountMinor: 150_000 }), expect.objectContaining({ amountMinor: -400_000 })] } });
    // An expression that comes out somewhere else is still a disagreement, said in the same words.
    expect(() => formToPost({ ...sum, amount: '250000+150001' }, accounts)).toThrow('The splits must add up to the amount');
    // And one that cannot be read at all is refused in words rather than as a raw MoneyError.
    expect(() => formToPost({ ...sum, amount: '400.000,00,00' }, accounts)).toThrow('The splits must add up to the amount');
    // In USD too: `10.50+5.25` is 1575 and agrees, where read as IDR it could not be read at all.
    expect(
      formToPost(
        { ...emptyForm('ws-1'), moneyId: 'acct-usd', currency: 'USD', amount: '10.50+5.25', splits: [{ categoryId: 'cat-restaurants', amount: '10.50' }, { categoryId: 'cat-groceries', amount: '5.25' }] },
        accounts,
      ),
    ).toMatchObject({ kind: 'post' });
  });

  describe('a split bought in another currency (option C, owner 22 Nov 2026)', () => {
    // An invented hotel bill: USD 120,00 on an IDR card, charged Rp 1.944.000 — 16.200 rupiah to the dollar.
    const hotel: FormDraft = {
      ...emptyForm('ws-1'),
      moneyId: 'acct-card',
      currency: 'USD',
      amount: '120',
      chargedAmount: '1944000',
      description: 'Hotel',
      occurredOn: '2026-09-14',
    };
    const twoParts = (first: Partial<SplitRow>, second: Partial<SplitRow> = {}): FormDraft => ({
      ...hotel,
      splits: [
        { categoryId: 'cat-hotel', amount: '', ...first },
        { categoryId: 'cat-restaurants', amount: '', rest: true, ...second },
      ],
    });

    it('divides what was charged, with the foreign whole beside it', () => {
      expect(splitBasis(hotel, 'IDR', 'USD')).toEqual({ total: 1_944_000, foreign: { currency: 'USD', total: 12_000 }, needs: null });
      expect(splitBasis({ ...hotel, chargedAmount: '' }, 'IDR', 'USD')).toEqual({ total: null, foreign: null, needs: 'Enter the amount charged in IDR' });
      expect(splitBasis({ ...hotel, amount: '' }, 'IDR', 'USD')).toEqual({ total: null, foreign: null, needs: 'Enter the amount in USD' });
      // In the account's own currency it is the amount row, as it always was.
      expect(splitBasis({ ...hotel, amount: '500000' }, 'IDR', 'IDR')).toEqual({ total: 500_000, foreign: null, needs: null });
    });

    it('saves rupiah lines and keeps the whole foreign figure as the original pair, a part typed in USD', () => {
      const post = formToPost(twoParts({ original: '80', typedOriginal: true, originalIn: 'USD' }), withHotel);
      expect(post).toMatchObject({
        kind: 'post',
        input: {
          originalCurrency: 'USD',
          originalAmountMinor: 12_000,
          lines: splitExpenseLines({
            paymentAccountId: 'acct-card',
            currency: 'IDR',
            splits: [
              { categoryAccountId: 'cat-hotel', amountMinor: 1_296_000 },
              { categoryAccountId: 'cat-restaurants', amountMinor: 648_000 },
            ],
          }),
        },
      });
    });

    it('saves a part typed in rupiah and one typed in USD side by side (mixed parts)', () => {
      const mixed: FormDraft = {
        ...hotel,
        splits: [
          { categoryId: 'cat-hotel', amount: '1000000' },
          { categoryId: 'cat-groceries', amount: '', original: '30', typedOriginal: true, originalIn: 'USD' },
          { categoryId: 'cat-restaurants', amount: '', rest: true },
        ],
      };
      const post = formToPost(mixed, withHotel);
      if (post.kind !== 'post') throw new Error('expected a post');
      expect(post.input.lines.filter((line) => line.amountMinor > 0).map((line) => line.amountMinor)).toEqual([1_000_000, 486_000, 458_000]);
      expect(post.input).toMatchObject({ originalCurrency: 'USD', originalAmountMinor: 12_000 });
    });

    it('follows a charged figure changed after the parts were typed: USD parts repriced, the Rest takes the rest', () => {
      const post = formToPost({ ...twoParts({ original: '80', amount: '1296000', typedOriginal: true, originalIn: 'USD' }, { amount: '648000', original: '40', originalIn: 'USD' }), chargedAmount: '1950000' }, withHotel);
      if (post.kind !== 'post') throw new Error('expected a post');
      expect(post.input.lines.filter((line) => line.amountMinor > 0).map((line) => line.amountMinor)).toEqual([1_300_000, 650_000]);
    });

    it('asks for the charged figure before a split in another currency can be saved', () => {
      expect(() => formToPost({ ...twoParts({ amount: '1296000' }), chargedAmount: '' }, withHotel)).toThrow('Enter the amount charged in IDR');
    });

    it('refuses parts that do not add up to what was charged, in words', () => {
      const off: FormDraft = { ...hotel, splits: [{ categoryId: 'cat-hotel', amount: '1296000' }, { categoryId: 'cat-restaurants', amount: '600000' }] };
      expect(() => formToPost(off, withHotel)).toThrow('The splits must add up to the amount charged');
    });

    it('reopens an edit with both figures on every part, and saves it again as the same posting', () => {
      const saved = view({
        description: 'Hotel',
        originalCurrency: 'USD',
        originalAmountMinor: 12_000,
        entries: [paid(-1_944_000), spent('cat-hotel', 1_296_000), spent('cat-restaurants', 648_000)] as TransactionView['entries'],
      });
      const form = formFromTransaction(saved, withHotel);
      expect(form).toMatchObject({
        currency: 'USD',
        chargedAmount: '1944000',
        splits: [
          { categoryId: 'cat-hotel', amount: '1296000' },
          { categoryId: 'cat-restaurants', amount: '648000' },
        ],
      });
      expect(form.splits.map((row) => evaluateAmount(row.original!, 'USD'))).toEqual([8_000, 4_000]);
      expect(evaluateAmount(form.amount, 'USD')).toBe(12_000);
      expect(formToPost(form, withHotel)).toMatchObject({
        input: {
          originalCurrency: 'USD',
          originalAmountMinor: 12_000,
          lines: splitExpenseLines({
            paymentAccountId: 'acct-card',
            currency: 'IDR',
            splits: [
              { categoryAccountId: 'cat-hotel', amountMinor: 1_296_000 },
              { categoryAccountId: 'cat-restaurants', amountMinor: 648_000 },
            ],
          }),
        },
      });
    });

    it('reads a part typed in cents back as typed, for any cents figure (no figure is stored per part)', () => {
      // An invented charge at an uneven rate: USD 123,45 charged Rp 2.017.523.
      for (const cents of [1, 99, 4_321, 6_172, 12_344]) {
        const typed: FormDraft = {
          ...hotel,
          amount: '123.45',
          chargedAmount: '2017523',
          splits: [
            { categoryId: 'cat-hotel', amount: '', original: (cents / 100).toFixed(2), typedOriginal: true, originalIn: 'USD' },
            { categoryId: 'cat-restaurants', amount: '', rest: true },
          ],
        };
        const post = formToPost(typed, withHotel);
        if (post.kind !== 'post') throw new Error('expected a post');
        const reopened = formFromTransaction(
          view({
            originalCurrency: 'USD',
            originalAmountMinor: post.input.originalAmountMinor ?? null,
            entries: post.input.lines.map((line) => (line.accountId === 'acct-card' ? paid(line.amountMinor) : spent(line.accountId, line.amountMinor))) as TransactionView['entries'],
          }),
          withHotel,
        );
        expect(reopened.splits.map((row) => evaluateAmount(row.original!, 'USD'))).toEqual([cents, 12_345 - cents]);
      }
    });

    describe('the flag changed after the parts were typed (review, 22 Nov 2026)', () => {
      // Part one typed as USD 40 (Rp 648.000 at 16.200), the Rest Rp 1.296.000 / USD 80.
      const typed = twoParts({ amount: '648.000', original: '40', typedOriginal: true, originalIn: 'USD' }, { amount: '1.296.000', original: '80,00', originalIn: 'USD' });
      const positives = (draft: FormDraft) => {
        const post = formToPost(draft, withHotel);
        if (post.kind !== 'post') throw new Error('expected a post');
        return { lines: post.input.lines.filter((line) => line.amountMinor > 0).map((line) => line.amountMinor), original: [post.input.originalCurrency, post.input.originalAmountMinor] };
      };

      it('USD to EUR: the stale "40" is never read as forty euros; the part keeps its rupiah', () => {
        expect(positives({ ...typed, currency: 'EUR', amount: '110' })).toEqual({ lines: [648_000, 1_296_000], original: ['EUR', 11_000] });
      });

      it('USD to JPY: a stale "40,50" that JPY cannot read is dropped, not saved over a stale rupiah', () => {
        const cents = twoParts({ amount: '656.100', original: '40,50', typedOriginal: true, originalIn: 'USD' }, { amount: '1.287.900', original: '79,50', originalIn: 'USD' });
        expect(positives({ ...cents, currency: 'JPY', amount: '18000' })).toEqual({ lines: [656_100, 1_287_900], original: ['JPY', 18_000] });
      });

      it('back to IDR: no foreign figure is left, and nothing is worked out again from one', () => {
        expect(positives({ ...typed, currency: 'IDR', amount: '1944000', chargedAmount: '' })).toEqual({ lines: [648_000, 1_296_000], original: [null, null] });
      });

      it('a duplicated foreign split switched back to IDR keeps its parts as they read (no Rest marked from stale figures)', () => {
        const saved = view({
          originalCurrency: 'USD',
          originalAmountMinor: 12_000,
          entries: [paid(-1_944_000), spent('cat-hotel', 1_296_000), spent('cat-restaurants', 648_000)] as TransactionView['entries'],
        });
        const copy = duplicateDraft(saved, withHotel, 'ws-1');
        // The flag back on IDR and a new amount typed: the parts post as they read, and the amount must agree with them.
        expect(positives({ ...copy, currency: 'IDR', amount: '1944000' }).lines).toEqual([1_296_000, 648_000]);
        expect(() => formToPost({ ...copy, currency: 'IDR', amount: '2000000' }, withHotel)).toThrow('The splits must add up to the amount');
      });
    });

    it('refuses a part typed in a whole-unit flag with cents, in the words the amount row uses (review, 22 Nov 2026)', () => {
      const yen: FormDraft = { ...hotel, currency: 'JPY', amount: '18000', splits: [{ categoryId: 'cat-hotel', amount: '', original: '100,5', typedOriginal: true, originalIn: 'JPY' }, { categoryId: 'cat-restaurants', amount: '', rest: true }] };
      expect(splitCentsRefusal(yen.splits, 'IDR', 'JPY')).toBe(DECIMALS_REFUSAL);
      expect(splitCentsRefusal(yen.splits, 'IDR')).toBeNull();
      expect(() => formToPost(yen, withHotel)).toThrow(DECIMALS_REFUSAL);
    });

    it('says by how much parts typed in USD come to more than the whole, rather than an empty Rest', () => {
      const typed = twoParts({ original: '80', typedOriginal: true, originalIn: 'USD' }, { original: '50', typedOriginal: true, originalIn: 'USD', rest: undefined });
      const three: FormDraft = { ...typed, splits: [...typed.splits, { categoryId: 'cat-groceries', amount: '', rest: true }] };
      // USD 80 + USD 50 of a USD 120 purchase: Rp 2.106.000 of Rp 1.944.000 charged.
      expect(() => formToPost(three, withHotel)).toThrow(/^Over by Rp\s?162\.000$/);
    });

    it('starts a Duplicate from the foreign figures, so the new charge reprices the parts', () => {
      const saved = view({
        originalCurrency: 'USD',
        originalAmountMinor: 12_000,
        entries: [paid(-1_944_000), spent('cat-hotel', 1_296_000), spent('cat-restaurants', 648_000)] as TransactionView['entries'],
      });
      const copy = duplicateDraft(saved, withHotel, 'ws-1');
      expect(copy.chargedAmount).toBe('');
      expect(copy.splits[0]).toMatchObject({ typedOriginal: true });
      expect(copy.splits[1]?.typedOriginal).toBeUndefined();
      expect(() => formToPost(copy, withHotel)).toThrow('Enter the amount charged in IDR');
      const post = formToPost({ ...copy, chargedAmount: '1980000' }, withHotel);
      if (post.kind !== 'post') throw new Error('expected a post');
      expect(post.input.lines.filter((line) => line.amountMinor > 0).map((line) => line.amountMinor)).toEqual([1_320_000, 660_000]);
    });
  });

  it('will not let the amount row and the splits disagree in silence', () => {
    const split = {
      ...draft,
      splits: [
        { categoryId: 'cat-restaurants', amount: '250000' },
        { categoryId: 'cat-groceries', amount: '150000' },
      ],
    };
    // 120.000 in the amount row against 400.000 of splits: the old behaviour posted 400.000 and said nothing.
    expect(() => formToPost(split, accounts)).toThrow('The splits must add up to the amount');
    // A figure that does agree is no objection — a screen may keep the row in step with the rows below it.
    expect(formToPost({ ...split, amount: '400000' }, accounts)).toMatchObject({ kind: 'post' });
  });

  /**
   * A bill split by category and a bill shared with somebody, together.
   *
   * `extraRows` offers both rows on any new expense, and the pair used to post `splitBill` one category and the
   * sum of the rows: an 85.000 bill split Restaurants 50.000 / Groceries 35.000 and shared with Andi posted
   * `ownCategoryId: cat-restaurants, totalMinor: 85000` — the Groceries row gone and its 35.000 filed under
   * Restaurants, with no error and both rows still on the screen above Save.
   */
  describe('a split by category shared with somebody', () => {
    const both: FormDraft = {
      ...draft,
      amount: '',
      splits: [
        { categoryId: 'cat-restaurants', amount: '50000' },
        { categoryId: 'cat-groceries', amount: '35000' },
      ],
      withEqually: true,
      with: [{ debtAccountId: '', name: 'Andi', amount: '' }],
    };

    it('is refused in words rather than filing one category’s money under another', () => {
      expect(() => formToPost(both, accounts)).toThrow(SPLIT_WITH_REFUSAL);
      // The words name both ways out, because either one is a whole answer on its own.
      expect(SPLIT_WITH_REFUSAL).toBe('Split by category and With people cannot be used together. Remove the split, or remove the people.');
    });

    it('cannot reach splitBill at all, whichever half is dropped', () => {
      // Neither of the two shapes the old code could post is posted now: no split bill naming one category,
      // and no plain posting that quietly forgets Andi.
      expect(() => formToPost(both, accounts)).toThrow();
      // Take the people away and the split posts, both categories intact — the fix refuses the pair, not Split.
      expect(formToPost({ ...both, with: [] }, accounts)).toMatchObject({
        kind: 'post',
        input: {
          lines: splitExpenseLines({
            paymentAccountId: 'acct-bank',
            currency: 'IDR',
            splits: [
              { categoryAccountId: 'cat-restaurants', amountMinor: 50_000 },
              { categoryAccountId: 'cat-groceries', amountMinor: 35_000 },
            ],
          }),
        },
      });
      // Take the splits away and the shared bill posts, all 85.000 of it under the one category chosen.
      expect(formToPost({ ...both, splits: [], amount: '85000' }, accounts)).toMatchObject({
        kind: 'split',
        input: { totalMinor: 85_000, ownCategoryId: 'cat-restaurants', ownShareMinor: 42_500, shares: [{ amountMinor: 42_500 }] },
      });
    });

    it('greys out whichever row was not set first, and only that one', () => {
      // Nothing set: both rows are free, which is the state the combination is offered from.
      expect(extraRowRefusal('split', draft)).toBeNull();
      expect(extraRowRefusal('with', draft)).toBeNull();
      // A split set first closes With, and leaves Split itself open to be corrected.
      const split = { ...both, with: [] };
      expect(extraRowRefusal('with', split)).toBe(SPLIT_WITH_REFUSAL);
      expect(extraRowRefusal('split', split)).toBeNull();
      // People set first close Split, the same way round.
      const shared = { ...both, splits: [] };
      expect(extraRowRefusal('split', shared)).toBe(SPLIT_WITH_REFUSAL);
      expect(extraRowRefusal('with', shared)).toBeNull();
      // A row still being typed into names nobody, so it closes nothing.
      expect(extraRowRefusal('split', { ...both, splits: [], with: [{ debtAccountId: '', name: '  ', amount: '' }] })).toBeNull();
    });

    it('leaves a split with no category chosen a way out rather than a dead end', () => {
      // Open Split before choosing a category and the Category row goes; the save then asked for a category
      // there was no row anywhere to give it, and only deleting every split escaped. It asks for none now.
      const noCategory = { ...both, categoryId: '', with: [] };
      expect(formToPost(noCategory, accounts)).toMatchObject({ kind: 'post' });
      // And with Andi on it the refusal is the one that names the escape, not "Choose a category".
      expect(() => formToPost({ ...noCategory, with: both.with }, accounts)).toThrow(SPLIT_WITH_REFUSAL);
    });
  });

  it('keeps the photos and the exclusion on a buy or sell, which had nowhere to put them', () => {
    // §4 scopes both to "always" and `extraRows` answers both for a trade — but the card drew the row in the
    // expense branch alone, so the tab computed two rows nothing drew and `recordTrade` was handed neither.
    const trade: FormDraft = {
      ...emptyForm('ws-1'),
      mode: 'trade',
      excluded: true,
      photoIds: ['p1'],
      purchase: { ...emptyForm('ws-1').purchase, accountId: 'acct-gold', moneyId: 'acct-bank', amount: '3980000', units: '2', occurredOn: '2026-09-17' },
    };
    expect(formToPost(trade, accounts)).toMatchObject({
      kind: 'trade',
      input: { grossMinor: 3_980_000, excludedFromReport: true, photoIds: ['p1'] },
    });
    // Unset, they are not invented: an ordinary trade is in the report like everything else.
    expect(formToPost({ ...trade, excluded: false, photoIds: [] }, accounts)).toMatchObject({
      kind: 'trade',
      input: { excludedFromReport: false, photoIds: [] },
    });
  });

  it('passes the paying account’s own currency for “Charged in”, not the holding’s (I6)', () => {
    // A USD holding (AAPL) bought for $1.825,00, paid from an IDR account: the 4th argument `formToPost` gives
    // `purchaseDraftToInput` is `cashCurrency`. Dropped, `withCharged` would read "28.835.000" as USD cents —
    // $288.350,00 — and refuse it outright, or post 1.000× too much; here it must read as IDR.
    const foreignBuy: FormDraft = {
      ...emptyForm('ws-1'),
      mode: 'trade',
      purchase: {
        ...emptyForm('ws-1').purchase,
        accountId: 'acct-aapl',
        moneyId: 'acct-bank',
        units: '10',
        amount: '1825',
        fee: '0',
        charged: '28835000',
        occurredOn: '2026-03-08',
      },
    };
    const post = formToPost(foreignBuy, accounts);
    expect(post).toMatchObject({ kind: 'trade', input: { grossMinor: 182_500, cashMinor: 28_835_000 } });
    expect(doorOfForm(foreignBuy, post, accounts, () => false)).toMatchObject({ accountId: 'acct-bank', outflowMinor: 28_835_000 });
  });

  // m4 (8e9): the Buy / sell tab's rate row is dated by the purchase's own day, never the transaction day a
  // tab visited earlier left on the draft.
  it('dates the rate row by the trade’s own purchase day, not the draft’s transaction day (m4)', () => {
    const trade: FormDraft = { ...draft, mode: 'trade', occurredOn: '2026-01-01', purchase: { ...emptyForm('ws-1').purchase, occurredOn: '2026-03-08' } };
    expect(rateDateFor(trade)).toBe('2026-03-08');
    expect(rateDateFor({ ...draft, occurredOn: '2026-03-08' })).toBe('2026-03-08');
  });

  // m4 (8a7): a future date is clamped to today, the same rule `tradeRatesForSave` applies before it resolves.
  it('never dates the rate row after today (m4)', () => {
    const future: FormDraft = { ...draft, mode: 'trade', purchase: { ...emptyForm('ws-1').purchase, occurredOn: '2099-01-01' } };
    expect(rateDateFor(future)).toBe(isoDate());
  });

  it('still names the split row whose category is missing', () => {
    expect(() =>
      formToPost({ ...draft, amount: '', splits: [{ categoryId: 'cat-restaurants', amount: '250000' }, { categoryId: '', amount: '150000' }] }, accounts),
    ).toThrow('Choose a category for split 2');
  });

  it('leaves you the remainder when the bill is split equally and will not divide', () => {
    const shared = formToPost(
      {
        ...draft,
        amount: '100001',
        withEqually: true,
        with: [
          { debtAccountId: '', name: 'Andi', amount: '' },
          { debtAccountId: '', name: 'Putri', amount: '' },
        ],
      },
      accounts,
    );
    // floor(100001/3) = 33.333 each; the odd 2 stays with you rather than being asked of anyone.
    expect(shared).toMatchObject({
      kind: 'split',
      input: { totalMinor: 100_001, ownShareMinor: 33_335, shares: [{ amountMinor: 33_333 }, { amountMinor: 33_333 }] },
    });
  });

  it('keeps the same messages the old form threw', () => {
    expect(() => formToPost({ ...draft, categoryId: '' }, accounts)).toThrow('Choose a category');
    expect(() => formToPost({ ...transfer, moneyId: '' }, accounts)).toThrow('Choose the From account');
    expect(() => formToPost({ ...draft, mcc: '58' }, accounts)).toThrow('An MCC is four digits, like 5814');
    expect(() => formToPost({ ...transfer, moneyId: 'acct-card', toId: 'acct-card' }, accounts)).toThrow('From and To must differ');
  });

  it('asks for the charged figure by the account’s own currency, and never posts the foreign one by mistake', () => {
    expect(() => formToPost({ ...foreign, chargedAmount: '' }, accounts)).toThrow('Enter the amount charged in IDR');
  });

  it('carries a typed MCC on a card and drops it off a bank account', () => {
    expect(formToPost({ ...draft, moneyId: 'acct-card', mcc: '5814' }, accounts)).toMatchObject({ kind: 'post', input: { mcc: '5814' } });
    expect(formToPost({ ...draft, mcc: '5814' }, accounts)).toMatchObject({ kind: 'post', input: { mcc: null } });
  });

});

describe('what a transaction reads back as', () => {
  it('reopens a foreign purchase with the typed currency on the flag and the charge underneath', () => {
    const form = formFromTransaction(foreignPurchase, accounts);
    expect(form).toMatchObject({ currency: 'CNY', amount: '120.00', chargedAmount: '272400', editing: true });
    // And it goes back out as the same posting it came from.
    expect(formToPost({ ...form, categoryId: 'cat-restaurants' }, accounts)).toMatchObject({
      kind: 'post',
      input: { originalCurrency: 'CNY', originalAmountMinor: 12_000, lines: expenseLines({ categoryAccountId: 'cat-restaurants', paymentAccountId: 'acct-card', amountMinor: 272_400, currency: 'IDR' }) },
    });
  });

  it('reopens what was chosen beside the money', () => {
    const form = formFromTransaction(view({ ...plainExpense, channel: 'offline', excluded: true, eventId: 'ev-1' }), accounts);
    expect(form).toMatchObject({ channel: 'offline', excluded: true, eventId: 'ev-1' });
  });

  it('reopens a reversed fee with its own exclude mark, never the fee rule’s reading, so saving stores no mark', () => {
    const fee = view({ ...plainExpense, excluded: true, feeLeftOut: true, excludedMark: false });
    expect(formFromTransaction(fee, accounts).excluded).toBe(false);
    expect(formToPost(formFromTransaction(fee, accounts), accounts)).toMatchObject({ input: { excludedFromReport: false } });
    expect(formFromTransaction(view({ ...plainExpense, excluded: true, feeLeftOut: true, excludedMark: true }), accounts).excluded).toBe(true);
  });
});

describe('the amount row on a desktop keyboard', () => {
  it('works the expression out on Enter and holds the save back until it stops changing', () => {
    expect(amountAfterEnter('85000+15000', 'IDR')).toEqual({ text: '100000', submit: false });
    // Second Enter: the field no longer changes, so the form may save.
    expect(amountAfterEnter('100000', 'IDR')).toEqual({ text: '100000', submit: true });
  });

  it('leaves an expression it cannot read alone rather than clearing it', () => {
    expect(amountAfterEnter('85000+', 'IDR')).toEqual({ text: '85000+', submit: true });
  });

  it('reads a decimal figure the way the rest of the app does', () => {
    // The 100x bug: '10.50' in USD is ten dollars fifty, and a row that stripped the separator itself would
    // write back '1050.00'. Asserting the text it writes back is what catches that.
    expect(amountAfterEnter('10.50', 'USD')).toEqual({ text: '10.50', submit: true });
    expect(evaluateAmount('10.50', 'USD')).toBe(parseMajor('10.50', 'USD'));
    expect(amountAfterEnter('10.50×3', 'USD')).toEqual({ text: '31.50', submit: false });
  });

  it('never strips a separator of its own, whichever one was typed', () => {
    // The most natural "help the user who typed 1,000,000" patch is `value.replace(/,/g,'')` before the
    // evaluator — and it turns ten dollars fifty into a thousand and fifty. `parseMajor` is the only thing in
    // the app allowed an opinion about separators; a symmetric example could never have caught this.
    expect(amountAfterEnter('10,50', 'USD')).toEqual({ text: '10.50', submit: false });
    expect(amountAfterEnter('1,000,000', 'IDR')).toEqual({ text: '1000000', submit: false });
  });

  it('reads a count as a count and a divisor as a divisor, in a currency with three decimals', () => {
    // KWD has exponent 3, so `parseMajor('3','KWD')` is 3000: a multiplier read as money here is a 1000x
    // error, which the USD cases above (exponent 2) could only have shown as 100x.
    expect(amountAfterEnter('0.500×3', 'KWD')).toEqual({ text: '1.500', submit: false });
    // The divisor path, which nothing exercised at all: through `parseMajor` the 4 would be 400 and this
    // would settle at '0.25'.
    expect(amountAfterEnter('100.00÷4', 'USD')).toEqual({ text: '25.00', submit: false });
  });

  it('drops the decimals a zero-exponent currency does not have', () => {
    // '1.00' in JPY is one yen. A row that stripped the dot and kept the digits would write back '100'.
    expect(amountAfterEnter('1.00', 'JPY')).toEqual({ text: '1', submit: false });
  });

  it('reads the same dot as thousands where the currency has no decimals', () => {
    // The other direction of the same bug: '120.000' in IDR is a hundred and twenty thousand, not 120. Which
    // of '.' and ',' is a decimal point depends on the figure and the currency, and `parseMajor` is the only
    // thing in the app that decides it — this row must not have an opinion of its own.
    expect(amountAfterEnter('120.000', 'IDR')).toEqual({ text: '120000', submit: false });
    expect(amountAfterEnter('120.000+35.000', 'IDR')).toEqual({ text: '155000', submit: false });
  });
});

describe("the amount row's face on a phone", () => {
  it('groups a settled figure the way the app writes money', () => {
    expect(amountFace('85000', 'IDR')).toBe('85.000');
    expect(amountFace('1250000', 'IDR')).toBe('1.250.000');
    expect(amountFace('120.00', 'USD')).toBe('120,00');
    expect(amountFace('120', 'JPY')).toBe('120');
  });

  it('shows an unreadable text and an empty row exactly as they stand', () => {
    expect(amountFace('12a', 'IDR')).toBe('12a');
    expect(amountFace('', 'IDR')).toBe('');
    // "120" in USD is not yet what = would write ("120.00"), so it is shown as typed rather than re-scaled.
    expect(amountFace('120', 'USD')).toBe('120');
  });

  it('draws a sum as typed, never worked out: each figure grouped, the operators spaced (K5b)', () => {
    expect(amountFace('120000+35000', 'IDR')).toBe('120.000 + 35.000');
    expect(amountFace('200000−10%', 'IDR')).toBe('200.000 − 10%');
    expect(amountFace('85000+', 'IDR')).toBe('85.000 +');
    expect(amountFace('1234,5×3', 'USD')).toBe('1.234,5 × 3');
    // A figure = wrote back with a dot, then carried on from.
    expect(amountFace('12.50+2,5%', 'USD')).toBe('12,50 + 2,5%');
    // A refund's minus stays against its figure, before = as after it.
    expect(amountFace('−500000+50000', 'IDR', true)).toBe('−500.000 + 50.000');
    expect(amountFace('−450000', 'IDR', true)).toBe('−450.000');
    // A figure with its comma just typed, and dollars not yet written with cents.
    expect(amountFace('1234,', 'USD')).toBe('1.234,');
    expect(amountFace('1234', 'USD')).toBe('1.234');
    // Text that came in grouped keeps its thousands: a plan's "500.000" is never drawn as 500 with cents.
    expect(amountFace('500.000', 'IDR', false, 'up')).toBe('500.000');
    expect(amountFace('1.500.000+10%', 'IDR')).toBe('1.500.000 + 10%');
    expect(amountFace('12.50+1', 'USD')).toBe('12,50 + 1');
  });
});

describe('the keypad', () => {
  const keys = (currency: string, bottom: Parameters<typeof keypadKeys>[1], fractional?: 'up' | 'down') => keypadKeys(currency, bottom, fractional);
  const labels = (currency: string, bottom: Parameters<typeof keypadKeys>[1], fractional?: 'up' | 'down') => keys(currency, bottom, fractional).map((k) => k.label);
  const off = (currency: string, bottom: Parameters<typeof keypadKeys>[1], fractional?: 'up' | 'down') =>
    keys(currency, bottom, fractional)
      .filter((k) => k.off)
      .map((k) => k.label);

  it('lays its keys out in the iPhone calculator order, 7 8 9 on top, with no Save (owner, 2 Dec 2026)', () => {
    expect(KEYPAD_LAYOUT).toEqual(['⌫', 'C', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', 'bottom', '0', ',', '=']);
    expect(labels('IDR', 'sign')).toEqual(['⌫', 'C', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '+/−', '0', ',', '=']);
    expect(labels('IDR', 'sign')).not.toContain('Save');
    expect(keys('USD', 'zeros')).toHaveLength(20);
  });

  it('puts +/− bottom left on an expense, disabled where no refund may be typed, and 000 or 00 by currency elsewhere', () => {
    expect(keypadBottom('expense', true)).toBe('sign');
    expect(keypadBottom('expense', false)).toBe('sign-off');
    expect(keypadBottom('income', true)).toBe('zeros');
    expect(keypadBottom('transfer', false)).toBe('zeros');
    expect(keypadBottom('trade', false)).toBe('zeros');
    expect(keys('IDR', 'sign')[16]).toEqual({ key: '±', label: '+/−', off: false });
    expect(keys('IDR', 'sign-off')[16]).toEqual({ key: '±', label: '+/−', off: true });
    // A currency with no minor unit types its thousands in one key; one with cents types 00.
    for (const currency of ['IDR', 'JPY', 'KRW', 'VND']) expect(keys(currency, 'zeros')[16]).toEqual({ key: '000', label: '000', off: false });
    for (const currency of ['USD', 'SGD', 'EUR', 'MYR']) expect(keys(currency, 'zeros')[16]).toEqual({ key: '00', label: '00', off: false });
  });

  it('keeps the comma in its slot, disabled where the figure takes no cents', () => {
    expect(off('IDR', 'zeros')).toEqual([',']);
    expect(off('USD', 'zeros')).toEqual([]);
    expect(off('IDR', 'sign', 'up')).toEqual([]);
    expect(off('IDR', 'sign-off')).toEqual(['+/−', ',']);
    expect(keys('IDR', 'zeros')[18]).toEqual({ key: ',', label: ',', off: true });
    // The disabled comma does nothing, whoever presses it.
    expect(keypadAction('12', 'IDR', ',')).toEqual({ text: '12', close: false });
    expect(keypadAction('12', 'IDR', ',', false, 'up')).toEqual({ text: '12,', close: false });
  });

  it('types one comma per figure, and a leading one as 0,', () => {
    expect(keypadPress('12', ',')).toBe('12,');
    expect(keypadPress('12,5', ',')).toBe('12,5');
    expect(keypadPress('', ',')).toBe('0,');
    expect(keypadPress('12,5+', ',')).toBe('12,5+0,');
    expect(keypadPress('12,5+3', ',')).toBe('12,5+3,');
  });

  it('reads dollars and cents typed on the dock as dollars and cents', () => {
    let text = '';
    for (const key of ['1', '2', ',', '5', '0'] as const) text = keypadAction(text, 'USD', key).text;
    const done = keypadAction(text, 'USD', '=');
    expect(done.close).toBe(true);
    expect(parseMajor(done.text, 'USD')).toBe(1250);
  });

  it('appends, clears and backspaces what was typed', () => {
    expect(keypadPress('85', '000')).toBe('85000');
    expect(keypadPress('1', '00')).toBe('100');
    expect(keypadPress('85000', '+')).toBe('85000+');
    expect(keypadPress('85000', '⌫')).toBe('8500');
    expect(keypadPress('85000', 'C')).toBe('');
    // ⌫ on an empty row stays empty rather than going negative.
    expect(keypadPress('', '⌫')).toBe('');
  });

  it('ignores 00 and 000 on an empty or nought figure, and a nought typed on a lone nought (review, 2 Dec 2026)', () => {
    for (const zeros of ['00', '000'] as const) {
      expect(keypadPress('', zeros)).toBe('');
      expect(keypadPress('0', zeros)).toBe('0');
      expect(keypadPress('5+', zeros)).toBe('5+');
      expect(keypadPress('5+0', zeros)).toBe('5+0');
      expect(keypadPress('5×', zeros)).toBe('5×');
    }
    expect(keypadPress('0', '0')).toBe('0');
    expect(keypadPress('5+0', '0')).toBe('5+0');
    expect(keypadPress('10', '0')).toBe('100');
    expect(keypadPress('10', '000')).toBe('10000');
  });

  it('types after a decimal comma only as many zeros as the field has decimals left', () => {
    expect(keypadPress('1,', '00', 2)).toBe('1,00');
    expect(keypadPress('1,', '000', 2)).toBe('1,00');
    expect(keypadPress('1,5', '00', 2)).toBe('1,50');
    expect(keypadPress('1,5', '000', 2)).toBe('1,50');
    expect(keypadPress('1,50', '00', 2)).toBe('1,50');
    expect(keypadPress('1,', '00', 0)).toBe('1,');
    expect(keypadPress('2+1,5', '00', 2)).toBe('2+1,50');
    // The keypadAction decides the decimals: cents for USD, two on a fractional IDR field, none otherwise.
    expect(keypadAction('1,', 'USD', '000').text).toBe('1,00');
    expect(keypadAction('1,5', 'IDR', '000', false, 'up').text).toBe('1,50');
    expect(keypadAction('1,50', 'IDR', '00', false, 'down').text).toBe('1,50');
    expect(keypadAction('1,', 'JPY', '00').text).toBe('1,');
  });

  it('never grows a figure past fifteen digits, so no figure crashes the screen reading it', () => {
    const fifteen = '1'.repeat(15);
    expect(keypadPress(fifteen, '5')).toBe(fifteen);
    expect(keypadPress(fifteen, '000')).toBe(fifteen);
    expect(keypadPress(`${fifteen}+12`, '5')).toBe(`${fifteen}+125`);
    expect(keypadPress('1'.repeat(14), '5')).toBe(`${'1'.repeat(14)}5`);
    let text = '';
    for (let i = 0; i < 400; i += 1) text = keypadPress(text, '9');
    expect(text).toHaveLength(15);
    expect(() => evaluateAmount(`${text}×${text}`, 'IDR')).not.toThrow();
  });

  it('types % only after a digit, once, and closes the figure it ends', () => {
    expect(keypadPress('200000−10', '%')).toBe('200000−10%');
    expect(keypadPress('200000−10%', '%')).toBe('200000−10%');
    expect(keypadPress('200000−', '%')).toBe('200000−');
    expect(keypadPress('', '%')).toBe('');
    // Nothing more goes into a percentage; an operator starts the next figure, and ⌫ takes the % off.
    expect(keypadPress('200000−10%', '5')).toBe('200000−10%');
    expect(keypadPress('200000−10%', ',')).toBe('200000−10%');
    expect(keypadPress('200000−10%', '000')).toBe('200000−10%');
    expect(keypadPress('200000−10%', '+')).toBe('200000−10%+');
    expect(keypadPress('200000−10%', '⌫')).toBe('200000−10');
  });

  it('+/− puts the refund minus in front of the figure and takes it off again, only where a refund may be typed', () => {
    expect(keypadAction('450000', 'IDR', '±', true)).toEqual({ text: '−450000', close: false });
    expect(keypadAction('−450000', 'IDR', '±', true)).toEqual({ text: '450000', close: false });
    // A figure = wrote back as a refund carries an ASCII minus: the key takes that off too.
    expect(keypadAction('-450000', 'IDR', '±', true)).toEqual({ text: '450000', close: false });
    expect(keypadAction('', 'IDR', '±', true)).toEqual({ text: '−', close: false });
    // Where no refund may be typed — a split, a bill shared with people, a capture under review — it does nothing.
    expect(keypadAction('450000', 'IDR', '±', false)).toEqual({ text: '450000', close: false });
    // And = reads the toggled figure as money back.
    expect(keypadAction('−450000', 'IDR', '=', true)).toEqual({ text: '-450000', close: true });
  });

  it('= works a percentage out the iPhone calculator way, in the currency typed in', () => {
    expect(keypadAction('200000−10%', 'IDR', '=')).toEqual({ text: '180000', close: true });
    expect(keypadAction('100000+10%', 'IDR', '=')).toEqual({ text: '110000', close: true });
    expect(keypadAction('200000×10%', 'IDR', '=')).toEqual({ text: '20000', close: true });
    expect(keypadAction('19,99+15%', 'USD', '=')).toEqual({ text: '22.99', close: true });
    // A share that leaves a fraction is rounded once to the rupiah: 12.345 − 10% = 11.110,5, so 11.111.
    expect(keypadAction('12345−10%', 'IDR', '=')).toEqual({ text: '11111', close: true });
    // On the field that takes cents, typed cents keep the exact figure for the save to round: 12.500,30 + 10%.
    expect(keypadAction('12500,30+10%', 'IDR', '=', false, 'up')).toEqual({ text: '13750.33', close: true });
  });

  it('= writes the figure the rest of the app would read, in the currency it was typed in', () => {
    // The only phone path for money. When DONE re-implemented this instead of calling it, `minor * 100` and
    // `minorToMajorString(minor, 'IDR')` both survived the whole suite.
    expect(amountAfterDone('85000+15000', 'IDR')).toEqual({ text: '100000', close: true });
    expect(amountAfterDone('10.50', 'USD')).toEqual({ text: '10.50', close: true });
    expect(amountAfterDone('10.50×3', 'USD')).toEqual({ text: '31.50', close: true });
    // Not IDR by accident: the same text settles differently in a currency with decimals and one without.
    expect(amountAfterDone('120.000', 'IDR')).toEqual({ text: '120000', close: true });
    expect(amountAfterDone('120.000', 'KWD')).toEqual({ text: '120.000', close: true });
  });

  it('closes on a figure already in its final form, and stays open on one it cannot read', () => {
    // `close` is not `amountAfterEnter`'s `submit`: '100000' has nothing left to work out, and = must still
    // put the keypad away rather than sit there doing nothing.
    expect(amountAfterDone('100000', 'IDR')).toEqual({ text: '100000', close: true });
    expect(amountAfterDone('85000+', 'IDR')).toEqual({ text: '85000+', close: false });
    expect(amountAfterDone('', 'IDR')).toEqual({ text: '', close: false });
  });

  it('routes every key, = included, through one decision the dock only has to obey', () => {
    // `Keypad.tsx` holds no arithmetic: it calls this. A key that decided anything for itself would be a
    // second money path, and the second money path is the one no test walks.
    expect(keypadAction('85', 'IDR', '000')).toEqual({ text: '85000', close: false });
    expect(keypadAction('85000', 'IDR', '−')).toEqual({ text: '85000−', close: false });
    expect(keypadAction('85000', 'IDR', 'C')).toEqual({ text: '', close: false });
    expect(keypadAction('85000', 'IDR', '%')).toEqual({ text: '85000%', close: false });
    expect(keypadAction('85000+15000', 'IDR', '=')).toEqual({ text: '100000', close: true });
    expect(keypadAction('10.50×3', 'USD', '=')).toEqual({ text: '31.50', close: true });
    expect(keypadAction('85000+', 'IDR', '=')).toEqual({ text: '85000+', close: false });
  });
});

describe('which currency each money field is read in', () => {
  it('reads the typed figure in the flag’s currency and the charged figure in the account’s', () => {
    // The 100x class, one layer over the arithmetic: `settledAmount` made the *reading* single, and this makes
    // the *units* single. The field, the keypad and the label all take one record, so no two readers of one
    // figure can disagree about its scale — CNY has two decimals and IDR none, so a swap here is a 100x error.
    const fields = amountFields(foreign, accounts, 'IDR');
    expect(fields.amount).toEqual({ which: 'amount', label: 'Amount', value: '120', currency: 'CNY' });
    // The charged figure is the one that posts, so it is the one that takes cents on a whole-unit currency.
    expect(fields.charged).toEqual({ which: 'charged', label: 'Charged in IDR', value: '272400', currency: 'IDR', fractional: 'up' });
    // And what each field says it is worth is what the kit's one reader makes of it, at that scale.
    expect(evaluateAmount(fields.amount.value, fields.amount.currency)).toBe(12_000);
    expect(evaluateAmount(fields.charged!.value, fields.charged!.currency)).toBe(272_400);
  });

  it('offers no charged field when the figure is typed in the account’s own currency', () => {
    expect(amountFields(draft, accounts, 'IDR')).toEqual({ amount: { which: 'amount', label: 'Amount', value: '120000', currency: 'IDR', fractional: 'up' }, charged: null });
    // A USD account typed in USD: still one field, and still read in USD rather than in the workspace's base.
    expect(amountFields({ ...draft, moneyId: 'acct-usd', currency: 'USD', amount: '10.50' }, accounts, 'IDR').amount.currency).toBe('USD');
  });

  it('falls back to the workspace’s own currency before an account is chosen', () => {
    // Never empty: `parseMajor` needs a currency to know the scale, and '' is not one.
    expect(amountFields({ ...emptyForm('ws-1'), amount: '12' }, accounts, 'KWD').amount.currency).toBe('KWD');
  });
});

describe('what the charged row opens with', () => {
  it('converts the typed figure at the day’s rate into the account’s own currency', () => {
    // 120 CNY at 2.270 IDR per CNY. IDR has no decimals and CNY has two, so this is the exponent shift too.
    expect(estimatedCharge({ amount: '120', currency: 'CNY', accountCurrency: 'IDR', rate: 2270 })).toBe('272400');
    // The other direction, where the account has the decimals: 272.400 IDR at 1/2270 is ¥120,00.
    expect(estimatedCharge({ amount: '272400', currency: 'IDR', accountCurrency: 'CNY', rate: 1 / 2270 })).toBe('120.00');
    // An expression in the amount row is read the same way the row itself reads it.
    expect(estimatedCharge({ amount: '100+20', currency: 'CNY', accountCurrency: 'IDR', rate: 2270 })).toBe('272400');
  });

  it('offers nothing rather than a guess', () => {
    expect(estimatedCharge({ amount: '120', currency: 'CNY', accountCurrency: 'IDR', rate: null })).toBeNull();
    expect(estimatedCharge({ amount: '', currency: 'CNY', accountCurrency: 'IDR', rate: 2270 })).toBeNull();
    expect(estimatedCharge({ amount: '120+', currency: 'CNY', accountCurrency: 'IDR', rate: 2270 })).toBeNull();
    // Same currency on both sides: there is no charged row to fill.
    expect(estimatedCharge({ amount: '120', currency: 'IDR', accountCurrency: 'IDR', rate: 1 })).toBeNull();
  });
});

describe('the rate the charged row suggests', () => {
  it('reads a rate against the base currency the right way round', () => {
    // 2.270 IDR per 1 CNY — not 1/2270, which would suggest the account was charged 0,05 rupiah.
    expect(suggestedRate({ rates: { CNY: 2270 }, from: 'CNY', to: 'IDR', base: 'IDR' })).toBe(2270);
  });

  it('crosses a pair that never touches the base', () => {
    expect(suggestedRate({ rates: { USD: 16_000, CNY: 2000 }, from: 'USD', to: 'CNY', base: 'IDR' })).toBe(8);
  });

  it('gives nothing rather than a guess when a leg is unknown', () => {
    expect(suggestedRate({ rates: { USD: 16_000 }, from: 'USD', to: 'CNY', base: 'IDR' })).toBeNull();
    expect(suggestedRate({ rates: {}, from: 'IDR', to: 'IDR', base: 'IDR' })).toBe(1);
  });
});

describe('the \u2248 in front of the charged figure', () => {
  it('marks a figure this form worked out, and not one the user wrote', () => {
    expect(chargedIsEstimate({ value: '272400', touched: false })).toBe(true);
    expect(chargedIsEstimate({ value: '275000', touched: true })).toBe(false);
  });

  it('marks nothing at all while the row is empty', () => {
    // There is no guess to qualify, and an \u2248 in front of a blank row reads as "about nothing".
    expect(chargedIsEstimate({ value: '', touched: false })).toBe(false);
    expect(chargedIsEstimate({ value: '   ', touched: false })).toBe(false);
  });

  it('is the mark for exactly the rows `prefilledCharge` still writes into', () => {
    // The two read one record between them. A row the pre-fill will overwrite is by definition still a guess,
    // and a row it has let go of is by definition the user's: the mark can never contradict the figure.
    const estimate = '272400';
    expect(prefilledCharge({ estimate, charged: '', touched: false })).toBe(estimate);
    expect(chargedIsEstimate({ value: estimate, touched: false })).toBe(true);
    expect(prefilledCharge({ estimate, charged: '275000', touched: true })).toBeNull();
    expect(chargedIsEstimate({ value: '275000', touched: true })).toBe(false);
  });
});

describe('the currency sheet', () => {
  it('puts the paying account first, then the workspace, then what was used lately', () => {
    expect(recentCurrencies({ accountCurrency: 'CNY', baseCurrency: 'IDR', stored: ['USD', 'SGD', 'JPY', 'THB'] })).toEqual(['CNY', 'IDR', 'USD', 'SGD', 'JPY']);
  });

  it('never repeats one and survives an account with no currency', () => {
    expect(recentCurrencies({ accountCurrency: '', baseCurrency: 'IDR', stored: ['IDR', 'USD'] })).toEqual(['IDR', 'USD']);
  });

  it('drops a code no longer in the list', () => {
    expect(recentCurrencies({ accountCurrency: 'IDR', baseCurrency: 'IDR', stored: ['XXX', 'USD'] })).toEqual(['IDR', 'USD']);
  });
});

/**
 * The shares the With sheet shows and the shares `formToPost` posts, proved to be the same arithmetic.
 *
 * Every figure here is uneven and most of them are in USD. An even division cannot tell a floored share from a
 * halving and so cannot exercise the remainder rule at all; and IDR has exponent 0, so an IDR-only fixture reads
 * the same whether the currency was honoured or ignored. This path was pinned in IDR alone once already.
 */
describe('withShares', () => {
  /**
   * US$100.03 on the USD account: uneven in a currency with two decimal places, and uneven the one way that
   * separates floor from round. 10001/4 is 2500.25, which floors and rounds to the same 2500 — so the fixture
   * this replaces survived a `Math.round` put where `Math.floor` is. 10003/4 is 2500.75: floored it is 2500
   * each and the odd 3 cents come back to you; rounded it would be 2501 each and the shares would come to
   * more than the bill.
   */
  const usd: FormDraft = { ...draft, moneyId: 'acct-usd', currency: 'USD', amount: '100.03' };
  const people = (...names: string[]) => names.map((name) => ({ debtAccountId: '', name, amount: '' }));

  it('divides a bill that does not divide evenly, and leaves the odd units with you', () => {
    const bill = billMinor({ ...usd, withEqually: true, with: people('Andi', 'Budi', 'Citra') }, accounts);
    expect(bill).toBe(10_003);
    const shared = withShares({ ...usd, withEqually: true, with: people('Andi', 'Budi', 'Citra') }, 'USD', bill!, { lenient: true });
    // floor(10003/4) = 2500 each — 2501 if it were rounded — and the odd 3 cents stay with you.
    expect(shared.each).toEqual([2500, 2500, 2500]);
    expect(shared.ownShareMinor).toBe(2503);
    // And the whole point of the rule: the four shares are the bill again, to the cent.
    expect(shared.each.reduce((sum, share) => sum + share, 0) + shared.ownShareMinor!).toBe(10_003);
  });

  it('leaves you what is left when a share is typed, rather than half of anything', () => {
    const typed = { ...usd, with: [{ debtAccountId: '', name: 'Andi', amount: '33.34' }] };
    const shown = withShares(typed, 'USD', 10_003, { lenient: true });
    // US$33.34 is 3334 cents, not 33 and not 3334 rupiah: the figure is read in the currency it was typed in.
    expect(shown.each).toEqual([3334]);
    // 6669, never 5001: what is left of the bill, not half of it.
    expect(shown.ownShareMinor).toBe(6669);
  });

  it('reads a half-typed share as nothing for the card, and refuses it at the save', () => {
    const halfTyped = { ...usd, with: [{ debtAccountId: '', name: 'Andi', amount: '' }] };
    // The card is read while the row is still being typed into, so nothing owed yet is nothing owed.
    expect(withShares(halfTyped, 'USD', 10_003, { lenient: true })).toMatchObject({ each: [0], ownShareMinor: 10_003 });
    // The save is the opposite bargain: a share of zero must never post as somebody owing nothing. An empty
    // box never reaches `positive`'s own "greater than zero", and `parseMajor` has no words for it either —
    // it answers `Invalid amount: ""`, the kit talking to itself. So the empty case says which box and what
    // to do about it, naming the share rather than the string that was not in it.
    expect(() => withShares(halfTyped, 'USD', 10_003, { lenient: false })).toThrow('Share 1 is empty — type a figure');
  });

  it('says so rather than showing a share below zero when the shares come to more than the bill', () => {
    const tooMuch = { ...usd, with: [{ debtAccountId: '', name: 'Andi', amount: '120' }] };
    expect(withShares(tooMuch, 'USD', 10_003, { lenient: true }).ownShareMinor).toBeNull();
    expect(() => withShares(tooMuch, 'USD', 10_003, { lenient: false })).toThrow('Their shares come to more than the bill');
  });

  it('is the same arithmetic the save posts, to the cent', () => {
    const shared = { ...usd, withEqually: true, with: people('Andi', 'Budi', 'Citra') };
    const shown = withShares(shared, 'USD', 10_003, { lenient: true });
    expect(formToPost(shared, accounts)).toMatchObject({
      kind: 'split',
      input: { totalMinor: 10_003, ownShareMinor: shown.ownShareMinor, shares: shown.each.map((amountMinor) => ({ amountMinor })) },
    });
  });

  it('divides the figure the save divides: a split by category is its rows, a foreign purchase is what was charged', () => {
    // The amount row is never the bill when the rows are: 40.50 + 44.50 in USD, not the empty amount field.
    const bySplit = { ...usd, amount: '', splits: [{ categoryId: 'cat-restaurants', amount: '40.50' }, { categoryId: 'cat-restaurants', amount: '44.50' }] };
    expect(billMinor(bySplit, accounts)).toBe(8500);
    // 120 CNY charged to the IDR account as 272.400: the bill is what the account paid, not what was typed.
    expect(billMinor(foreign, accounts)).toBe(272_400);
  });
});

describe('the charged row while it still belongs to the estimate', () => {
  /** How a person enters ¥120: three separate amounts, each a whole figure the moment it is on screen. */
  const typeDigitByDigit = (digits: string, rate: number | null) => {
    let charged = '';
    for (let i = 1; i <= digits.length; i += 1) {
      const estimate = estimatedCharge({ amount: digits.slice(0, i), currency: 'CNY', accountCurrency: 'IDR', rate });
      charged = prefilledCharge({ estimate, charged, touched: false }) ?? charged;
    }
    return charged;
  };

  it('tracks the amount through every keystroke, not only the first', () => {
    // Rp 272.400 — the conversion of ¥120. **Not Rp 2.270**, which is the rate for ¥1: the row used to lock
    // onto the first keystroke, because "the row is empty" was read as "the user has not touched it" and the
    // first digit is what stops it being empty. That figure is the one that posts.
    expect(typeDigitByDigit('120', 2270)).toBe('272400');
    // And it is the same figure a paste of the whole amount gives, which is all `fill()` ever exercised.
    expect(estimatedCharge({ amount: '120', currency: 'CNY', accountCurrency: 'IDR', rate: 2270 })).toBe('272400');
  });

  it('leaves the row empty while there is no rate to convert at, however much is typed', () => {
    expect(typeDigitByDigit('120', null)).toBe('');
  });

  it('is the user’s from the moment they write in it — or clear it', () => {
    // A figure the bank really took overrules the estimate, and a later keystroke in the amount cannot undo that.
    expect(prefilledCharge({ estimate: '272400', charged: '270000', touched: true })).toBeNull();
    // Cleared on purpose stays cleared: an empty row that is the user's is not an empty row that is free.
    expect(prefilledCharge({ estimate: '272400', charged: '', touched: true })).toBeNull();
  });

  it('follows the amount down to nothing as well as up, and then stops', () => {
    // The amount was deleted, so the conversion of it has no business still sitting in the row that posts.
    expect(prefilledCharge({ estimate: null, charged: '272400', touched: false })).toBe('');
    // Already right: nothing to write, so the effect settles in one pass rather than re-filling for ever.
    expect(prefilledCharge({ estimate: '272400', charged: '272400', touched: false })).toBeNull();
    expect(prefilledCharge({ estimate: null, charged: '', touched: false })).toBeNull();
  });
});

describe('what a shared bill and a tagged transfer carry', () => {
  /** A ¥120 dinner on the IDR credit card, charged as Rp 272.400, with Andi on it for half. */
  const sharedForeign: FormDraft = {
    ...foreign,
    moneyId: 'acct-card',
    cardId: 'card-8802',
    with: [{ debtAccountId: '', name: 'Andi', amount: '136200' }],
  };

  it('keeps the card a shared bill was paid on', () => {
    // §2: "Choosing it never changes the account or card." Without this the row prints no digits and the
    // receipt's "Paid with" names the bare account, so the points for the dinner belong to no card at all.
    expect(formToPost(sharedForeign, accounts)).toMatchObject({ kind: 'split', input: { cardId: 'card-8802' } });
    // A bill paid from a bank account has no card to name, exactly as a plain expense has none.
    expect(formToPost({ ...sharedForeign, moneyId: 'acct-bank' }, accounts)).toMatchObject({ kind: 'split', input: { cardId: null } });
  });

  it('keeps the original currency pair on a shared bill', () => {
    // The same pair `amounts()` worked out for the plain expense, off the same fields: ¥120 charged as Rp 272.400.
    expect(formToPost(sharedForeign, accounts)).toMatchObject({
      kind: 'split',
      input: { totalMinor: 272_400, originalCurrency: 'CNY', originalAmountMinor: 12_000 },
    });
    // A bill in the account's own currency has no original pair, and does not invent one.
    expect(formToPost({ ...sharedForeign, currency: 'IDR', amount: '272400', chargedAmount: '' }, accounts)).toMatchObject({
      kind: 'split',
      input: { originalCurrency: null, originalAmountMinor: null },
    });
  });

  it('carries the Received amount of a cross-currency transfer tagged to a goal', () => {
    // §2's "To · For goal · Received amount", all three at once. US$100,03 — an odd number of cents, so a
    // figure read at the wrong scale or rounded the wrong way cannot pass for the right one.
    const crossing: FormDraft = { ...transfer, moneyId: 'acct-bank', toId: 'acct-usd', amount: '1600000', toAmount: '100.03', goalId: 'goal-1' };
    expect(formToPost(crossing, accounts)).toMatchObject({
      kind: 'transfer-goal',
      input: { amountMinor: 1_600_000, toAmountMinor: 10_003, fromAccountId: 'acct-bank', toAccountId: 'acct-usd', goalId: 'goal-1' },
    });
    // Same currency on both sides: there is no second figure, and the screen draws no row for one.
    expect(formToPost({ ...transfer, moneyId: 'acct-bank', goalId: 'goal-1' }, accounts)).toMatchObject({
      kind: 'transfer-goal',
      input: { toAmountMinor: null },
    });
  });
});

describe('a transaction reopened for correction', () => {
  /*
   * The only hardcoded country currency left in the transaction kit, and it was wrong as well as parochial.
   * `formFromTransaction` wrote the figure with `minorToMajorString(amountMinor, settled || 'IDR')`, and its
   * own `?? ''` admitted the paying account can be absent from `accounts` — on a USD-base workspace the figure
   * was then written at IDR's exponent 0 and read back by the field at USD's exponent 2. US$85,00 is 8500
   * minor; at IDR's exponent that is the string "8500", which this app's own formatting reads as eight
   * thousand five hundred dollars. The entry knows what it posted in, so the entry is asked.
   */
  it('reads a figure at the exponent its own line posted in, never at a country\u2019s', () => {
    const abroad = view({
      entries: [
        { accountId: 'acct-elsewhere', accountKind: 'asset', accountName: 'A card nobody listed', amountMinor: -8_500, amountBaseMinor: -8_500, currency: 'USD' },
        spent('cat-restaurants', 8_500, 'USD'),
      ] as TransactionView['entries'],
    });
    // `acct-elsewhere` is deliberately not in `accounts`, which is the case the fallback exists for.
    expect(accounts.some((a) => a.id === 'acct-elsewhere')).toBe(false);
    expect(formFromTransaction(abroad, accounts, 'ws-1')).toMatchObject({ currency: 'USD', amount: '85.00' });
    // And with the account present it is the account's own currency, exactly as before.
    const known = view({ entries: [paid(-8_500, 'IDR'), spent('cat-restaurants', 8_500)] as TransactionView['entries'] });
    expect(formFromTransaction(known, accounts, 'ws-1')).toMatchObject({ currency: 'IDR', amount: '8500' });
  });

  it('opens with the pictures it already has, so the Photos row does not say None', () => {
    const dinner = view({ entries: [paid(-120_000), spent('cat-restaurants', 120_000)] as TransactionView['entries'] });
    expect(formFromTransaction(dinner, accounts, 'ws-1', ['photo-1', 'photo-2']).photoIds).toEqual(['photo-1', 'photo-2']);
    // A transaction with no pictures opens with none, and a caller that knows of none says so by saying nothing.
    expect(formFromTransaction(dinner, accounts, 'ws-1').photoIds).toEqual([]);
  });
});

/**
 * The sixth broken combination: **Transfer + the currency flag**.
 *
 * Proven in the built app before it was fixed. Transfer → From = BCA Tahapan (IDR) → tap the flag → USD →
 * type `100`. The card drew "Charged in IDR = 1600000" and "≈ 16.000 per 1 USD"; Save raised no error; Jago
 * received **Rp 100**. The transfer branch read the typed figure in the account's own currency, as it always
 * had, and `draft.currency` and `draft.chargedAmount` were read nowhere on that path.
 *
 * Nothing saw it because no transfer draft in this file ever set `currency`. Every draft below does.
 *
 * The property that matters is not "which branch runs" but **what the screen shows is what the save posts**:
 * the figure drawn in the row, read in the currency the row says it is in, is the figure that moves.
 */
describe('a transfer, and the currency flag that used to be drawn over it', () => {

  /** From BCA Tahapan, with the flag left on USD by a visit to the Expense tab. */
  const flagged: FormDraft = { ...transfer, moneyId: 'acct-bank', currency: 'USD', amount: '100' };

  it('offers no currency of its own, so no row is drawn that the save cannot honour', () => {
    expect(currencyChoosable(flagged)).toBe(false);
    // The flag's own reading, and the charged row's: both are the From account's currency, so there is no
    // second figure and no rate hint. `chargedInNeeded` had no mode test at all.
    expect(typedCurrency(flagged, accounts)).toBe('IDR');
    expect(chargedInNeeded(flagged, accounts)).toBe(false);
    expect(amountFields(flagged, accounts, 'IDR').charged).toBeNull();
    expect(amountFields(flagged, accounts, 'IDR').amount.currency).toBe('IDR');
    // Off a USD account the answer is USD, not the workspace's: it is the account's currency, never a fixed one.
    expect(typedCurrency({ ...flagged, moneyId: 'acct-usd', currency: 'IDR' }, accounts)).toBe('USD');
    // And every other mode still chooses freely — this removes a row from Transfer, not from the app.
    expect(currencyChoosable(foreign)).toBe(true);
    expect(chargedInNeeded(foreign, accounts)).toBe(true);
    expect(amountFields(foreign, accounts, 'IDR').charged).toMatchObject({ currency: 'IDR', value: '272400' });
  });

  it('posts the figure the row shows, read in the currency the row shows it in', () => {
    // The whole defect in one assertion: `1600000` was on screen under "Charged in IDR" and `100` was what
    // moved. Read the row the screen drew, parse it at the scale the screen labelled it with, and it has to be
    // the figure in the posting lines — for the plain transfer and for the goal-tagged one alike.
    for (const goalId of ['', 'goal-1']) {
      const shown = amountFields({ ...flagged, goalId }, accounts, 'IDR');
      const post = formToPost({ ...flagged, goalId, chargedAmount: '1600000' }, accounts);
      const posted =
        post.kind === 'transfer-goal'
          ? post.input.amountMinor
          : post.kind === 'post'
            ? -post.input.lines.find((line) => line.amountMinor < 0)!.amountMinor
            : NaN;
      expect(posted).toBe(parseMajor(shown.amount.value, shown.amount.currency));
      expect(posted).toBe(100);
    }
  });

  it('records no original pair on a transfer, because there is no merchant to have charged one', () => {
    const post = formToPost({ ...flagged, chargedAmount: '1600000' }, accounts);
    expect(post).toMatchObject({ kind: 'post', input: { originalCurrency: null, originalAmountMinor: null } });
    // Both legs in the From account's currency, and the charged row is read by nobody.
    expect(post.kind === 'post' && post.input.lines.every((line) => line.currency === 'IDR')).toBe(true);
  });

  it('still crosses currencies the way §3.5 says it does — through the To account and Received amount', () => {
    // Removing the flag takes nothing away: a cross-currency transfer is still expressible, and still exact.
    const crossing: FormDraft = { ...transfer, moneyId: 'acct-bank', toId: 'acct-usd', amount: '1600000', toAmount: '100.03', currency: 'USD' };
    const post = formToPost(crossing, withExchange);
    expect(post.kind).toBe('post');
    expect(post.kind === 'post' && post.input.lines.find((line) => line.accountId === 'acct-bank')?.amountMinor).toBe(-1_600_000);
    expect(post.kind === 'post' && post.input.lines.find((line) => line.accountId === 'acct-usd')?.amountMinor).toBe(10_003);
  });
});

/**
 * The figure a sheet totals is the figure Save takes.
 *
 * Every screen that reads money accepts arithmetic — the amount row evaluates on blur and on Enter, the keypad
 * computes it, the Split sheet added the rows up and printed "Total Rp 95.000", the With sheet divided by it.
 * `positive()` did not: it went straight to `parseMajor`, which cannot read `50000+10000`, so Save refused the
 * very figure the screen had just shown with `Invalid amount: "50000+10000"`. One reader now, for both.
 */
describe('arithmetic typed into a figure the save reads', () => {
  it('saves a split whose rows were typed as sums, at the total the sheet printed', () => {
    const split: FormDraft = { ...draft, amount: '', splits: [{ categoryId: 'cat-restaurants', amount: '50000+10000' }, { categoryId: 'cat-restaurants', amount: '35000' }] };
    // What the sheet said: the running total, through `evaluateAmount`.
    expect(splitTotalMinor(split.splits, 'IDR')).toBe(95_000);
    // What Save does with it. These were two different arithmetics; the second one threw.
    const post = formToPost(split, accounts);
    expect(post).toMatchObject({ kind: 'post' });
    expect(post.kind === 'post' && post.input.lines.find((line) => line.accountId === 'acct-bank')?.amountMinor).toBe(-95_000);
  });

  it('saves what each person owes when it was typed as a sum, at the share the card showed', () => {
    const shared: FormDraft = { ...draft, amount: '400000', with: [{ debtAccountId: '', name: 'Andi', amount: '100000+50000' }] };
    // The card: "1 person · They owe you Rp 150.000".
    expect(withShares(shared, 'IDR', 400_000, { lenient: true })).toMatchObject({ each: [150_000], ownShareMinor: 250_000 });
    // And Save, which used to throw `Invalid amount: "100000+50000"` on the very same rows.
    expect(formToPost(shared, accounts)).toMatchObject({
      kind: 'split',
      input: { totalMinor: 400_000, ownShareMinor: 250_000, shares: [{ person: { name: 'Andi', currency: 'IDR' }, amountMinor: 150_000 }] },
    });
  });

  it('saves an amount left as an expression by a dock closed without DONE', () => {
    // The dock can be shut from the backdrop, from Escape, or by tapping the Amount row again, and none of
    // those evaluates on the way out — where the desktop field's blur would have. Save reads it either way now.
    expect(formToPost({ ...draft, amount: '250000+150000' }, accounts)).toMatchObject({
      kind: 'post',
      input: { lines: [{ accountId: 'cat-restaurants', amountMinor: 400_000, currency: 'IDR' }, { accountId: 'acct-bank', amountMinor: -400_000, currency: 'IDR' }] },
    });
    // A transfer's Received amount is read by the same function, so it accepts the same arithmetic.
    expect(formToPost({ ...transfer, moneyId: 'acct-bank', toId: 'acct-usd', amount: '1600000', toAmount: '100+0.03' }, withExchange)).toMatchObject({
      kind: 'post',
      input: { lines: expect.arrayContaining([{ accountId: 'acct-usd', amountMinor: 10_003, currency: 'USD' }]) },
    });
  });

  it('still refuses what cannot be read, in the words that say why', () => {
    // No message is lost by evaluating first: `parseMajor` is still asked for the words when it has them.
    // The empty box is the one case it has none for — `Invalid amount: ""` reached the user verbatim — so
    // that one is worded here, naming the row it is about.
    expect(() => formToPost({ ...draft, amount: '' }, accounts)).toThrow('Amount is empty — type a figure');
    expect(() => formToPost({ ...draft, amount: '   ' }, accounts)).toThrow('Amount is empty — type a figure');
    expect(() => formToPost({ ...transfer, moneyId: 'acct-bank', toId: 'acct-usd', amount: '1600000', toAmount: '' }, withExchange)).toThrow(
      'Received amount is empty — type a figure',
    );
    expect(() => formToPost({ ...draft, amount: '0' }, accounts)).toThrow('Amount must be greater than zero');
    // A minus first is a refund on an expense (see "a refund typed with a minus"); anywhere else it is still refused.
    expect(() => formToPost({ ...draft, mode: 'income', amount: '-5000' }, accounts)).toThrow('Amount must be greater than zero');
    // A decimal figure on a zero-exponent account, where cents have no place, says where they go. (The charged row of
    // a foreign purchase is the figure that posts, so it takes them: see "cents typed on a whole-unit currency".)
    expect(() => formToPost({ ...transfer, moneyId: 'acct-bank', amount: '1600000.50' }, accounts)).toThrow(DECIMALS_REFUSAL);
  });
});

/**
 * The currency a figure posts in, asked once — `MoreDetails` used to work it out again for itself.
 *
 * Every base currency below is deliberately **not** the expected answer wherever an account is chosen: a
 * workspace whose base is the account's own currency cannot tell "the account's" from "the workspace's", and
 * an example that cannot tell the two apart is an example that would pass either way.
 */
describe('which currency the extras read a figure in', () => {
  it('is the paying account’s own, whatever the flag says', () => {
    // An IDR account in a USD-base workspace: the split rows and the shares are read in IDR, what posts.
    expect(postingCurrency(draft, accounts, 'USD')).toBe('IDR');
    // And with the flag on CNY it is still IDR — the charged row is the one that posts, not the typed one.
    expect(postingCurrency(foreign, accounts, 'USD')).toBe('IDR');
    // The other way round, so the answer turns on the account rather than on IDR being the answer.
    expect(postingCurrency({ ...draft, moneyId: 'acct-usd', currency: '' }, accounts, 'IDR')).toBe('USD');
  });

  it('is the workspace’s own until an account is chosen, so a total is never written bare', () => {
    // No account yet: "Total US$0,00" rather than "Total 0". Save still refuses it with "Choose an account".
    expect(postingCurrency(emptyForm('ws-1'), accounts, 'USD')).toBe('USD');
    expect(postingCurrency(emptyForm('ws-1'), accounts, 'JPY')).toBe('JPY');
  });
});

describe('the second figure of a transfer', () => {
  const pockets = [
    { id: 'usd', name: 'Valas · USD', kind: 'asset', subtype: 'savings', currency: 'USD', parentId: 'valas' },
    { id: 'sgd', name: 'Valas · SGD', kind: 'asset', subtype: 'savings', currency: 'SGD', parentId: 'valas' },
    { id: 'kwd', name: 'Valas · KWD', kind: 'asset', subtype: 'savings', currency: 'KWD', parentId: 'valas' },
    { id: 'idr', name: 'Valas · IDR', kind: 'asset', subtype: 'savings', currency: 'IDR', parentId: 'valas' },
    { id: 'fx', name: 'Currency exchange', kind: 'equity', subtype: 'equity', currency: null, systemKey: 'currency_exchange', parentId: null },
  ] as AccountRow[];
  const move: FormDraft = { ...emptyForm('ws-1'), mode: 'transfer', moneyId: 'usd', toId: 'sgd', amount: '500', toAmount: '638', occurredOn: '2026-09-21' };

  it('is read in the To account’s currency, and only when the two differ', () => {
    expect(receivedField(move, pockets)).toEqual({ which: 'received', label: 'Received amount (SGD)', value: '638', currency: 'SGD' });
    expect(receivedField({ ...move, toId: 'usd', moneyId: 'usd' }, pockets)).toBeNull();
    expect(receivedField({ ...move, mode: 'expense' }, pockets)).toBeNull();
  });

  it('is the figure the posting moves — at KWD’s three decimals, not the From account’s two', () => {
    // `1.5` tells all three apart: KWD 1.500 minor, USD (the From pocket) 150, IDR refuses it. (`1.500` would not:
    // parseMajor reads it as 1500 minor in KWD and in IDR alike.)
    const post = formToPost({ ...move, toId: 'kwd', toAmount: '1.5' }, pockets);
    if (post.kind !== 'post') throw new Error('expected a plain posting');
    const into = post.input.lines.find((line) => line.accountId === 'kwd')!;
    const field = receivedField({ ...move, toId: 'kwd', toAmount: '1.5' }, pockets)!;
    expect(into).toMatchObject({ currency: field.currency, amountMinor: evaluateAmount(field.value, field.currency) });
    expect(into.amountMinor).toBe(1_500);
  });

  it('agrees with the posting at every keystroke', () => {
    const typing = (text: string) => [...text].map((_, i) => text.slice(0, i + 1));
    for (const out of typing('100.50')) {
      for (const into of typing('1.630.000')) {
        const draft = { ...move, toId: 'idr', amount: out, toAmount: into };
        const leaves = amountFields(draft, pockets, 'IDR').amount;
        const arrives = receivedField(draft, pockets)!;
        const outMinor = evaluateAmount(leaves.value, leaves.currency);
        const intoMinor = evaluateAmount(arrives.value, arrives.currency);
        if (outMinor === null || intoMinor === null) {
          expect(() => formToPost(draft, pockets)).toThrow();
          continue;
        }
        const post = formToPost(draft, pockets);
        if (post.kind !== 'post') throw new Error('expected a plain posting');
        expect(post.input.lines.find((line) => line.accountId === 'usd')).toMatchObject({ currency: 'USD', amountMinor: -outMinor });
        expect(post.input.lines.find((line) => line.accountId === 'idr')).toMatchObject({ currency: 'IDR', amountMinor: intoMinor });
      }
    }
  });
});

/**
 * The word on the control that folds §4's rows away.
 *
 * It is one word either way — the control says what a tap will *do*, not what is on screen — and it is now plain
 * text rather than a white pill, which makes the word the only thing telling the two states apart. A control whose
 * only signal is its label is a control whose label has to be right.
 */
describe('the details toggle', () => {
  it('offers the rows when they are away, and offers to put them away when they are there', () => {
    expect(detailsToggleLabel(false)).toBe('Add more details');
    expect(detailsToggleLabel(true)).toBe('Fewer details');
  });
});

describe('currencyShown', () => {
  it('names no currency on a blank row with no flag picked', () => {
    expect(currencyShown({ ...draft, amount: '', currency: '' })).toBe(false);
    expect(currencyShown({ ...draft, amount: '  ', currency: '' })).toBe(false);
  });
  it('names it once a figure is typed, or once the flag is picked', () => {
    expect(currencyShown({ ...draft, amount: '5', currency: '' })).toBe(true);
    expect(currencyShown({ ...draft, amount: '', currency: 'USD' })).toBe(true);
  });
});

describe('a transaction as the start of a new one', () => {
  const full = view({
    description: 'Warung Steak',
    occurredOn: '2026-08-03',
    eventId: 'ev-1',
    channel: 'offline',
    mcc: '5812',
    cardId: 'card-1',
    excluded: true,
    entries: [paid(-400_000), spent('cat-restaurants', 400_000)] as TransactionView['entries'],
  });

  it('keeps every entry field, the same date and the event, and is an add rather than an edit', () => {
    const form = duplicateDraft(full, accounts, 'ws-1');
    expect(form).toMatchObject({
      mode: 'expense',
      moneyId: 'acct-card',
      cardId: 'card-1',
      categoryId: 'cat-restaurants',
      amount: '400000',
      currency: 'IDR',
      description: 'Warung Steak',
      occurredOn: '2026-08-03',
      eventId: 'ev-1',
      channel: 'offline',
      mcc: '5812',
      excluded: true,
      editing: false,
      photoIds: [],
      bookId: 'ws-1',
    });
  });

  it('never carries pictures', () => {
    const form = duplicateDraft(full, accounts);
    expect(form.photoIds).toEqual([]);
  });

  it('keeps splits', () => {
    const form = duplicateDraft(splitPurchase, accounts);
    expect(form.splits).toEqual([
      { categoryId: 'cat-restaurants', amount: '250000' },
      { categoryId: 'cat-groceries', amount: '150000' },
    ]);
    expect(form.editing).toBe(false);
  });

  it('keeps a foreign purchase on its currency but not its charge, so the day\'s estimate follows the new amount', () => {
    const form = duplicateDraft(foreignPurchase, accounts);
    expect(form).toMatchObject({ currency: 'CNY', amount: '120.00', chargedAmount: '' });
    // The row starts as the estimate's (AmountRow reads a non-empty charge as the user's own): retyping re-estimates.
    let charged = form.chargedAmount;
    const typeAmount = (amount: string) => {
      const estimate = estimatedCharge({ amount, currency: 'CNY', accountCurrency: 'IDR', rate: 2270 });
      charged = prefilledCharge({ estimate, charged, touched: form.chargedAmount.trim() !== '' }) ?? charged;
    };
    typeAmount('120');
    expect(charged).toBe('272400');
    typeAmount('200');
    expect(charged).toBe('454000');
  });

  it('does not inherit the set-aside link', () => {
    expect(duplicateDraft(view({ ...full, goalId: 'goal-1' } as Partial<TransactionView>), accounts).goalId).toBe('');
  });

  it('keeps a transfer between its two accounts', () => {
    expect(duplicateDraft(transferTx, accounts)).toMatchObject({ mode: 'transfer', moneyId: 'acct-card', toId: 'acct-bank', amount: '500000' });
  });

  it('posts as a plain new transaction', () => {
    expect(formToPost(duplicateDraft(full, accounts), accounts)).toMatchObject({ kind: 'post', input: { eventId: 'ev-1', occurredOn: '2026-08-03' } });
  });

  describe('canDuplicate', () => {
    const known = new Set(['acct-bank', 'acct-card', 'cat-restaurants']);
    const ctx = { known, payer: null, memberTransfer: false };

    it('is offered for what is posted and editable, never for a deleted row', () => {
      expect(canDuplicate(full, ctx)).toBe(true);
      expect(canDuplicate(view({ ...full, status: 'void' }), ctx)).toBe(false);
    });

    it('is refused for a purchase another member paid, however that is known', () => {
      // Against their placeholder: the money account is not one this device lists.
      expect(canDuplicate(full, { ...ctx, known: new Set(['acct-bank']) })).toBe(false);
      // By the payers query: someone else's.
      expect(canDuplicate(full, { ...ctx, payer: { mine: false } })).toBe(false);
      expect(canDuplicate(full, { ...ctx, payer: { mine: true } })).toBe(true);
    });

    it('is refused for a transfer with a partner', () => {
      expect(canDuplicate(transferTx, ctx)).toBe(true);
      expect(canDuplicate(transferTx, { ...ctx, memberTransfer: true })).toBe(false);
    });

    it('waits for the accounts rather than guessing', () => {
      expect(canDuplicate(full, { ...ctx, known: new Set() })).toBe(false);
    });
  });
});

describe('saving now and choosing the category later', () => {
  const later = { ...draft, categoryId: '' };

  it('lets an expense or an income go without a category, filed under the kind’s Uncategorised', () => {
    expect(categoryLater(later)).toBe('expense');
    expect(categoryLater({ ...later, mode: 'income' })).toBe('income');
    const post = formToPost(withCategoryLater(later, 'cat-later'), accounts);
    expect(post.kind === 'post' && post.input.lines).toEqual(expenseLines({ categoryAccountId: 'cat-later', paymentAccountId: 'acct-bank', amountMinor: 120_000, currency: 'IDR' }));
  });

  it('asks nothing of a draft that already has its category', () => {
    expect(categoryLater(draft)).toBeNull();
    expect(withCategoryLater(draft, 'cat-later')).toBe(draft);
  });

  it('still wants a category on every split line, on a shared bill, and is no answer for a transfer', () => {
    const split = { ...later, amount: '', splits: [{ categoryId: '', amount: '120000' }] };
    expect(categoryLater(split)).toBeNull();
    expect(() => formToPost(withCategoryLater(split, 'cat-later'), accounts)).toThrow('Choose a category for split 1');
    const shared = { ...later, with: [{ debtAccountId: '', name: 'Andi', amount: '' }], withEqually: true };
    expect(categoryLater(shared)).toBeNull();
    expect(() => formToPost(withCategoryLater(shared, 'cat-later'), accounts)).toThrow('Choose a category');
    expect(categoryLater({ ...transfer, moneyId: 'acct-bank' })).toBeNull();
  });

  it('is still refused without a category when nothing answers for later', () => {
    expect(() => formToPost(later, accounts)).toThrow('Choose a category');
  });
});

describe('a refund typed with a minus', () => {
  // The car rental: rent and deposit went on the card; the deposit came back less the toll.
  const refund: FormDraft = { ...draft, moneyId: 'acct-card', amount: '-450000', description: 'Deposit back' };

  it('is an expense whose figure starts with a minus', () => {
    expect(isRefund(refund)).toBe(true);
    expect(isRefund({ ...refund, amount: '−450000' })).toBe(true);
    expect(isRefund(draft)).toBe(false);
    expect(isRefund({ ...refund, mode: 'income' })).toBe(false);
  });

  it('posts the reverse of the purchase: the card is owed less and the category takes it back', () => {
    const post = formToPost(refund, accounts);
    expect(post.kind === 'post' && post.input.lines).toEqual(refundLines({ categoryAccountId: 'cat-restaurants', paymentAccountId: 'acct-card', amountMinor: 450_000, currency: 'IDR' }));
  });

  it('works out an expression after the minus, on the keypad and on Save', () => {
    expect(keypadAction('−500000+50000', 'IDR', '=', true)).toEqual({ text: '-450000', close: true });
    // Without a refund allowed — income, transfer, a split line — = leaves it as typed, as before.
    expect(keypadAction('−500000+50000', 'IDR', '=')).toEqual({ text: '−500000+50000', close: false });
    const post = formToPost({ ...refund, amount: '−500000+50000' }, accounts);
    expect(post.kind === 'post' && post.input.lines[0]).toEqual({ accountId: 'acct-card', amountMinor: 450_000, currency: 'IDR' });
    expect(amountFace('-450000', 'IDR', true)).toBe('−450.000');
  });

  it('is refused in Income, on split lines and on a shared bill', () => {
    expect(() => formToPost({ ...refund, mode: 'income' }, accounts)).toThrow('Amount must be greater than zero');
    expect(() => formToPost({ ...refund, amount: '', splits: [{ categoryId: 'cat-restaurants', amount: '-450000' }] }, accounts)).toThrow('Split 1 amount must be greater than zero');
    expect(() => formToPost({ ...refund, splits: [{ categoryId: 'cat-restaurants', amount: '450000' }] }, accounts)).toThrow('A refund goes back under one category');
    expect(() => formToPost({ ...refund, with: [{ debtAccountId: '', name: 'Andi', amount: '' }], withEqually: true }, accounts)).toThrow('A refund cannot be shared');
  });

  it('reopens with the minus in place, in Expense, and saves as a purchase once the minus is gone', () => {
    const back = view({ entries: [paid(450_000), spent('cat-restaurants', -450_000)] as TransactionView['entries'] });
    const reopened = formFromTransaction(back, accounts, 'ws-1');
    expect(reopened).toMatchObject({ mode: 'expense', amount: '-450000', categoryId: 'cat-restaurants', moneyId: 'acct-card' });
    expect(isRefund(reopened)).toBe(true);
    const purchase = formToPost({ ...reopened, amount: '450000' }, accounts);
    expect(purchase.kind === 'post' && purchase.input.lines).toEqual(expenseLines({ categoryAccountId: 'cat-restaurants', paymentAccountId: 'acct-card', amountMinor: 450_000, currency: 'IDR' }));
  });

  it('keeps a foreign refund’s original figure positive, with the sign on the lines', () => {
    const abroad: FormDraft = { ...refund, moneyId: 'acct-bank', currency: 'CNY', amount: '-120', chargedAmount: '272400' };
    const post = formToPost(abroad, accounts);
    expect(post.kind === 'post' && post.input).toMatchObject({ originalCurrency: 'CNY', originalAmountMinor: 12_000 });
    expect(post.kind === 'post' && post.input.lines).toEqual(refundLines({ categoryAccountId: 'cat-restaurants', paymentAccountId: 'acct-bank', amountMinor: 272_400, currency: 'IDR' }));
    const reopened = formFromTransaction(view({ originalCurrency: 'CNY', originalAmountMinor: 12_000, entries: [{ ...paid(272_400), accountId: 'acct-bank' }, spent('cat-restaurants', -272_400)] as TransactionView['entries'] }), accounts, 'ws-1');
    expect(reopened).toMatchObject({ currency: 'CNY', amount: '-120.00', chargedAmount: '272400' });
  });
});

describe('Category filled from the note’s history', () => {
  const empty = { ...draft, categoryId: '' };

  it('fills an empty category nobody chose', () => {
    expect(categoryFromNote(empty, 'cat-cafe', null)).toBe('cat-cafe');
    expect(categoryFromNote({ ...empty, mode: 'income' }, 'cat-salary', null)).toBe('cat-salary');
    // No match: Category stays empty, so the row still offers Choose later.
    expect(categoryFromNote(empty, null, null)).toBeNull();
  });

  it('never replaces a category picked by hand, or one the form opened with', () => {
    expect(categoryFromNote({ ...empty, categoryId: 'cat-restaurants' }, 'cat-cafe', 'hand')).toBeNull();
    expect(categoryFromNote({ ...empty, categoryId: 'cat-restaurants' }, 'cat-cafe', null)).toBeNull();
    expect(categoryFromNote({ ...empty, categoryId: 'cat-restaurants' }, null, 'hand')).toBeNull();
  });

  it('follows the note while the category is only its own guess', () => {
    const filled = { ...empty, categoryId: 'cat-cafe' };
    expect(categoryFromNote(filled, 'cat-cafe', 'auto')).toBeNull();
    expect(categoryFromNote(filled, 'cat-restaurants', 'auto')).toBe('cat-restaurants');
    // A note that no longer matches anything takes its own guess back.
    expect(categoryFromNote(filled, null, 'auto')).toBe('');
  });

  it('never guesses on a form opened on something that exists: an edit, a duplicate, a capture under review', () => {
    // A capture with no category yet, opened for review: prefilled, so the note's history leaves Category alone.
    const capture = { ...empty, description: 'Kopi Kenangan' };
    expect(categoryFromNote(capture, 'cat-cafe', initialCategorySource(true))).toBeNull();
    expect(categoryFromNote(capture, 'cat-cafe', initialCategorySource(false))).toBe('cat-cafe');
  });

  it('guesses nothing for a transfer or a split', () => {
    expect(categoryFromNote({ ...transfer, moneyId: 'acct-bank' }, 'cat-cafe', null)).toBeNull();
    expect(categoryFromNote({ ...empty, splits: [{ categoryId: '', amount: '1' }] }, 'cat-cafe', null)).toBeNull();
  });

  describe("recording into an event that draws on a set", () => {
    // The set's own Flooring & Tiles fits; the monthly Groceries the weekly shop went under does not.
    const fits = (id: string) => id === 'cat-tiles';

    it('does not fill an empty category with one the set would not offer', () => {
      expect(categoryFromNote(empty, 'cat-groceries', null, fits)).toBeNull();
      expect(categoryFromNote(empty, 'cat-tiles', null, fits)).toBe('cat-tiles');
    });

    it('takes back its own earlier guess when the next one is outside the set, as it does when nothing matches', () => {
      expect(categoryFromNote({ ...empty, categoryId: 'cat-tiles' }, 'cat-groceries', 'auto', fits)).toBe('');
    });

    it('still never touches a category picked by hand, in the set or out of it', () => {
      expect(categoryFromNote({ ...empty, categoryId: 'cat-groceries' }, null, 'hand', fits)).toBeNull();
      expect(categoryFromNote({ ...empty, categoryId: 'cat-groceries' }, 'cat-tiles', 'hand', fits)).toBeNull();
    });
  });
});

describe('the Event row changing under a category', () => {
  const fits = (id: string) => id === 'cat-tiles';

  it('empties only a guessed category the event’s set does not offer', () => {
    expect(autoCategoryOutOfSet('cat-groceries', 'auto', fits)).toBe(true);
    expect(autoCategoryOutOfSet('cat-tiles', 'auto', fits)).toBe(false);
  });

  it('never empties a category picked by hand or one the form opened with, nor an empty row', () => {
    expect(autoCategoryOutOfSet('cat-groceries', 'hand', fits)).toBe(false);
    expect(autoCategoryOutOfSet('cat-groceries', null, fits)).toBe(false);
    expect(autoCategoryOutOfSet('', 'auto', fits)).toBe(false);
  });

  it('empties nothing when the event draws on no set', () => {
    expect(autoCategoryOutOfSet('cat-groceries', 'auto', () => true)).toBe(false);
  });
});

describe('re-filing from the row’s circle', () => {
  const salaryCat = { id: 'cat-salary', name: 'Salary', kind: 'income', subtype: 'category', currency: null } as AccountRow;
  const laterIn = { id: 'cat-later-in', name: 'Uncategorised', kind: 'income', subtype: 'category', currency: null, systemKey: 'income.uncategorised' } as AccountRow;
  const more = [...accounts, salaryCat, laterIn];

  it('swaps only the category of a refund: it stays money back', () => {
    const back = view({ entries: [paid(450_000), spent('cat-restaurants', -450_000)] as TransactionView['entries'] });
    expect(canRefile(back)).toBe(true);
    const post = refiledPost(back, more, 'cat-groceries', 'ws-1');
    expect(post.kind === 'post' && post.input.lines).toEqual(refundLines({ categoryAccountId: 'cat-groceries', paymentAccountId: 'acct-card', amountMinor: 450_000, currency: 'IDR' }));
  });

  it('keeps a foreign purchase’s original pair, its card and its MCC', () => {
    const abroad = { ...foreignPurchase, mcc: '5812', cardId: 'card-1' } as TransactionView;
    expect(canRefile(abroad)).toBe(true);
    const post = refiledPost(abroad, more, 'cat-groceries', 'ws-1');
    expect(post.kind === 'post' && post.input).toMatchObject({ originalCurrency: 'CNY', originalAmountMinor: 12_000, mcc: '5812', cardId: 'card-1' });
    expect(post.kind === 'post' && post.input.lines).toEqual(expenseLines({ categoryAccountId: 'cat-groceries', paymentAccountId: 'acct-card', amountMinor: 272_400, currency: 'IDR' }));
  });

  it('files income waiting under Uncategorised as Salary', () => {
    const paidBack = view({
      entries: [
        { accountId: 'acct-bank', accountKind: 'asset', accountName: 'BCA Tahapan', amountMinor: 70_000, amountBaseMinor: 70_000, currency: 'IDR' },
        { accountId: 'cat-later-in', accountKind: 'income', accountName: 'Uncategorised', amountMinor: -70_000, amountBaseMinor: -70_000, currency: 'IDR' },
      ] as TransactionView['entries'],
    });
    expect(canRefile(paidBack)).toBe(true);
    const post = refiledPost(paidBack, more, 'cat-salary', 'ws-1');
    expect(post.kind === 'post' && post.input.lines).toEqual(incomeLines({ incomeAccountId: 'cat-salary', depositAccountId: 'acct-bank', amountMinor: 70_000, currency: 'IDR' }));
  });

  it('is not offered for a split, a transfer or anything not posted', () => {
    expect(canRefile(splitPurchase)).toBe(false);
    expect(canRefile(transferTx)).toBe(false);
    expect(canRefile({ ...plainExpense, status: 'void' } as TransactionView)).toBe(false);
  });
});

/*
 * Decimals on a currency with no minor unit (spec 2026-10-14). The single amount of an expense, a refund or an income
 * takes up to two decimals: it posts rounded — up for money out, down for money in — with the exact figure beside it.
 * Every other money field stays whole, and says so in words.
 */
describe('cents typed on a whole-unit currency', () => {
  const posted = (form: FormDraft) => {
    const post = formToPost(form, accounts);
    if (post.kind !== 'post') throw new Error(`expected a post, got ${post.kind}`);
    return post.input;
  };
  const debit = (input: ReturnType<typeof posted>) => input.lines.filter((l) => l.amountMinor > 0).reduce((s, l) => s + l.amountMinor, 0);

  it('posts an expense rounded up, with the exact figure', () => {
    const input = posted({ ...draft, amount: '12.500,30' });
    expect(input.lines).toEqual(expenseLines({ categoryAccountId: 'cat-restaurants', paymentAccountId: 'acct-bank', amountMinor: 12_501, currency: 'IDR' }));
    expect(input.exactHundredths).toBe(1_250_030);
  });

  it('posts an income rounded down, with the exact figure', () => {
    const input = posted({ ...draft, mode: 'income', amount: '12.345,67' });
    expect(input.lines).toEqual(incomeLines({ incomeAccountId: 'cat-restaurants', depositAccountId: 'acct-bank', amountMinor: 12_345, currency: 'IDR' }));
    expect(input.exactHundredths).toBe(1_234_567);
  });

  it('posts a refund as money back rounded up, the same as the charge it returns', () => {
    const input = posted({ ...draft, amount: '-12.500,30' });
    expect(input.lines).toEqual(refundLines({ categoryAccountId: 'cat-restaurants', paymentAccountId: 'acct-bank', amountMinor: 12_501, currency: 'IDR' }));
    expect(input.exactHundredths).toBe(1_250_030);
  });

  it('adds cents up exactly before rounding once', () => {
    const input = posted({ ...draft, amount: '12.500,30+0,80' });
    expect(debit(input)).toBe(12_502);
    expect(input.exactHundredths).toBe(1_250_110);
  });

  it('leaves a whole figure, and a whole expression, exactly as before', () => {
    expect('exactHundredths' in posted(draft)).toBe(false);
    const third = posted({ ...draft, amount: '100÷3' });
    expect(debit(third)).toBe(33);
    expect('exactHundredths' in third).toBe(false);
    // Zero cents are no cents.
    expect('exactHundredths' in posted({ ...draft, amount: '12.500,00' })).toBe(false);
  });

  it('refuses cents on a split row, and on an amount spread over splits', () => {
    const split: FormDraft = { ...draft, amount: '', splits: [{ categoryId: 'cat-restaurants', amount: '100.000,50' }, { categoryId: 'cat-groceries', amount: '50000' }] };
    expect(() => formToPost(split, accounts)).toThrow(DECIMALS_REFUSAL);
    const whole = { ...split, splits: [{ categoryId: 'cat-restaurants', amount: '100000' }, { categoryId: 'cat-groceries', amount: '50000' }] };
    expect(() => formToPost({ ...whole, amount: '150.000,50' }, accounts)).toThrow(DECIMALS_REFUSAL);
  });

  it('says so on the Split sheet while a row holds cents, before Save is reached', () => {
    expect(splitCentsRefusal([{ categoryId: 'cat-restaurants', amount: '100.000,50' }, { categoryId: '', amount: '' }], 'IDR')).toBe(DECIMALS_REFUSAL);
    expect(splitCentsRefusal([{ categoryId: 'cat-restaurants', amount: '100.000' }, { categoryId: '', amount: '5' }], 'IDR')).toBeNull();
    // A currency with cents of its own takes them on a split as it always did.
    expect(splitCentsRefusal([{ categoryId: 'cat-restaurants', amount: '10,50' }], 'USD')).toBeNull();
  });

  it('refuses cents on a transfer, its received figure and a shared bill', () => {
    expect(() => formToPost({ ...transfer, moneyId: 'acct-bank', amount: '500.000,50' }, accounts)).toThrow(DECIMALS_REFUSAL);
    expect(() => formToPost({ ...transfer, moneyId: 'acct-usd', toId: 'acct-bank', amount: '10', toAmount: '160.000,50' }, withExchange)).toThrow(DECIMALS_REFUSAL);
    const shared: FormDraft = { ...draft, amount: '90.000,30', with: [{ debtAccountId: '', name: 'Andi', amount: '' }], withEqually: true };
    expect(() => formToPost(shared, accounts)).toThrow(DECIMALS_REFUSAL);
  });

  it('puts the cents of a foreign purchase on the amount charged, and keeps the typed figure to its own rules', () => {
    const input = posted({ ...foreign, chargedAmount: '272.400,30' });
    expect(debit(input)).toBe(272_401);
    expect(input.exactHundredths).toBe(27_240_030);
    expect(input).toMatchObject({ originalCurrency: 'CNY', originalAmountMinor: 12_000 });
    // JPY has no minor unit either, but the typed foreign figure is not the one that posts: it stays whole.
    expect(() => formToPost({ ...foreign, currency: 'JPY', amount: '1.000,50' }, accounts)).toThrow(/JPY allows 0 decimal places/);
  });

  it('says an income whose cents round down to nothing must be greater than zero', () => {
    expect(() => formToPost({ ...draft, mode: 'income', amount: '0,50' }, accounts)).toThrow('Amount must be greater than zero');
  });

  it('never gives a currency with cents an exact figure', () => {
    const input = posted({ ...draft, moneyId: 'acct-usd', currency: 'USD', amount: '10,50' });
    expect(debit(input)).toBe(1_050);
    expect('exactHundredths' in input).toBe(false);
  });

  describe('a decimal purchase reopened', () => {
    const decimal = view({ exactHundredths: 1_250_030, entries: [paid(-12_501), spent('cat-restaurants', 12_501)] as TransactionView['entries'] });

    it('shows the whole figure that posted, never the cents', () => {
      expect(formFromTransaction(decimal, accounts).amount).toBe('12501');
    });

    it('keeps the exact figure when the amount is left alone', () => {
      const input = posted({ ...formFromTransaction(decimal, accounts), description: 'Note only' });
      // Left out, so the ledger carries the stored figure.
      expect('exactHundredths' in input).toBe(false);
      expect(debit(input)).toBe(12_501);
    });

    it('replaces it with the new figure when the amount is retyped with cents', () => {
      expect(posted({ ...formFromTransaction(decimal, accounts), amount: '13.000,50' }).exactHundredths).toBe(1_300_050);
    });

    it('clears it when the amount is retyped to another whole figure', () => {
      expect(posted({ ...formFromTransaction(decimal, accounts), amount: '13000' })).toMatchObject({ exactHundredths: null });
      expect(posted({ ...formFromTransaction(decimal, accounts), amount: '12.502' })).toMatchObject({ exactHundredths: null });
    });

    it('keeps it when the same amount is written another way, since the amount has not changed', () => {
      expect('exactHundredths' in posted({ ...formFromTransaction(decimal, accounts), amount: '12.501' })).toBe(false);
      expect('exactHundredths' in posted({ ...formFromTransaction(decimal, accounts), amount: '12500+1' })).toBe(false);
    });

    it('keeps it through a visit to the Transfer tab and back, which blanks the flag but not the money', () => {
      const opened = formFromTransaction(decimal, accounts);
      // What `chooseMode` does: Transfer offers no flag, so the currency and the charged row are blanked.
      const there: FormDraft = { ...opened, mode: 'transfer', currency: '', chargedAmount: '', splits: [], categoryId: '' };
      const back: FormDraft = { ...there, mode: 'expense', categoryId: 'cat-restaurants' };
      expect('exactHundredths' in posted(back)).toBe(false);
      // A Duplicate taken there and back still copies the figure with its amount.
      const copy = duplicateDraft(decimal, accounts);
      expect(posted({ ...copy, currency: '', chargedAmount: '' }).exactHundredths).toBe(1_250_030);
    });

    it('clears a foreign purchase’s figure when it moves to an account in another whole-unit currency', () => {
      const withYen = [...accounts, { id: 'acct-jpy', name: 'Suica', kind: 'asset', subtype: 'cash', currency: 'JPY' }] as AccountRow[];
      const abroad = view({
        exactHundredths: 27_240_030,
        originalCurrency: 'CNY',
        originalAmountMinor: 12_000,
        entries: [paid(-272_401), spent('cat-restaurants', 272_401)] as TransactionView['entries'],
      });
      const opened = formFromTransaction(abroad, withYen);
      expect('exactHundredths' in posted({ ...opened, description: 'Note only' })).toBe(false);
      const moved = formToPost({ ...opened, moneyId: 'acct-jpy' }, withYen);
      expect(moved.kind).toBe('post');
      expect(moved.input).toMatchObject({ exactHundredths: null });
    });

    it('clears it when the transaction becomes an income, a split or a transfer', () => {
      const opened = formFromTransaction(decimal, accounts);
      expect(posted({ ...opened, mode: 'income' })).toMatchObject({ exactHundredths: null });
      const split = { ...opened, splits: [{ categoryId: 'cat-restaurants', amount: '10000' }, { categoryId: 'cat-groceries', amount: '2501' }] };
      expect(posted(split)).toMatchObject({ exactHundredths: null });
      expect(posted({ ...opened, mode: 'transfer', toId: 'acct-bank' })).toMatchObject({ exactHundredths: null });
    });

    it('keeps it through a re-file from the row’s circle', () => {
      const post = refiledPost(decimal, accounts, 'cat-groceries');
      expect(post.kind).toBe('post');
      expect('exactHundredths' in (post.input as object)).toBe(false);
    });

    it('is copied by Duplicate with its amount, and recomputed when the amount is retyped', () => {
      const copy = duplicateDraft(decimal, accounts);
      expect(copy.amount).toBe('12501');
      expect(posted(copy).exactHundredths).toBe(1_250_030);
      expect('exactHundredths' in posted({ ...copy, amount: '20000' })).toBe(false);
      expect(posted({ ...copy, amount: '20.000,25' }).exactHundredths).toBe(2_000_025);
    });

    it('keeps an income’s figure through Duplicate, rounded down as it posted', () => {
      const income = view({
        exactHundredths: 1_234_567,
        entries: [{ ...paid(12_345), accountId: 'acct-bank', accountKind: 'asset' }, { ...spent('cat-salary', -12_345), accountKind: 'income' }] as TransactionView['entries'],
      });
      const input = posted(duplicateDraft(income, accounts));
      expect(debit(input)).toBe(12_345);
      expect(input.exactHundredths).toBe(1_234_567);
    });
  });

  describe('which fields take cents', () => {
    it('lets the single amount of an expense, a refund and an income take them, each rounded its own way', () => {
      expect(amountFields(draft, accounts, 'IDR').amount.fractional).toBe('up');
      expect(amountFields({ ...draft, amount: '-5000' }, accounts, 'IDR').amount.fractional).toBe('up');
      expect(amountFields({ ...draft, mode: 'income' }, accounts, 'IDR').amount.fractional).toBe('down');
    });

    it('keeps a transfer, a split, a shared bill and a currency with cents whole', () => {
      expect(amountFields({ ...transfer, moneyId: 'acct-bank' }, accounts, 'IDR').amount.fractional).toBeUndefined();
      expect(amountFields({ ...draft, splits: [{ categoryId: 'cat-restaurants', amount: '' }] }, accounts, 'IDR').amount.fractional).toBeUndefined();
      expect(amountFields({ ...draft, with: [{ debtAccountId: '', name: 'Andi', amount: '' }] }, accounts, 'IDR').amount.fractional).toBeUndefined();
      expect(amountFields({ ...draft, moneyId: 'acct-usd', currency: 'USD' }, accounts, 'IDR').amount.fractional).toBeUndefined();
    });

    it('moves the allowance to the amount charged on a foreign purchase', () => {
      const fields = amountFields(foreign, accounts, 'IDR');
      expect(fields.amount.fractional).toBeUndefined();
      expect(fields.charged!.fractional).toBe('up');
    });
  });

  describe('typing cents', () => {
    it('makes the dock’s comma live only where the field takes cents', () => {
      const comma = (currency: string, fractional?: 'up' | 'down') => keypadKeys(currency, 'zeros', fractional).find((k) => k.key === ',')!.off;
      expect(comma('IDR', 'up')).toBe(false);
      expect(comma('IDR', 'down')).toBe(false);
      expect(comma('IDR')).toBe(true);
      expect(keypadKeys('USD', 'zeros', 'up')).toEqual(keypadKeys('USD', 'zeros'));
    });

    it('keeps the cents through = and shows them while the form is open', () => {
      let text = '';
      for (const key of ['1', '2', '5', '0', '0', ',', '3', '0'] as const) text = keypadAction(text, 'IDR', key, false, 'up').text;
      expect(text).toBe('12500,30');
      const done = keypadAction(text, 'IDR', '=', false, 'up');
      expect(done).toEqual({ text: '12500.30', close: true });
      expect(amountFace(done.text, 'IDR', false, 'up')).toBe('12.500,30');
      // The settled text reads back to itself, so = twice changes nothing.
      expect(amountAfterDone(done.text, 'IDR', false, 'up')).toEqual({ text: '12500.30', close: true });
    });

    it('works an expression with cents out exactly, and a refund keeps its minus', () => {
      expect(amountAfterEnter('12.500,30+0,80', 'IDR', false, 'up')).toEqual({ text: '12501.10', submit: false });
      expect(amountAfterDone('-12.500,30', 'IDR', true, 'up')).toEqual({ text: '-12500.30', close: true });
      expect(amountFace('-12500.30', 'IDR', true, 'up')).toBe('−12.500,30');
    });

    it('settles a whole figure as before, and leaves cents alone where the field takes none', () => {
      expect(amountAfterDone('85000+15000', 'IDR', false, 'up')).toEqual({ text: '100000', close: true });
      expect(amountAfterDone('12500,30', 'IDR')).toEqual({ text: '12500,30', close: false });
    });
  });
});

describe('a split part left out of reports, or Not counted (0090)', () => {
  // Invented: Rp 4.500.000 on the card; restaurants and groceries in the open workspace, office supplies in Business.
  const bookOf = (categoryId: string) => (({ 'cat-restaurants': 'personal', 'cat-groceries': 'personal', 'cat-office': 'business' }) as Record<string, string>)[categoryId] ?? null;
  const rows = [
    { categoryId: 'cat-restaurants', amount: '300000' },
    { categoryId: 'cat-office', amount: '4000000' },
    { categoryId: 'cat-groceries', amount: '200000' },
  ];
  const splitDraft = (splits: FormDraft['splits']): FormDraft => ({ ...emptyForm('ws-1'), moneyId: 'acct-card', currency: 'IDR', splits });

  it('switches one row on its own: two rows of one workspace are two switches, and a Not counted row has none', () => {
    const off = withPartExcluded(rows, 0, true);
    // Restaurants and groceries are both Personal, yet only the first row is out.
    expect(bookOf(rows[0]!.categoryId)).toBe(bookOf(rows[2]!.categoryId));
    expect(off.map((row) => row.excluded ?? false)).toEqual([true, false, false]);
    expect(withPartExcluded(off, 2, true).map((row) => row.excluded ?? false)).toEqual([true, false, true]);
    expect(withPartExcluded(off, 0, false).map((row) => row.excluded ?? false)).toEqual([false, false, false]);
    const withNotCounted = [...rows, { categoryId: NOT_COUNTED, amount: '0' }];
    expect(withPartExcluded(withNotCounted, 3, true)[3]!.excluded).toBeUndefined();
  });

  it('a row given another category keeps its own switch; moved to Not counted it drops it', () => {
    const off = withPartExcluded(rows, 1, true);
    expect(withSplitCategory(off, 1, 'cat-groceries')[1]).toEqual({ categoryId: 'cat-groceries', amount: '4000000', excluded: true });
    expect(withSplitCategory(off, 0, 'cat-office')[0]).toEqual({ categoryId: 'cat-office', amount: '300000' });
    expect(withSplitCategory(off, 1, NOT_COUNTED)[1]).toEqual({ categoryId: NOT_COUNTED, amount: '4000000' });
  });

  it('posts two excluded lines of one workspace each by its category, and one alone leaves the other out of the list', () => {
    expect(excludedPartsOf(withPartExcluded(rows, 0, true))).toEqual(['cat-restaurants']);
    expect(excludedPartsOf(withPartExcluded(withPartExcluded(rows, 0, true), 2, true))).toEqual(['cat-restaurants', 'cat-groceries']);
  });

  it('posts each excluded line by its category, the purchase’s own flag off', () => {
    const post = formToPost(splitDraft(withPartExcluded(rows, 1, true)), accounts);
    expect(post).toMatchObject({ kind: 'post', input: { excludedFromReport: false, excludedParts: ['cat-office'], acrossBooks: true } });
    expect(excludedPartsOf(rows)).toEqual([]);
  });

  it('posts a Not counted row as a line on the Not counted account, the card charged the whole', () => {
    const post = formToPost(splitDraft([{ categoryId: 'cat-office', amount: '4000000' }, { categoryId: NOT_COUNTED, amount: '500000' }]), accounts);
    expect(post).toMatchObject({
      kind: 'post',
      input: {
        lines: splitExpenseLines({
          paymentAccountId: 'acct-card',
          currency: 'IDR',
          splits: [
            { categoryAccountId: 'cat-office', amountMinor: 4_000_000 },
            { categoryAccountId: NOT_COUNTED, amountMinor: 500_000 },
          ],
        }),
      },
    });
    expect(() => formToPost(splitDraft([{ categoryId: NOT_COUNTED, amount: '4500000' }]), accounts)).toThrow(NOT_COUNTED_ALONE);
  });

  it('a purchase that is not split posts its own flag and names no part', () => {
    expect(formToPost({ ...draft, excluded: true }, accounts)).toMatchObject({ input: { excludedFromReport: true, excludedParts: null } });
  });

  it('reopens a split with its excluded part and its Not counted part, and saves them again', () => {
    const tx = view({
      splitBooks: [
        { id: 'personal', name: 'Personal', kind: 'personal' },
        { id: 'business', name: 'Business', kind: 'business', excluded: true },
      ],
      entries: [
        paid(-4_500_000),
        { ...spent('cat-restaurants', 300_000), bookId: 'personal' },
        { ...spent('cat-office', 3_700_000), bookId: 'business' },
        { accountId: 'eq-nc', accountKind: 'equity', accountName: 'Not counted', accountSystemKey: 'not_counted', amountMinor: 500_000, amountBaseMinor: 500_000, currency: 'IDR' },
      ] as TransactionView['entries'],
    });
    const form = formFromTransaction(tx, accounts);
    expect(form.splits).toEqual([
      { categoryId: 'cat-restaurants', amount: '300000' },
      { categoryId: 'cat-office', amount: '3700000', excluded: true },
      { categoryId: NOT_COUNTED, amount: '500000' },
    ]);
    expect(form.excluded).toBe(false);
    expect(formToPost(form, accounts)).toMatchObject({ input: { excludedFromReport: false, excludedParts: ['cat-office'] } });
  });

  it('one category and a Not counted part reopen as a split, the purchase’s flag the part’s', () => {
    const tx = view({
      excluded: true,
      entries: [
        paid(-4_500_000),
        spent('cat-office', 4_000_000),
        { accountId: 'eq-nc', accountKind: 'equity', accountName: 'Not counted', accountSystemKey: 'not_counted', amountMinor: 500_000, amountBaseMinor: 500_000, currency: 'IDR' },
      ] as TransactionView['entries'],
    });
    expect(formFromTransaction(tx, accounts).splits).toEqual([
      { categoryId: 'cat-office', amount: '4000000', excluded: true },
      { categoryId: NOT_COUNTED, amount: '500000' },
    ]);
  });

  it('reopens a split with one line of a workspace left out and its sibling counted', () => {
    const tx = view({
      entries: [
        paid(-500_000),
        { ...spent('cat-restaurants', 300_000), excluded: true },
        spent('cat-groceries', 200_000),
      ] as TransactionView['entries'],
    });
    expect(formFromTransaction(tx, accounts).splits).toEqual([
      { categoryId: 'cat-restaurants', amount: '300000', excluded: true },
      { categoryId: 'cat-groceries', amount: '200000' },
    ]);
  });

  it('More details’ switch on a split is read off its lines, and switches every line', () => {
    const withNotCounted = splitDraft([...rows, { categoryId: NOT_COUNTED, amount: '500000' }]);
    expect(excludedWhole(withNotCounted)).toBe(false);
    const all = withExcludedWhole(withNotCounted, true);
    expect(all.splits.map((row) => row.excluded ?? false)).toEqual([true, true, true, false]);
    expect(excludedWhole(all)).toBe(true);
    // One part switched back on its row: the whole is no longer excluded, and says so.
    expect(excludedWhole({ ...all, splits: withPartExcluded(all.splits, 1, false) })).toBe(false);
    expect(withExcludedWhole(all, false).splits.map((row) => row.excluded ?? false)).toEqual([false, false, false, false]);
    // Not split: the purchase's own flag.
    expect(excludedWhole(withExcludedWhole({ ...draft }, true))).toBe(true);
  });
});

describe('the receipt row of a move whose account keeps its balance (owner, 22 Nov 2026)', () => {
  it('names the account on the receipt, a payment or a transfer', () => {
    expect(pastMoveRow(['Bank Contoh'], true)).toEqual({ title: 'Past payment', value: 'Bank Contoh unchanged' });
    expect(pastMoveRow(['Bank Contoh', 'Dompet Baru'], false)).toEqual({ title: 'Past transfer', value: 'Balances unchanged' });
  });

  it('never says you', () => {
    for (const text of [pastMoveRow(['A'], true).title, pastMoveRow(['A'], false).value]) expect(text).not.toMatch(/\byou(r)?\b/i);
  });
});

describe('pastMarkOn: the Paid with icon’s mark, a card’s Already paid off or a money account’s Past purchase', () => {
  const base = { offered: true, touched: undefined, sameAsSaved: false, saved: undefined, openedOn: '2026-11-01', occurredOn: '2026-10-31' };
  it('is on by itself for a new purchase dated before the day the account is counted from, off on or after it', () => {
    expect(pastMarkOn(base)).toBe(true);
    expect(pastMarkOn({ ...base, occurredOn: '2026-11-01' })).toBe(false);
    expect(pastMarkOn({ ...base, occurredOn: '2026-11-20' })).toBe(false);
  });
  it('is off for an account with no opening day, and wherever the form does not offer it', () => {
    expect(pastMarkOn({ ...base, openedOn: null })).toBe(false);
    expect(pastMarkOn({ ...base, offered: false })).toBe(false);
    expect(pastMarkOn({ ...base, offered: false, touched: true })).toBe(false);
  });
  it('follows a tap either way, whatever the date', () => {
    expect(pastMarkOn({ ...base, touched: false })).toBe(false);
    expect(pastMarkOn({ ...base, occurredOn: '2026-11-20', touched: true })).toBe(true);
  });
  it('reads back a saved purchase’s own mark while its day and account stay, never the date’s', () => {
    expect(pastMarkOn({ ...base, sameAsSaved: true, saved: false })).toBe(false);
    expect(pastMarkOn({ ...base, sameAsSaved: true, saved: true, occurredOn: '2026-11-20' })).toBe(true);
    // Not read yet: off until it is.
    expect(pastMarkOn({ ...base, sameAsSaved: true, saved: undefined })).toBe(false);
    // Its day moved: the date decides again.
    expect(pastMarkOn({ ...base, sameAsSaved: false, saved: false })).toBe(true);
  });
});

describe('a leading minus left behind when a refund stops being allowed (review, 2 Dec 2026)', () => {
  const refund: FormDraft = { ...emptyForm('ws-1'), mode: 'expense', amount: '−450000', currency: 'USD', chargedAmount: '−28,50' };

  it('leaves a refund where one is allowed', () => {
    expect(withoutStrayRefund(refund)).toBe(refund);
  });

  it('takes the minus off the amount and the charged figure on Income or Transfer', () => {
    for (const mode of ['income', 'transfer'] as const) {
      expect(withoutStrayRefund({ ...refund, mode })).toMatchObject({ amount: '450000', chargedAmount: '28,50' });
    }
  });

  it('takes it off when a split or a person is added after the minus, and for an ASCII minus too', () => {
    const splits = [{ categoryId: 'c1', amount: '1' }] as unknown as FormDraft['splits'];
    expect(withoutStrayRefund({ ...refund, splits }).amount).toBe('450000');
    expect(withoutStrayRefund({ ...refund, with: [{ debtAccountId: '', name: 'Andi', amount: '' }] }).amount).toBe('450000');
    expect(withoutStrayRefund({ ...refund, mode: 'income', amount: '-450000' }).amount).toBe('450000');
    // An existing refund being edited keeps its minus even with people on it.
    const editing = { ...refund, editing: true, with: [{ debtAccountId: '', name: 'Andi', amount: '' }] } as FormDraft;
    expect(withoutStrayRefund(editing)).toBe(editing);
  });

  it('is the same draft when there is no minus', () => {
    const plain = { ...refund, mode: 'income' as const, amount: '450000', chargedAmount: '' };
    expect(withoutStrayRefund(plain)).toBe(plain);
  });
});

describe('the charged figure follows a minus taken off the amount', () => {
  it('drops its own minus', () => {
    expect(withoutRefundMinusFrom('−450000', '450000', '−28,50')).toBe('28,50');
    expect(withoutRefundMinusFrom('−450000', '−45000', '−28,50')).toBe('−28,50');
    expect(withoutRefundMinusFrom('450000', '450000', '28,50')).toBe('28,50');
  });
});
