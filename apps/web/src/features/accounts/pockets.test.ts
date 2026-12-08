import { evaluateAmount } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { formToPost } from '../transactions/tx-form';
import { SPENDABLE_KINDS, bankRateText, choosePocketCurrency, figureFace, figurePlaceholder, figureFromTyped, freeOn, freeToSpend, spendingBook, spendingPocketsOf, spendsFrom, moneySummary, moveDraft, moveMinor, MOVE_ROUNDING, moveView, nextPocketCurrency, wholeMove, parentActionKeys, parentTotal, pocketCount, pocketsOf, readPockets, swapPockets, withPockets } from './pockets';

// Ids deliberately out of order: the pockets were made in one millisecond, so only sort_order says which came first.
const accounts = [
  { id: 'v', name: 'Valas', parentId: null, kind: 'asset', subtype: 'savings', currency: 'IDR', archivedAt: null, sortOrder: 0 },
  { id: 'c-usd', name: 'Valas · USD', parentId: 'v', kind: 'asset', subtype: 'savings', currency: 'USD', archivedAt: null, sortOrder: 0 },
  { id: 'a-sgd', name: 'Valas · SGD', parentId: 'v', kind: 'asset', subtype: 'savings', currency: 'SGD', archivedAt: null, sortOrder: 1 },
  { id: 'b-idr', name: 'Valas · IDR', parentId: 'v', kind: 'asset', subtype: 'savings', currency: 'IDR', archivedAt: null, sortOrder: 2 },
  { id: 'd-jpy', name: 'Valas · JPY', parentId: 'v', kind: 'asset', subtype: 'savings', currency: 'JPY', archivedAt: '2026-01-01', sortOrder: 3 },
  { id: 'fx', name: 'Currency exchange', parentId: null, kind: 'equity', subtype: 'equity', currency: null, systemKey: 'currency_exchange', archivedAt: null, sortOrder: 0 },
] as AccountRow[];
const [, usd, sgd, idr] = accounts as [AccountRow, AccountRow, AccountRow, AccountRow];
const rates = { USD: 16_250, SGD: 12_680 };
const typing = (text: string) => [...text].map((_, i) => text.slice(0, i + 1));

describe('the pockets of an account', () => {
  it('are its open children in the order they were added', () => {
    expect(pocketsOf('v', accounts).map((a) => a.currency)).toEqual(['USD', 'SGD', 'IDR']);
  });

  it('are assets only: a non-asset row under the same parent is neither listed nor summed (P2-M3)', () => {
    const withDebt = [
      ...accounts,
      { id: 'e-loan', name: 'Valas · loan', parentId: 'v', kind: 'liability', subtype: 'loan', currency: 'IDR', archivedAt: null, sortOrder: 4 },
    ] as AccountRow[];
    expect(pocketsOf('v', withDebt).map((a) => a.id)).toEqual(['c-usd', 'a-sgd', 'b-idr']);
    const balances = { 'c-usd': 240_000, 'a-sgd': 115_000, 'b-idr': 5_400_000, 'e-loan': -1_000_000 };
    expect(parentTotal(pocketsOf('v', withDebt), balances, 'IDR', rates).totalMinor).toBe(58_982_000);
  });

  it('add up to the mockup’s total, or to none when a rate is missing', () => {
    const balances = { 'c-usd': 240_000, 'a-sgd': 115_000, 'b-idr': 5_400_000 };
    expect(parentTotal(pocketsOf('v', accounts), balances, 'IDR', rates)).toEqual({ totalMinor: 58_982_000, missing: [] });
    expect(parentTotal(pocketsOf('v', accounts), balances, 'IDR', { USD: 16_250 })).toEqual({ totalMinor: null, missing: ['SGD'] });
  });
});

