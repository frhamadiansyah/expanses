import { describe, expect, it } from 'vitest';
import {
  byMoneyItem, emptyDraft, emptyPurchase, followPayer, movesAccount, needsEstimate, needsPurchases, type NewAssetDraft, NOT_RECORDED, planNewAsset, type PurchaseDraft,
} from './add-asset';

/** A whole day, typed to the day. */
const day = (iso: string) => ({ year: iso.slice(0, 4), month: String(Number(iso.slice(5, 7))), day: String(Number(iso.slice(8, 10))) });

const TODAY = '2026-09-12';

/** A purchase no account paid for ("Not recorded"), as typed. */
const owned = (on: PurchaseDraft['on'], units: string, cost: string): PurchaseDraft => ({ ...emptyPurchase(TODAY, NOT_RECORDED), on, units, cost });
/** What one opening position records: against Opening Balances, so no account moves. */
const opening = (occurredOn: string, unitsMicro: number, grossMinor: number) => ({
  kind: 'buy', occurredOn, unitsMicro, grossMinor, feeMinor: 0, taxMinor: 0, cashAccountId: null, goalId: null,
});

const goldDraft = (overrides: Partial<NewAssetDraft> = {}): NewAssetDraft => ({
  ...emptyDraft('gold', 'IDR', TODAY),
  name: 'Antam gold bars',
  purchases: [owned(day('2024-02-03'), '10', '13.100.000'), owned(day('2026-03-09'), '5', '9.300.000')],
  ...overrides,
});

const houseDraft = (overrides: Partial<NewAssetDraft> = {}): NewAssetDraft => ({
  ...emptyDraft('property', 'IDR', TODAY),
  name: 'House in Bintaro',
  acquired: day('2021-03-25'),
  cost: '1.150.000.000',
  estimate: '1.420.000.000',
  ...overrides,
});

describe('the item chosen decides the profile written', () => {
  it('keeps what the eight old kinds always did', () => {
    const plan = planNewAsset(
      { ...emptyDraft('gold', 'IDR', '2026-09-18'), name: 'Antam gold bars', purchases: [owned(day('2024-02-03'), '10', '13100000')] },
      '2026-09-18',
    );
    expect(plan.profile).toMatchObject({ assetKind: 'gold', coretaxSection: 'lainnya', coretaxCode: '0701', planGroup: 'invest', unitKind: 'grams', acquiredYear: 2024 });
    expect(plan.account.subtype).toBe('investment');
  });

  it('files an apartment under land and buildings, valued by what the owner says', () => {
    const plan = planNewAsset(
      { ...emptyDraft('apartment', 'IDR', '2026-09-18'), name: 'Apartemen Taman Anggrek', acquired: day('2021-06-01'), cost: '1150000000', estimate: '1420000000' },
      '2026-09-18',
    );
    expect(plan.profile).toMatchObject({ assetKind: 'property', coretaxSection: 'tidak_bergerak', coretaxCode: '0503', planGroup: 'use', acquiredYear: 2021 });
    expect(plan.account.subtype).toBe('property');
    expect(plan.valuation).toMatchObject({ valueMinor: 1_420_000_000, basis: 'estimate' });
  });

  it('files unlisted shares under investments, valued by what the owner says', () => {
    const plan = planNewAsset({ ...emptyDraft('unlisted_stock', 'IDR', '2026-09-18'), name: 'PT Keluarga', acquired: day('2023-01-10'), cost: '200000000' }, '2026-09-18');
    expect(plan.profile).toMatchObject({ assetKind: 'other', coretaxSection: 'investasi', coretaxCode: '0302', planGroup: 'invest' });
    expect(plan.account.subtype).toBe('investment');
  });

  it('records anything under Something else as a thing with a value, in the table its family files under', () => {
    const plan = planNewAsset({ ...emptyDraft('else:0409', 'IDR', '2026-09-18'), name: 'Kapal nelayan', acquired: day('2025-05-05'), cost: '80000000' }, '2026-09-18');
    expect(plan.profile).toMatchObject({ assetKind: 'vehicle', coretaxSection: 'bergerak', coretaxCode: '0409', planGroup: 'use' });
  });

  it('weighs gold jewellery in grams, or takes a value when the owner would rather type one', () => {
    const grams = planNewAsset(
      { ...emptyDraft('gold_jewellery', 'IDR', '2026-09-18'), name: 'Kalung', purchases: [owned(day('2025-01-01'), '25', '35000000')] },
      '2026-09-18',
    );
    expect(grams.profile).toMatchObject({ assetKind: 'gold', coretaxCode: '0702', unitKind: 'grams' });
    expect(grams.trades).toHaveLength(1);

    const typed = planNewAsset(
      { ...emptyDraft('gold_jewellery', 'IDR', '2026-09-18', true), name: 'Kalung', typedInstead: true, acquired: day('2025-01-01'), cost: '35000000', estimate: '40000000' },
      '2026-09-18',
    );
    expect(typed.profile).toMatchObject({ assetKind: 'other', coretaxCode: '0702', coretaxSection: 'lainnya', unitKind: null });
    expect(typed.trades).toHaveLength(0);
    expect(typed.valuation).toMatchObject({ valueMinor: 40_000_000 });
  });

  it('sends a receivable to the ledger rather than giving it a profile of its own', () => {
    const plan = planNewAsset({ ...emptyDraft('trade_receivable', 'IDR', '2026-09-18'), name: 'PT Sejahtera', personName: 'PT Sejahtera', cost: '25000000' }, '2026-09-18');
    expect(plan.person).toMatchObject({ direction: 'lent', personName: 'PT Sejahtera', coretaxCode: '0201', balanceMinor: 25_000_000 });
    expect(plan.profile).toBeNull();
  });
});