describe('what is left to spend', () => {
  const spent = { totalMinor: 66_380_500, missing: [] };

  it('is spending money, less what is promised to goals, less what the debts ask for', () => {
    expect(freeToSpend(spent, { totalMinor: 30_000_000, missing: [] }, { totalMinor: 27_350_000, missing: [] })).toEqual({
      spendableMinor: 66_380_500,
      setAsideMinor: 30_000_000,
      dueMinor: 27_350_000,
      freeMinor: 9_030_500,
      missing: [],
    });
  });

  it('goes below nothing rather than stopping there: a promise can outrun the money', () => {
    expect(freeToSpend({ totalMinor: 1_000_000, missing: [] }, { totalMinor: 4_000_000, missing: [] }, { totalMinor: 0, missing: [] }).freeMinor).toBe(-3_000_000);
  });

  it('is no figure at all when a rate is missing, naming the currency instead — the parts are still handed back', () => {
    const out = freeToSpend(spent, { totalMinor: null, missing: ['USD'] }, { totalMinor: 0, missing: [] });
    expect(out.freeMinor).toBeNull();
    expect(out.missing).toEqual(['USD']);
    expect(out.spendableMinor).toBe(66_380_500);
  });

  it('names each missing currency once, sorted', () => {
    const out = freeToSpend({ totalMinor: null, missing: ['SGD'] }, { totalMinor: null, missing: ['USD', 'SGD'] }, { totalMinor: null, missing: ['USD'] });
    expect(out.missing).toEqual(['SGD', 'USD']);
  });
});

describe('free to spend on one account', () => {
  const saver = { id: 'maxi', name: 'Jenius Maxi Saver', parentId: null, kind: 'asset', subtype: 'savings', currency: 'IDR', archivedAt: null, sortOrder: 0 } as AccountRow;
  const parent = accounts[0]!;
  const balances = { 'c-usd': 240_000, 'a-sgd': 115_000, 'b-idr': 5_400_000 };

  it('is what it holds, less what goals have claimed of it — 92.460.000 with 32.000.000 promised is 60.460.000', () => {
    expect(freeOn(saver, [], { maxi: 92_460_000 }, { maxi: { setAsideMinor: 32_000_000 } }, 'IDR', rates)).toEqual({
      freeMinor: 60_460_000,
      balanceMinor: 92_460_000,
      setAsideMinor: 32_000_000,
      currency: 'IDR',
    });
  });

  it('is the balance itself when nothing is promised, so its row is drawn exactly as it was', () => {
    const read = freeOn(saver, [], { maxi: 92_460_000 }, {}, 'IDR', rates);
    expect([read.freeMinor, read.setAsideMinor]).toEqual([92_460_000, 0]);
  });

  it('takes a pocket’s promise off the parent’s whole, in the base currency the parent already reads in', () => {
    expect(freeOn(parent, pocketsOf('v', accounts), balances, { 'b-idr': { setAsideMinor: 1_000_000 } }, 'IDR', rates)).toEqual({
      freeMinor: 57_982_000,
      balanceMinor: 58_982_000,
      setAsideMinor: 1_000_000,
      currency: 'IDR',
    });
  });

  it('is no figure at all while a rate it needs is missing, rather than a partial one', () => {
    const read = freeOn(parent, pocketsOf('v', accounts), balances, {}, 'IDR', { USD: 16_250 });
    expect([read.freeMinor, read.balanceMinor]).toEqual([null, null]);
  });
});