describe('what each kind asks for', () => {
  it('asks holdings for purchases and property for an estimate', () => {
    expect(needsPurchases('gold')).toBe(true);
    expect(needsPurchases('fund')).toBe(true);
    expect(needsPurchases('property')).toBe(false);
    expect(needsEstimate('property')).toBe(true);
    expect(needsEstimate('vehicle')).toBe(true);
    expect(needsEstimate('gold')).toBe(false);
    expect(needsEstimate('cash')).toBe(false);
  });

  it('starts a holding with one purchase, bought today with nothing paying yet, and property with none', () => {
    expect(emptyDraft('gold', 'IDR', TODAY).purchases).toEqual([emptyPurchase(TODAY)]);
    expect(emptyPurchase(TODAY)).toMatchObject({ on: day(TODAY), units: '', cost: '', fee: '', moneyId: '' });
    expect(emptyDraft('property', 'IDR', TODAY).purchases).toHaveLength(0);
  });
});

describe('planNewAsset', () => {
  it('turns purchases no account paid for into opening positions and keeps the bank balance out of it', () => {
    const plan = planNewAsset(goldDraft(), TODAY);

    expect(plan.account).toMatchObject({ name: 'Antam gold bars', subtype: 'investment', currency: 'IDR', openingBalanceMinor: 0 });
    expect(plan.trades.map((trade) => trade.input)).toEqual([opening('2024-02-03', 10_000_000, 13_100_000), opening('2026-03-09', 5_000_000, 9_300_000)]);
    // Nothing paid, so the cash side is the holding's own currency.
    expect(plan.trades.map((trade) => trade.cashCurrency)).toEqual(['IDR', 'IDR']);
    expect(plan.profile).toMatchObject({ assetKind: 'gold', coretaxSection: 'lainnya', coretaxCode: '0701', acquiredYear: 2024 });
    expect(plan.valuation).toBeNull();
  });

  it('skips a later purchase left as it was drawn, and a Not recorded one with nothing typed', () => {
    const later = planNewAsset(goldDraft({ purchases: [owned(day('2026-03-09'), '5', '9.300.000'), emptyPurchase(TODAY)] }), TODAY);
    expect(later.trades).toHaveLength(1);
    const blank = planNewAsset(goldDraft({ purchases: [emptyPurchase(TODAY, NOT_RECORDED), owned(day('2026-03-09'), '5', '9.300.000')] }), TODAY);
    expect(blank.trades.map((trade) => trade.index)).toEqual([1]);
  });

  it('puts a property cost on the account and the estimate in its own row', () => {
    const plan = planNewAsset(houseDraft(), TODAY);

    expect(plan.account).toMatchObject({ subtype: 'property', openingBalanceMinor: 1_150_000_000, openedOn: '2021-03-25' });
    expect(plan.trades).toEqual([]);
    expect(plan.valuation).toEqual({ asOf: TODAY, valueMinor: 1_420_000_000, basis: 'estimate' });
    expect(plan.acquired).toEqual({ on: '2021-03-25', precision: 'day' });
    expect(plan.profile).toMatchObject({ coretaxSection: 'tidak_bergerak', coretaxCode: '0502', acquiredYear: 2021 });
  });

  it('takes a year alone, or a year and month, filling the rest with the start of it', () => {
    const year = planNewAsset(houseDraft({ acquired: { year: '2021', month: '', day: '' } }), TODAY);
    expect(year.account.openedOn).toBe('2021-01-01');
    expect(year.acquired).toEqual({ on: '2021-01-01', precision: 'year' });
    expect(year.profile!.acquiredYear).toBe(2021);

    const month = planNewAsset(houseDraft({ acquired: { year: '2021', month: '3', day: '' } }), TODAY);
    expect(month.account.openedOn).toBe('2021-03-01');
    expect(month.acquired).toEqual({ on: '2021-03-01', precision: 'month' });
  });

  it('keeps the year even when no cost is given yet', () => {
    const plan = planNewAsset(houseDraft({ cost: '', acquired: { year: '2019', month: '', day: '' } }), TODAY);
    expect(plan.account.openingBalanceMinor).toBe(0);
    expect(plan.profile!.acquiredYear).toBe(2019);
    expect(plan.acquired).toEqual({ on: '2019-01-01', precision: 'year' });
  });

  it('dates a holding by its earliest purchase, at the precision that one was typed', () => {
    const plan = planNewAsset(
      goldDraft({
        purchases: [
          owned({ year: '2025', month: '6', day: '' }, '5', '9.300.000'),
          owned({ year: '2023', month: '', day: '' }, '10', '13.100.000'),
        ],
      }),
      TODAY,
    );
    expect(plan.trades.map((trade) => trade.input.occurredOn)).toEqual(['2025-06-01', '2023-01-01']);
    expect(plan.acquired).toEqual({ on: '2023-01-01', precision: 'year' });
    expect(plan.profile!.acquiredYear).toBe(2023);
  });

  it('opens money owed today, with no date asked', () => {
    const plan = planNewAsset({ ...emptyDraft('trade_receivable', 'IDR', TODAY), name: 'PT Sejahtera', cost: '25000000' }, TODAY);
    expect(plan.account.openedOn).toBe(TODAY);
    expect(plan.acquired).toBeNull();
  });

  it('says what is missing, in plain words', () => {
    expect(() => planNewAsset(goldDraft({ name: '  ' }), TODAY)).toThrow('Give this asset a name');
    expect(() => planNewAsset(goldDraft({ purchases: [owned(day('2026-03-09'), '5', '')] }), TODAY)).toThrow('Enter what it cost, before fees');
    expect(() => planNewAsset(goldDraft({ purchases: [owned(day('2026-03-09'), '', '1.000')] }), TODAY)).toThrow(/how many units/);
    expect(() => planNewAsset(goldDraft({ purchases: [owned(day('2027-01-01'), '5', '1.000')] }), TODAY)).toThrow(/after today/);
    expect(() => planNewAsset(houseDraft({ acquired: { year: '', month: '', day: '' } }), TODAY)).toThrow('Say the year it was acquired');
    expect(() => planNewAsset(goldDraft({ purchases: [owned(day('2026-03-09'), '0', '1.000')] }), TODAY)).toThrow(/more than zero units/);
  });

  it('allows a holding with nothing bought yet, once Paid with says Not recorded', () => {
    expect(() => planNewAsset(goldDraft({ purchases: [emptyPurchase(TODAY)] }), TODAY)).toThrow('Choose what paid for it');
    const plan = planNewAsset(goldDraft({ purchases: [emptyPurchase(TODAY, NOT_RECORDED)] }), TODAY);
    expect(plan.trades).toEqual([]);
    expect(plan.profile!.acquiredYear).toBeNull();
  });
});