describe('the pockets form', () => {
  it('reads each opening balance in that pocket’s own currency', () => {
    expect(
      readPockets([
        { currency: 'USD', balance: '2,400.00', rate: '' },
        { currency: 'SGD', balance: '1.150,5', rate: '12.110,5' },
        { currency: 'IDR', balance: '5.400.000', rate: '' },
        { currency: 'JPY', balance: '', rate: '' },
      ]),
    ).toEqual([
      { currency: 'USD', openingBalanceMinor: 240_000, typedRate: '' },
      { currency: 'SGD', openingBalanceMinor: 115_050, typedRate: '12.110,5' },
      { currency: 'IDR', openingBalanceMinor: 5_400_000, typedRate: '' },
      { currency: 'JPY', openingBalanceMinor: 0, typedRate: '' },
    ]);
  });

  it('refuses a figure the pocket’s currency cannot hold, rather than rounding it', () => {
    expect(() => readPockets([{ currency: 'IDR', balance: '5400000,50', rate: '' }])).toThrow();
  });

  it('swaps two pockets when one is given a currency the other holds, each balance staying with its currency', () => {
    const rows = [
      { currency: 'IDR', balance: '5.400.000', rate: '' },
      { currency: 'USD', balance: '2400.00', rate: '16250' },
      { currency: 'SGD', balance: '', rate: '' },
    ];
    expect(choosePocketCurrency(rows, 0, 'USD')).toEqual([rows[1], rows[0], rows[2]]);
    // A currency no other pocket holds is taken as it is; the typed text is kept and re-read in it.
    expect(choosePocketCurrency(rows, 2, 'JPY')).toEqual([rows[0], rows[1], { currency: 'JPY', balance: '', rate: '' }]);
  });

  it('drops a typed rate when its pocket takes a new currency: 16.250 per USD is not a rate for JPY (M2)', () => {
    const rows = [
      { currency: 'IDR', balance: '5.400.000', rate: '' },
      { currency: 'USD', balance: '2400.00', rate: '16250' },
    ];
    expect(choosePocketCurrency(rows, 1, 'JPY')).toEqual([rows[0], { currency: 'JPY', balance: '2400.00', rate: '' }]);
  });

  it('offers the first currency not yet used', () => {
    expect(nextPocketCurrency([{ currency: 'IDR', balance: '', rate: '' }])).toBe('USD');
    expect(nextPocketCurrency([{ currency: 'IDR', balance: '', rate: '' }, { currency: 'USD', balance: '', rate: '' }])).toBe('SGD');
  });
});

describe('a count of pockets', () => {
  it('is singular for one, as an account left with one open pocket shows (M3)', () => {
    expect([0, 1, 2].map(pocketCount)).toEqual(['0 pockets', '1 pocket', '2 pockets']);
  });
});

describe('moving between pockets', () => {
  const start = moveDraft('book', usd, sgd, '2026-09-21');

  it('reads Leaves in the From pocket’s currency and Arrives in the To pocket’s', () => {
    const view = moveView({ ...start, amount: '500', toAmount: '638' }, accounts, 'IDR', rates);
    expect([view.leaves.currency, view.arrives!.currency]).toEqual(['USD', 'SGD']);
    expect(view.bankRate).toBeCloseTo(1.276, 10);
    expect(view.cost).toEqual({ fromBaseMinor: 8_125_000, toBaseMinor: 8_089_840, costMinor: 35_160 });
  });

  it('shows what it posts at every keystroke of 500 and 638', () => {
    for (const out of typing('500')) {
      for (const into of typing('638')) {
        const draft = { ...start, amount: out, toAmount: into };
        const view = moveView(draft, accounts, 'IDR', rates);
        const post = formToPost(draft, accounts);
        if (post.kind !== 'post') throw new Error('expected a plain posting');
        const left = post.input.lines.find((line) => line.accountId === usd.id)!;
        const arrived = post.input.lines.find((line) => line.accountId === sgd.id)!;
        expect(left).toMatchObject({ currency: view.leaves.currency, amountMinor: -evaluateAmount(view.leaves.value, view.leaves.currency)! });
        expect(arrived).toMatchObject({ currency: view.arrives!.currency, amountMinor: evaluateAmount(view.arrives!.value, view.arrives!.currency)! });
        expect(view.cost!.fromBaseMinor - view.cost!.toBaseMinor).toBe(view.cost!.costMinor);
      }
    }
  });

  it('reads USD → IDR at each side’s own exponent, at every keystroke of 100.50 and 1.630.000', () => {
    // USD and SGD share an exponent, so the case above cannot catch a figure read in the other pocket’s currency.
    const toIdr = moveDraft('book', usd, idr, '2026-09-21');
    for (const out of typing('100.50')) {
      for (const into of typing('1.630.000')) {
        const draft = { ...toIdr, amount: out, toAmount: into };
        const view = moveView(draft, accounts, 'IDR', rates);
        // Read as the screen reads it: cents on rupiah taken and rounded (down, arriving; owner, 8 Dec 2026).
        const outMinor = moveMinor(view.leaves.value, view.leaves.currency, MOVE_ROUNDING.amount);
        const intoMinor = moveMinor(view.arrives!.value, view.arrives!.currency, MOVE_ROUNDING.toAmount);
        if (outMinor === null || intoMinor === null || intoMinor === 0) {
          if (outMinor === null || intoMinor === null) expect(view.cost).toBeNull();
          expect(() => formToPost(wholeMove(draft, accounts, 'IDR'), accounts)).toThrow();
          continue;
        }
        const post = formToPost(wholeMove(draft, accounts, 'IDR'), accounts);
        if (post.kind !== 'post') throw new Error('expected a plain posting');
        expect(post.input.lines.find((line) => line.accountId === usd.id)).toMatchObject({ currency: 'USD', amountMinor: -outMinor });
        expect(post.input.lines.find((line) => line.accountId === idr.id)).toMatchObject({ currency: 'IDR', amountMinor: intoMinor });
      }
    }
    const done = moveView({ ...toIdr, amount: '100.50', toAmount: '1.630.000' }, accounts, 'IDR', rates);
    expect(done.cost).toEqual({ fromBaseMinor: 1_633_125, toBaseMinor: 1_630_000, costMinor: 3_125 });
  });

  it('clears both figures when a pocket changes, and swaps when the other side is chosen', () => {
    const typed = { ...start, amount: '500', toAmount: '638' };
    expect(withPockets(typed, { toId: idr.id })).toMatchObject({ moneyId: usd.id, toId: idr.id, amount: '', toAmount: '' });
    expect(withPockets(typed, { moneyId: sgd.id })).toMatchObject({ moneyId: sgd.id, toId: usd.id, amount: '', toAmount: '' });
  });

  it('drops a rate typed for the old pair when a pocket changes (M4)', () => {
    const typed = { ...start, amount: '500', toAmount: '638', manualRate: '12680' };
    expect(withPockets(typed, { toId: idr.id }).manualRate).toBe('');
    expect(withPockets(typed, { moneyId: sgd.id }).manualRate).toBe('');
  });

  it('writes the bank’s rate between two foreign currencies to four places at most, trailing noughts dropped', () => {
    expect(bankRateText(1.276, 'USD', 'SGD')).toBe('1 USD = 1,276 SGD');
    expect(bankRateText(1.27604, 'USD', 'SGD')).toBe('1 USD = 1,276 SGD');
    expect(bankRateText(1.27635, 'USD', 'SGD')).toBe('1 USD = 1,2764 SGD');
    expect(bankRateText(9, 'JPY', 'KRW')).toBe('1 JPY = 9 KRW');
    // Under one, four significant figures, so a small rate is never written as nought.
    expect(bankRateText(0.0000393, 'VND', 'USD')).toBe('1 VND = 0,0000393 USD');
    expect(bankRateText(0.78367, 'SGD', 'USD')).toBe('1 SGD = 0,7837 USD');
    expect(bankRateText(null, 'USD', 'SGD')).toBe('—');
  });

  it('writes the Rate row as the receipt does when one side is the base: the foreign currency priced in the base', () => {
    const toIdr = moveDraft('book', usd, idr, '2026-09-21');
    expect(moveView({ ...toIdr, amount: '100.00', toAmount: '1630000' }, accounts, 'IDR', rates).rateText).toBe('Rp 16.300 per USD');
    const fromIdr = moveDraft('book', idr, usd, '2026-09-21');
    expect(moveView({ ...fromIdr, amount: '1630000', toAmount: '100' }, accounts, 'IDR', rates).rateText).toBe('Rp 16.300 per USD');
    expect(moveView({ ...start, amount: '500', toAmount: '638' }, accounts, 'IDR', rates).rateText).toBe('1 USD = 1,276 SGD');
    expect(moveView({ ...start, amount: '500', toAmount: '' }, accounts, 'IDR', rates).rateText).toBe('—');
  });
});