describe('the rate an asset opens at', () => {
  it('is no longer read by a parser of its own: planNewAsset hands the typed text on untouched', () => {
    // A motorcycle is valued by a figure you type, so its cost is the opening balance (the `draft.cost` branch).
    const plan = planNewAsset({ ...emptyDraft('motorcycle', 'IDR', '2026-09-21'), name: 'Bike bought abroad', currency: 'USD', cost: '1000.00', acquired: day('2026-09-01'), openingRate: '16.500' }, '2026-09-21');
    // `openingRateFor` reads it with parseRate (16,5, which ratePreview shows before saving) — not 16500 as before.
    expect(plan).not.toHaveProperty('openingRateToBase');
    expect([plan.rateNeededMinor, plan.rateDate]).toEqual([100_000, '2026-09-01']);
  });

  it('asks no opening rate of a holding: each purchase takes its own day rate, as a buy on Trade does', () => {
    const plan = planNewAsset(
      {
        ...emptyDraft('stock', 'IDR', '2026-09-21'),
        name: 'US shares',
        currency: 'USD',
        purchases: [owned(day('2026-05-02'), '10', '150.25'), owned(day('2026-03-01'), '5', '70.10')],
      },
      '2026-09-21',
    );
    expect(plan.rateNeededMinor).toBe(0);
    expect(plan.trades.map((trade) => [trade.input.occurredOn, trade.cashCurrency])).toEqual([['2026-05-02', 'USD'], ['2026-03-01', 'USD']]);
  });
});