describe('a Move figure, grouped as it is typed', () => {
  /** Each key added to what the field shows, as a thumb types it: the draft's text and the field's after every key. */
  const keyed = (keys: string, currency: string) => {
    let draft = '';
    for (const key of keys) draft = figureFromTyped(figureFace(draft, currency) + key, currency, figureFace(draft, currency));
    return { draft, face: figureFace(draft, currency) };
  };

  it('shows the draft’s plain figure grouped in the app’s money format', () => {
    expect(figureFace('1000.00', 'USD')).toBe('1.000,00');
    expect(figureFace('20700000', 'IDR')).toBe('20.700.000');
    expect(figureFace('100.', 'USD')).toBe('100,');
    expect(figureFace('.5', 'USD')).toBe('0,5');
    expect(figureFace('', 'USD')).toBe('');
  });

  it('shows a light zero before anything is typed, with the currency’s own cents', () => {
    expect(figurePlaceholder('GBP')).toBe('0,00');
    expect(figurePlaceholder('IDR')).toBe('0');
    expect(figurePlaceholder('JPY')).toBe('0');
    expect(figurePlaceholder('KWD')).toBe('0,000');
  });

  it('keeps the draft in the plain form the save reads, key by key', () => {
    expect(keyed('1000', 'USD')).toEqual({ draft: '1000', face: '1.000' });
    expect(keyed('20700000', 'IDR')).toEqual({ draft: '20700000', face: '20.700.000' });
    // A dot typed is the decimal point in a currency with cents, and the field's own in one without (ruling, 1 Dec 2026).
    expect(keyed('100.50', 'USD')).toEqual({ draft: '100.50', face: '100,50' });
    expect(keyed('1.500', 'USD')).toEqual({ draft: '1.50', face: '1,50' });
    expect(keyed('250.000', 'IDR')).toEqual({ draft: '250000', face: '250.000' });
    expect(keyed('100,50', 'USD')).toEqual({ draft: '100.50', face: '100,50' });
    expect(keyed('1.630.000', 'IDR')).toEqual({ draft: '1630000', face: '1.630.000' });
    expect(keyed('1,234', 'USD')).toEqual({ draft: '1.23', face: '1,23' });
  });

  it('reads a dot between groups as a thousands mark, and a pasted figure whole', () => {
    // ⌫ on 1.000 leaves 1.00: a hundred, not one.
    expect(figureFromTyped('1.00', 'USD', '1.000')).toBe('100');
    expect(figureFromTyped('1.000,5', 'USD', '1.000,')).toBe('1000.5');
    // Pasted (or given whole): read as parseMajor reads it.
    expect(figureFromTyped('1000.00', 'USD')).toBe('1000.00');
    expect(figureFromTyped('1,500.00', 'USD', '', true)).toBe('1500.00');
    expect(figureFromTyped('20.700.000,00', 'IDR')).toBe('20700000');
    expect(figureFromTyped('007', 'IDR')).toBe('7');
    expect(figureFromTyped('', 'IDR')).toBe('');
  });

  it('posts what the field shows at every keystroke', () => {
    const toIdr = moveDraft('book', usd, idr, '2026-09-21');
    let amount = '';
    let toAmount = '';
    for (const key of '1000,50') amount = figureFromTyped(figureFace(amount, 'USD') + key, 'USD', figureFace(amount, 'USD'));
    for (const key of '16300000') toAmount = figureFromTyped(figureFace(toAmount, 'IDR') + key, 'IDR', figureFace(toAmount, 'IDR'));
    const post = formToPost({ ...toIdr, amount, toAmount }, accounts);
    if (post.kind !== 'post') throw new Error('expected a plain posting');
    expect(post.input.lines.find((line) => line.accountId === usd.id)).toMatchObject({ amountMinor: -100_050 });
    expect(post.input.lines.find((line) => line.accountId === idr.id)).toMatchObject({ amountMinor: 16_300_000 });
  });
});

describe('the Money tile', () => {
  const book = [
    ...accounts,
    { id: 'm', name: 'Dollar Saver', parentId: null, kind: 'asset', subtype: 'savings', currency: 'USD', archivedAt: null, sortOrder: 0 },
    { id: 'k', name: 'Cash', parentId: null, kind: 'asset', subtype: 'cash', currency: 'IDR', archivedAt: null, sortOrder: 0 },
    { id: 'o', name: 'Overdrawn', parentId: null, kind: 'asset', subtype: 'bank', currency: 'IDR', archivedAt: null, sortOrder: 0 },
    { id: 'shares', name: 'US shares', parentId: null, kind: 'asset', subtype: 'investment', currency: 'USD', archivedAt: null, sortOrder: 0 },
    { id: 'visa', name: 'Visa', parentId: null, kind: 'liability', subtype: 'credit_card', currency: 'IDR', archivedAt: null, sortOrder: 0 },
    { id: 'gone', name: 'Old', parentId: null, kind: 'asset', subtype: 'bank', currency: 'EUR', archivedAt: '2026-01-01', sortOrder: 0 },
  ] as AccountRow[];
  const balances = {
    'c-usd': 240_000, // $2.400,00 → 39.000.000
    'a-sgd': 115_000, // S$1.150,00 → 14.582.000
    'b-idr': 5_400_000,
    'd-jpy': 999_999, // archived pocket: not counted
    m: 180_000, // $1.800,00 → 29.250.000 (rounding is pinned in sumToBase's and approxLine's own tests, off .5)
    k: 15_750_000,
    o: -100_000, // overdrawn: lowers the figure
    shares: 1_000_000, // a holding: not money
    visa: -2_000_000, // a debt: not money
  };

  it('adds every money account and every pocket at today’s rates — an account with pockets is one account', () => {
    // 39.000.000 + 14.582.000 + 5.400.000 + 29.250.000 + 15.750.000 − 100.000 — the mockup's Rp 103.882.000.
    // Wrong answers it rules out: Math.abs on the overdrawn account (104.082.000), the holding counted (+16.250.000),
    // the card counted, the archived JPY pocket counted, the parent's own zero counted as an account of its own.
    expect(moneySummary(book, balances, 'IDR', rates)).toEqual({ totalMinor: 103_882_000, missing: [], accounts: 4, currencies: 3, converted: true });
  });

  it('gives no figure when a rate is missing, and names it — not the sum of the rest, not raw minor units', () => {
    expect(moneySummary(book, balances, 'IDR', { USD: 16_250 })).toEqual({ totalMinor: null, missing: ['SGD'], accounts: 4, currencies: 3, converted: true });
  });

  it('says nothing was converted when every account is in the base currency', () => {
    const rupiahBook = [{ id: 'bca', name: 'BCA', parentId: null, kind: 'asset', subtype: 'bank', currency: 'IDR', archivedAt: null, sortOrder: 0 }] as AccountRow[];
    expect(moneySummary(rupiahBook, { bca: 5_000_000 }, 'IDR', {})).toEqual({ totalMinor: 5_000_000, missing: [], accounts: 1, currencies: 1, converted: false });
  });
});

/**
 * "For spending" (0086): Wallet's balance counts only the money kept for spending. An account switched off leaves the
 * figure — with every pocket under it — and nothing else does, so the balance reads exactly what Wallet's cards show.
 */