describe('a mutual fund, tracked by money', () => {
  const fundDraft = (purchases: { units: string; cost: string }[], estimate = '') => ({
    ...emptyDraft('fund', 'IDR', '2026-10-19'),
    name: 'Sucor Money Market',
    purchases: purchases.map((p) => owned({ year: '2026', month: '8', day: '1' }, p.units, p.cost)),
    estimate,
  });

  it('is bought by amount: units are optional and a current value becomes its first typed value', () => {
    expect(byMoneyItem('fund')).toBe(true);
    const plan = planNewAsset(fundDraft([{ units: '', cost: '1.000.000' }], '1.052.000'), '2026-10-19');
    expect(plan.trades.map((trade) => trade.input)).toEqual([opening('2026-08-01', 0, 1_000_000)]);
    expect(plan.valuation).toEqual({ asOf: '2026-10-19', valueMinor: 1_052_000, basis: 'estimate' });
  });

  it('keeps units when the owner knows them', () => {
    const plan = planNewAsset(fundDraft([{ units: '10', cost: '1.000.000' }]), '2026-10-19');
    expect(plan.trades[0]!.input.unitsMicro).toBe(10_000_000);
  });

  it('asks for the amount when only units are typed', () => {
    expect(() => planNewAsset(fundDraft([{ units: '10', cost: '' }]), '2026-10-19')).toThrow('Enter what it cost, before fees');
  });

  it('still asks shares for both units and cost', () => {
    expect(byMoneyItem('stock')).toBe(false);
  });
});