describe('the money kept for spending', () => {
  const row = (id: string, subtype: string, extra: Partial<AccountRow> = {}) =>
    ({ id, name: id, parentId: null, kind: 'asset', subtype, currency: 'IDR', archivedAt: null, sortOrder: 0, forSpending: 1, ...extra }) as AccountRow;
  const book = [
    row('everyday', 'bank'),
    row('rainy', 'savings', { forSpending: 0 }),
    row('wise', 'bank', { forSpending: 0 }),
    // The switch was written onto the pockets; one that somehow still says on is left out all the same — the account decides.
    row('wise-usd', 'bank', { parentId: 'wise', currency: 'USD', forSpending: 0 }),
    row('wise-idr', 'bank', { parentId: 'wise', forSpending: 1 }),
    row('card', 'credit_card', { kind: 'liability', forSpending: 1 }),
  ];
  const balances = { everyday: 3_000_000, rainy: 50_000_000, 'wise-usd': 100_00, 'wise-idr': 2_000_000, card: -400_000 };

  it('leaves out an account switched off and every pocket under one, and nothing else', () => {
    expect(spendingBook(book).map((a) => a.id)).toEqual(['everyday', 'card']);
  });

  it('is what the spending balance adds up: the money switched off is not counted', () => {
    expect(moneySummary(spendingBook(book), balances, 'IDR', { USD: 16_250 }, SPENDABLE_KINDS)).toEqual({ totalMinor: 3_000_000, missing: [], accounts: 1, currencies: 1, converted: false });
    // Whereas the whole book — what Net worth reads — still counts every account and pocket.
    expect(moneySummary(book, balances, 'IDR', { USD: 16_250 }, SPENDABLE_KINDS).totalMinor).toBe(3_000_000 + 50_000_000 + 100 * 16_250 + 2_000_000);
  });

  it('reads a row with no switch at all as on, as every account was before the switch existed', () => {
    const old = [{ id: 'bca', name: 'BCA', parentId: null, kind: 'asset', subtype: 'bank', currency: 'IDR', archivedAt: null, sortOrder: 0 }] as AccountRow[];
    expect(spendingBook(old)).toHaveLength(1);
  });
});

/**
 * A pocket of its own switched off: Cash holding rupiah and the lira left after a trip. The lira leaves the spending
 * money; the rupiah, and the account, stay.
 */
describe('a pocket kept as savings', () => {
  const row = (id: string, extra: Partial<AccountRow> = {}) =>
    ({ id, name: id, parentId: null, kind: 'asset', subtype: 'cash', currency: 'IDR', archivedAt: null, sortOrder: 0, forSpending: 1, ...extra }) as AccountRow;
  const cash = row('cash');
  const idr = row('cash-idr', { parentId: 'cash' });
  const lira = row('cash-try', { parentId: 'cash', currency: 'TRY', sortOrder: 1, forSpending: 0 });
  const everyday = row('everyday', { subtype: 'bank' });
  const balances = { 'cash-idr': 400_000, 'cash-try': 1_000_00, everyday: 3_000_000 };
  const rates = { TRY: 480 };

  it('leaves the spending book, and the account and its rupiah stay', () => {
    expect(spendingBook([cash, idr, lira, everyday]).map((a) => a.id)).toEqual(['cash', 'cash-idr', 'everyday']);
    expect(spendingPocketsOf('cash', [cash, idr, lira, everyday]).map((a) => a.id)).toEqual(['cash-idr']);
  });

  it('is not counted in the spending balance; Net worth still counts it', () => {
    const book = [cash, idr, lira, everyday];
    expect(moneySummary(spendingBook(book), balances, 'IDR', rates, SPENDABLE_KINDS)).toMatchObject({ totalMinor: 3_400_000, missing: [], accounts: 2, converted: false });
    expect(moneySummary(book, balances, 'IDR', rates, SPENDABLE_KINDS).totalMinor).toBe(3_400_000 + 1_000 * 480);
  });

  it('takes the account out too when every open pocket is switched off', () => {
    const idrOff = { ...idr, forSpending: 0 };
    expect(spendingBook([cash, idrOff, lira, everyday]).map((a) => a.id)).toEqual(['everyday']);
    // An archived pocket still on is not money to spend: the account still leaves.
    const archived = row('cash-eur', { parentId: 'cash', currency: 'EUR', archivedAt: '2026-01-01' });
    expect(spendingBook([cash, idrOff, lira, archived, everyday]).map((a) => a.id)).not.toContain('cash');
  });

  it('reads the account off on its own switch once every open pocket is off, and on while one is on', () => {
    expect(spendsFrom(cash, [cash, idr, lira, everyday])).toBe(true);
    const idrOff = { ...idr, forSpending: 0 };
    expect(spendsFrom(cash, [cash, idrOff, lira, everyday])).toBe(false);
    // Its stored switch is untouched: still on, which is what lets each pocket be switched on again by itself.
    expect(cash.forSpending).toBe(1);
    // A pocket reads as itself; an account with no pockets, as its own switch.
    expect(spendsFrom(idr, [cash, idr, lira])).toBe(true);
    expect(spendsFrom(lira, [cash, idr, lira])).toBe(false);
    expect(spendsFrom(everyday, [everyday])).toBe(true);
    expect(spendsFrom({ ...everyday, forSpending: 0 }, [{ ...everyday, forSpending: 0 }])).toBe(false);
    // Never money that cannot be spent from, whatever is under it.
    expect(spendsFrom(row('deposit', { subtype: 'time_deposit' }), [row('deposit', { subtype: 'time_deposit' })])).toBe(false);
  });

  it('reads a pocket off under an account switched off, whatever the pocket says', () => {
    expect(spendingBook([{ ...cash, forSpending: 0 }, idr, everyday]).map((a) => a.id)).toEqual(['everyday']);
  });
});

describe('swapping the two pockets of a move', () => {
  it('trades From and To, keeps the figure typed on the From side and clears the arrives figure and manual rate', () => {
    const typed = { ...moveDraft('b', usd, sgd), amount: '500', toAmount: '638', manualRate: '1' };
    expect(swapPockets(typed)).toMatchObject({ moneyId: sgd.id, toId: usd.id, amount: '500', toAmount: '', manualRate: '' });
    expect(swapPockets(swapPockets(typed))).toMatchObject({ moneyId: usd.id, toId: sgd.id });
  });
});

describe('parentActionKeys', () => {
  it('leads cash and a wallet with Record and a bank with Spend and Receive, ends with Adjust and puts Move before it', () => {
    expect(parentActionKeys('cash', 2)).toEqual(['record', 'move', 'withdraw', 'adjust']);
    expect(parentActionKeys('ewallet', 3)).toEqual(['record', 'move', 'top-up', 'adjust']);
    expect(parentActionKeys('emoney', 2)).toEqual(['record', 'move', 'top-up', 'adjust']);
    expect(parentActionKeys('bank', 2)).toEqual(['spend', 'receive', 'move', 'adjust']);
    expect(parentActionKeys('savings', 2)).toEqual(['spend', 'receive', 'move', 'adjust']);
  });
  it('a broker’s cash keeps Top up, Withdraw, Adjust and Broker with pockets, and no Move', () => {
    expect(parentActionKeys('fund', 2)).toEqual(['top-up', 'withdraw', 'adjust', 'broker']);
    expect(parentActionKeys('fund', 1)).toEqual(['top-up', 'withdraw', 'adjust', 'broker']);
  });
  it('has no Move with one pocket', () => {
    expect(parentActionKeys('cash', 1)).toEqual(['record', 'withdraw', 'adjust']);
    expect(parentActionKeys('bank', 1)).toEqual(['spend', 'receive', 'adjust']);
  });
});