describe('a purchase paid from an account', () => {
  /* Invented figures: a bond bought today, from a bank or on a card. */
  const bondDraft = (buy: Partial<PurchaseDraft> = {}, overrides: Partial<NewAssetDraft> = {}): NewAssetDraft => {
    const draft = emptyDraft('bond', 'IDR', TODAY);
    return { ...draft, name: 'ORI031', ...overrides, purchases: [{ ...draft.purchases[0]!, units: '7.000.000', cost: '7.000.000', moneyId: 'bank', ...buy }] };
  };
  const bank = { cashCurrency: 'IDR', isCard: false };
  const card = { cashCurrency: 'IDR', isCard: true };
  const buyOf = (draft: NewAssetDraft, pay = bank) => planNewAsset(draft, TODAY, [pay]).trades[0]!.input;

  it('gives the buy Trade records, paid from the account chosen', () => {
    const plan = planNewAsset(bondDraft({ fee: '15.000' }), TODAY, [bank]);
    expect(plan.trades.map((trade) => trade.input)).toEqual([
      { kind: 'buy', occurredOn: TODAY, unitsMicro: 7_000_000_000_000, grossMinor: 7_000_000, feeMinor: 15_000, taxMinor: 0, cashAccountId: 'bank', goalId: null },
    ]);
    expect(plan.account.openingBalanceMinor).toBe(0);
    expect(plan.acquired).toEqual({ on: TODAY, precision: 'day' });
    expect(plan.profile).toMatchObject({ assetKind: 'bond', acquiredYear: 2026 });
    // Nothing posts against Opening Balances, so the opening asks no rate.
    expect(plan.rateNeededMinor).toBe(0);
  });

  it('carries the category for points and the MCC when a card pays', () => {
    expect(buyOf(bondDraft({ moneyId: 'visa', spendCategoryId: 'investments', mcc: ' 6211 ' }), card)).toMatchObject({ cashAccountId: 'visa', spendCategoryId: 'investments', mcc: '6211' });
  });

  it('drops the card facts when a bank account pays', () => {
    const buy = buyOf(bondDraft({ spendCategoryId: 'investments', mcc: '6211' }));
    expect(buy).not.toHaveProperty('spendCategoryId');
    expect(buy).not.toHaveProperty('mcc');
  });

  it('asks what was charged when the paying account is in another currency, as Trade does', () => {
    const usd = (charged: string) => buyOf(bondDraft({ moneyId: 'jenius', charged }, { currency: 'USD', currencyByHand: true, name: 'US Treasury' }));
    expect(() => usd('')).toThrow('Charged in IDR');
    expect(usd('1.650.000')).toMatchObject({ cashMinor: 1_650_000, grossMinor: 700_000_000 });
  });

  it('says what is missing, in Trade’s words', () => {
    expect(() => planNewAsset(bondDraft({ moneyId: '' }), TODAY, [])).toThrow('Choose what paid for it');
    expect(() => planNewAsset(bondDraft({ cost: '' }), TODAY, [bank])).toThrow('Enter what it cost, before fees');
    expect(() => planNewAsset(bondDraft({ units: '' }), TODAY, [bank])).toThrow(/how many units/);
    expect(() => planNewAsset(bondDraft({ on: day('2027-01-01') }), TODAY, [bank])).toThrow(/after today/);
  });

  it('asks what paid even when nothing is typed yet, so the first purchase is never left unsaid', () => {
    expect(() => planNewAsset(bondDraft({ units: '', cost: '', moneyId: '' }), TODAY, [])).toThrow('Choose what paid for it');
    // An account picked and nothing typed is a buy with nothing in it.
    expect(() => planNewAsset(bondDraft({ units: '', cost: '' }), TODAY, [bank])).toThrow(/how many units/);
  });

  it('buys a fund tracked by money by amount, its units optional', () => {
    const draft = emptyDraft('fund', 'IDR', TODAY);
    expect(buyOf({ ...draft, name: 'Money market fund', purchases: [{ ...draft.purchases[0]!, cost: '2.500.000', moneyId: 'bank' }] })).toMatchObject({ unitsMicro: 0, grossMinor: 2_500_000 });
  });

  it('leaves the purchases off anything that is not a holding', () => {
    expect(planNewAsset(houseDraft(), TODAY, [bank]).trades).toEqual([]);
  });
});

describe('a purchase dated before its account was added', () => {
  /* Invented figures: a bond bought in 2019, paid from a bank added this year. */
  const draft = (): NewAssetDraft => {
    const start = emptyDraft('bond', 'IDR', TODAY);
    return { ...start, name: 'FR0082', purchases: [{ ...start.purchases[0]!, on: day('2019-03-12'), units: '50.000.000', cost: '49.250.000', moneyId: 'bank-satu' }] };
  };

  it('moves no balance: it is recorded against Opening Balances, as a Not recorded one is', () => {
    const past = { cashCurrency: 'IDR', isCard: false, past: true };
    const plan = planNewAsset(draft(), TODAY, [past]);
    expect(plan.trades.map((trade) => trade.input)).toEqual([opening('2019-03-12', 50_000_000_000_000, 49_250_000)]);
    expect(plan.acquired).toEqual({ on: '2019-03-12', precision: 'day' });
    expect(movesAccount(draft().purchases[0]!, past)).toBe(false);
  });

  it('asks nothing a card or another currency would: no charged figure, no card facts', () => {
    const pastCard = { cashCurrency: 'USD', isCard: true, past: true };
    const [trade] = planNewAsset({ ...draft(), purchases: [{ ...draft().purchases[0]!, spendCategoryId: 'investments', mcc: '6211' }] }, TODAY, [pastCard]).trades;
    expect(trade!.input).not.toHaveProperty('cashMinor');
    expect(trade!.input).not.toHaveProperty('spendCategoryId');
    expect(trade!.cashCurrency).toBe('IDR');
  });

  it('pays from the account again once dated on or after its start', () => {
    const plan = planNewAsset(draft(), TODAY, [{ cashCurrency: 'IDR', isCard: false, past: false }]);
    expect(plan.trades[0]!.input.cashAccountId).toBe('bank-satu');
  });
});

describe('several purchases in one form', () => {
  it('records each by what paid it: one from an account, one not recorded, oldest kept as typed', () => {
    const start = emptyDraft('gold', 'IDR', TODAY);
    const draft: NewAssetDraft = {
      ...start,
      name: 'Antam gold bars',
      purchases: [
        { ...emptyPurchase(TODAY, 'bank'), units: '2', cost: '3.000.000', fee: '10.000' },
        owned({ year: '2018', month: '', day: '' }, '5', '2.900.000'),
      ],
    };
    const plan = planNewAsset(draft, TODAY, [{ cashCurrency: 'IDR', isCard: false }, undefined]);
    expect(plan.trades.map((trade) => [trade.index, trade.input.cashAccountId, trade.input.feeMinor])).toEqual([[0, 'bank', 10_000], [1, null, 0]]);
    // Acquired with the earliest, at the precision it was typed.
    expect(plan.acquired).toEqual({ on: '2018-01-01', precision: 'year' });
  });

  it('asks a typed later purchase what paid it', () => {
    const start = emptyDraft('gold', 'IDR', TODAY);
    const draft: NewAssetDraft = { ...start, name: 'Antam', purchases: [owned(day('2024-02-03'), '1', '1.000.000'), { ...emptyPurchase(TODAY), units: '1', cost: '1.000.000' }] };
    expect(() => planNewAsset(draft, TODAY)).toThrow('Choose what paid for it');
  });
});

describe('the holding’s currency follows the account that pays', () => {
  /* Invented figures: a dollar bond paid from a dollar account. */
  const draft = (): NewAssetDraft => ({ ...emptyDraft('bond', 'IDR', TODAY), name: 'INDON 2034' });

  it('takes a USD account’s currency, so par value, purchase value and fee are in USD and nothing is charged apart', () => {
    const followed = followPayer({ ...draft(), purchases: [{ ...draft().purchases[0]!, charged: '9.900' }] }, 'USD');
    expect(followed.currency).toBe('USD');
    expect(followed.purchases[0]!.charged).toBe('');
    const plan = planNewAsset({ ...followed, purchases: [{ ...followed.purchases[0]!, units: '10.000', cost: '9.900', fee: '5', moneyId: 'jenius-usd' }] }, TODAY, [{ cashCurrency: 'USD', isCard: false }]);
    expect(plan.account.currency).toBe('USD');
    // One currency on both sides: no charged figure is asked or put on the buy.
    expect(plan.trades[0]!.input).toMatchObject({ grossMinor: 990_000, feeMinor: 500, unitsMicro: 10_000_000_000, cashAccountId: 'jenius-usd' });
    expect(plan.trades[0]!.input).not.toHaveProperty('cashMinor');
    expect(plan.trades[0]!.cashCurrency).toBe('USD');
  });

  it('follows the next account picked too', () => {
    const usd = followPayer(draft(), 'USD');
    expect(followPayer(usd, 'IDR').currency).toBe('IDR');
  });

  it('keeps a currency set by hand, and then asks what was charged in the account’s own', () => {
    const byHand = { ...draft(), currency: 'IDR', currencyByHand: true };
    expect(followPayer(byHand, 'USD')).toBe(byHand);
    expect(() =>
      planNewAsset({ ...byHand, purchases: [{ ...byHand.purchases[0]!, units: '160.000.000', cost: '158.400.000', moneyId: 'jenius-usd' }] }, TODAY, [{ cashCurrency: 'USD', isCard: false }]),
    ).toThrow('Charged in USD');
  });

  it('leaves a draft alone when no account is picked or it already agrees', () => {
    const start = draft();
    expect(followPayer(start, undefined)).toBe(start);
    expect(followPayer(start, 'IDR')).toBe(start);
  });

  it('starts not set by hand', () => {
    expect(emptyDraft('bond', 'IDR', TODAY).currencyByHand).toBe(false);
  });
});
