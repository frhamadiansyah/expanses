import type { AccountRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { NOT_RECORDED } from '../networth/add-asset';
import {
  asHeld, brokerChoices, brokerlessNames, brokerlessNote, emptyHoldingDraft, emptyHoldingPurchase, type HoldingDraft, holdingPayer, type HoldingPurchase, landsOnNote, NEW_BROKER,
  NO_BROKER_CHOICE, namedSecurity, planAddHolding, totalOf, unitsOf,
} from './add-holding';

const bbca = { ticker: 'BBCA', name: 'BBCA name', market: 'IDX', currency: 'IDR', lotSize: 100, kind: 'share' as const };
const aapl = { ticker: 'AAPL', name: 'AAPL name', market: 'NASDAQ', currency: 'USD', lotSize: null, kind: 'share' as const };

describe('unitsOf', () => {
  it('reads lots on a lot-sized security and shares otherwise', () => {
    expect(unitsOf('15', 100)).toBe(1_500_000_000);
    expect(unitsOf('2,5', null)).toBe(2_500_000);
  });
  it('refuses part of a lot, and nothing', () => {
    expect(() => unitsOf('1,5', 100)).toThrow(/whole lots/);
    expect(() => unitsOf('0', null)).toThrow();
    expect(() => unitsOf('', null)).toThrow();
  });
});

describe('totalOf', () => {
  it('is shares × price, exact, through parsePriceMicro', () => {
    expect(totalOf({ quantity: '10', price: '182,50' }, null, 'USD')).toBe(182_500);
    expect(totalOf({ quantity: '7', price: '9.775' }, null, 'IDR')).toBe(68_425); // "9.775" is nine thousand rupiah
    // 1.562,5: half away from zero gives 1.563, half to even 1.562 — 3 × 312,5 = 937,5 could not tell them apart.
    expect(totalOf({ quantity: '5', price: '312,5' }, null, 'IDR')).toBe(1_563);
    expect(totalOf({ quantity: '15', price: '8.750' }, 100, 'IDR')).toBe(13_125_000);
    expect(totalOf({ quantity: 'x', price: '1' }, null, 'IDR')).toBeNull();
  });
});

describe('namedSecurity', () => {
  it('is what the owner typed, tidied, and a share only when it has a ticker', () => {
    expect(namedSecurity({ ticker: ' aapl ', name: 'Apple', market: 'nasdaq', currency: 'USD', lotSize: '' })).toEqual({ ticker: 'AAPL', name: 'Apple', market: 'NASDAQ', currency: 'USD', lotSize: null, kind: 'share', source: 'owner' });
    expect(namedSecurity({ ticker: '', name: 'Private fund', market: '', currency: 'IDR', lotSize: '' })).toMatchObject({ ticker: null, kind: 'other' });
    expect(() => namedSecurity({ ticker: 'X', name: ' ', market: '', currency: 'IDR', lotSize: '' })).toThrow(/name/);
  });
  it('reads a lot size with parseUnits, so "1.000" is a thousand shares, and refuses part of a share', () => {
    expect(namedSecurity({ ticker: 'X', name: 'X', market: '', currency: 'IDR', lotSize: '1.000' }).lotSize).toBe(1_000);
    expect(namedSecurity({ ticker: 'X', name: 'X', market: '', currency: 'IDR', lotSize: '1' }).lotSize).toBeNull(); // a lot of one is no lots
    expect(() => namedSecurity({ ticker: 'X', name: 'X', market: '', currency: 'IDR', lotSize: '2,5' })).toThrow(/whole/);
  });
});

describe('brokerChoices', () => {
  const acc = (id: string, subtype: string, parentId: string | null = null, archivedAt: string | null = null) =>
    ({ id, name: id, kind: 'asset', subtype, parentId, archivedAt, currency: 'IDR' }) as AccountRow;
  it('offers fund accounts that are not pockets — a parent holding pockets is a broker — and nothing else', () => {
    const accounts = [acc('stockbit', 'fund'), acc('ibkr', 'fund'), acc('ibkr-usd', 'fund', 'ibkr'), acc('bca', 'bank'), acc('old', 'fund', null, '2026-01-01')];
    expect(brokerChoices(accounts).map((a) => a.id)).toEqual(['stockbit', 'ibkr']);
  });
});

/** A whole day, typed to the day. */
const day = (iso: string) => ({ year: iso.slice(0, 4), month: String(Number(iso.slice(5, 7))), day: String(Number(iso.slice(8, 10))) });
/** A draft with one purchase, as typed; the broker unchosen unless said. */
const oneBuy = (today: string, currency: string, purchase: Partial<HoldingPurchase>, draft: Partial<HoldingDraft> = {}): HoldingDraft => ({
  ...emptyHoldingDraft(today, currency), ...draft, purchases: [{ ...emptyHoldingPurchase(today), ...purchase }],
});
const idr = { cashCurrency: 'IDR', isCard: false };
const plan1 = (security: typeof bbca | typeof aapl, draft: HoldingDraft, today: string, payer: string, pay?: { cashCurrency: string; isCard: boolean; past?: boolean }) =>
  planAddHolding({ kind: 'listed', security }, draft, today, [payer], [pay]);

describe('planAddHolding', () => {
  it('builds the security, the new broker and a purchase no account paid for', () => {
    const draft = oneBuy('2026-09-21', 'IDR', { quantity: '10', price: '8.750', fee: '13.125', moneyId: NOT_RECORDED }, { brokerChoice: NEW_BROKER, brokerName: 'Stockbit' });
    expect(plan1(bbca, draft, '2026-09-21', NOT_RECORDED)).toEqual({
      security: { ...bbca, source: 'catalogue' },
      broker: { name: 'Stockbit', currency: 'IDR' },
      buys: [{ index: 0, cashCurrency: 'IDR', buy: { occurredOn: '2026-09-21', unitsMicro: 1_000_000_000, grossMinor: 8_750_000, feeMinor: 13_125, taxMinor: 0, cashAccountId: null, goalId: null } }],
    });
  });
  it('carries what left a rupiah account for a dollar buy, and the goal it is for', () => {
    const draft = oneBuy('2026-09-21', 'USD', { quantity: '10', price: '123,457', moneyId: 'bca', charged: '20.000.001', goalId: 'pension' });
    expect(plan1(aapl, draft, '2026-09-21', 'bca', idr).buys[0]!.buy).toMatchObject({ grossMinor: 123_457, cashAccountId: 'bca', cashMinor: 20_000_001, goalId: 'pension' });
    expect(() => plan1(aapl, { ...draft, purchases: [{ ...draft.purchases[0]!, charged: '' }] }, '2026-09-21', 'bca', idr)).toThrow(/Charged in IDR/);
  });
  it('asks no charged amount for a foreign stock no account paid for (m5)', () => {
    // Not recorded moves no money, so nothing was charged in rupiah: the buy is its own currency throughout.
    const draft = oneBuy('2026-09-21', 'USD', { quantity: '10', price: '123,457', moneyId: NOT_RECORDED });
    const [planned] = plan1(aapl, draft, '2026-09-21', NOT_RECORDED).buys;
    expect(planned!.buy).toMatchObject({ grossMinor: 123_457, cashAccountId: null });
    expect(planned!.buy.cashMinor).toBeUndefined();
    expect(planned!.cashCurrency).toBe('USD');
  });
  it('refuses a date after today and a nameless new broker', () => {
    const draft = oneBuy('2026-09-21', 'IDR', { quantity: '1', price: '1', moneyId: NOT_RECORDED, on: day('2026-09-22') });
    expect(() => plan1(bbca, draft, '2026-09-21', NOT_RECORDED)).toThrow(/after today/);
    expect(() => plan1(bbca, { ...draft, brokerChoice: NEW_BROKER, brokerName: ' ' }, '2026-09-21', NOT_RECORDED)).toThrow(/broker/);
  });
});

describe('a purchase dated before the account that paid it', () => {
  /* Invented figures: lots bought in 2019 from a broker's cash added this year. */
  const draft = oneBuy('2026-11-13', 'IDR', { quantity: '5', price: '6.200', on: day('2019-05-02') }, { brokerChoice: 'rdn' });
  it('moves no balance: it is recorded against Opening Balances', () => {
    expect(plan1(bbca, draft, '2026-11-13', 'rdn', { ...idr, past: true }).buys[0]!.buy).toMatchObject({ occurredOn: '2019-05-02', cashAccountId: null });
  });
  it('pays from the account once dated on or after its start', () => {
    expect(plan1(bbca, draft, '2026-11-13', 'rdn', { ...idr, past: false }).buys[0]!.buy.cashAccountId).toBe('rdn');
  });
});

describe('several purchases on one form', () => {
  it('records each by what paid it, and skips a later one left as drawn', () => {
    const draft: HoldingDraft = {
      ...emptyHoldingDraft('2026-11-13', 'IDR'),
      brokerChoice: 'rdn',
      purchases: [
        { ...emptyHoldingPurchase('2026-11-13'), quantity: '2', price: '9.000' },
        { ...emptyHoldingPurchase('2026-11-13', NOT_RECORDED), on: { year: '2018', month: '', day: '' }, quantity: '5', price: '6.000' },
        emptyHoldingPurchase('2026-11-13'),
      ],
    };
    const payers = draft.purchases.map((p) => holdingPayer(p.moneyId, draft.brokerChoice, [{ id: 'rdn' }]));
    const plan = planAddHolding({ kind: 'listed', security: bbca }, draft, '2026-11-13', payers, [idr, undefined, idr]);
    expect(plan.buys.map((b) => [b.index, b.buy.cashAccountId, b.buy.occurredOn])).toEqual([[0, 'rdn', '2026-11-13'], [1, null, '2018-01-01']]);
  });
});

describe('brokerlessNote', () => {
  it('names the one holding a buy with no broker adds to', () => {
    expect(brokerlessNote(['BBCA old'], 'BBCA')).toBe('This adds to BBCA old, the BBCA with no broker named.');
  });
  it('names the one it adds to when there are several, and how to reach the others — never a silent pick', () => {
    expect(brokerlessNote(['BBCA old', 'BBCA 2019'], 'BBCA')).toBe(
      'Held as BBCA twice with no broker named. This adds to BBCA old, the first recorded; to add to BBCA 2019 instead, record the buy on that holding’s page.',
    );
    expect(brokerlessNote(['A', 'B', 'C'], 'BBCA')).toBe(
      'Held as BBCA 3 times with no broker named. This adds to A, the first recorded; to add to B or C instead, record the buy on that holding’s page.',
    );
  });
  it('says nothing when there is none: a new holding opens', () => {
    expect(brokerlessNote([], 'BBCA')).toBeNull();
  });
});

describe('asHeld (m7)', () => {
  const held = [{ id: 'sec-bbca', ...bbca, source: 'catalogue' as const }];
  it('treats a stock named by hand that is already held as that security', () => {
    const named = { kind: 'named' as const, security: { ...bbca, ticker: ' bbca ', market: 'idx', name: 'Typed name', lotSize: null, source: 'owner' as const } };
    expect(asHeld(named, held)).toEqual({ kind: 'held', security: held[0] });
  });
  it('treats a listed stock already held as that security', () => {
    expect(asHeld({ kind: 'listed', security: bbca }, held)).toEqual({ kind: 'held', security: held[0] });
  });
  it('leaves the same ticker on another market, and anything with no ticker, as new', () => {
    const otc = { kind: 'named' as const, security: { ...bbca, market: 'OTC', source: 'owner' as const } };
    expect(asHeld(otc, held)).toBe(otc);
    const unnamed = { kind: 'named' as const, security: { ...bbca, ticker: null, name: 'BBCA', source: 'owner' as const } };
    expect(asHeld(unnamed, [{ ...held[0]!, ticker: null, name: 'BBCA' }])).toBe(unnamed);
  });
});

describe('brokerlessNames (m8)', () => {
  const accounts = [
    { id: 'a', name: 'BBCA', createdAt: '2019-03-04T01:00:00.000Z' },
    { id: 'b', name: 'BBCA', createdAt: '2021-07-15T01:00:00.000Z' },
    { id: 'c', name: 'BBCA old', createdAt: '2018-01-01T01:00:00.000Z' },
  ];
  it('keeps distinct names as they are', () => {
    expect(brokerlessNames(['c', 'a'], accounts, { a: 300_000_000, c: 100_000_000 })).toEqual(['BBCA old', 'BBCA']);
  });
  it('tells two holdings with one name apart by the shares each holds', () => {
    expect(brokerlessNames(['a', 'b'], accounts, { a: 300_000_000, b: 1_500_000_000 })).toEqual(['BBCA (300 shares)', 'BBCA (1.500 shares)']);
  });
  it('adds the day each was recorded when the shares match too', () => {
    expect(brokerlessNames(['a', 'b'], accounts, { a: 300_000_000, b: 300_000_000 })).toEqual([
      'BBCA (300 shares, recorded 4 Mar 2019)',
      'BBCA (300 shares, recorded 15 Jul 2021)',
    ]);
  });
  it('makes a note whose two names differ', () => {
    const note = brokerlessNote(brokerlessNames(['a', 'b'], accounts, { a: 300_000_000, b: 1_500_000_000 }), 'BBCA')!;
    expect(note).toBe('Held as BBCA twice with no broker named. This adds to BBCA (300 shares), the first recorded; to add to BBCA (1.500 shares) instead, record the buy on that holding’s page.');
  });
});

describe('landsOnNote (m6, m8)', () => {
  const accounts = [
    { id: 'a', name: 'BBCA', createdAt: '2019-03-04T01:00:00.000Z' },
    { id: 'b', name: 'BBCA', createdAt: '2021-07-15T01:00:00.000Z' },
  ];
  const positions = { a: { unitsMicro: 300_000_000 }, b: { unitsMicro: 1_500_000_000 } };
  it('names the holdings, told apart by the shares each holds, for a buy with no broker', () => {
    expect(landsOnNote(NO_BROKER_CHOICE, ['a', 'b'], accounts, positions, 'BBCA')).toBe(
      'Held as BBCA twice with no broker named. This adds to BBCA (300 shares), the first recorded; to add to BBCA (1.500 shares) instead, record the buy on that holding’s page.',
    );
  });
  it('says nothing for a buy kept at a broker, or a new one', () => {
    expect(landsOnNote('stockbit-id', ['a', 'b'], accounts, positions, 'BBCA')).toBeNull();
    expect(landsOnNote(NEW_BROKER, ['a'], accounts, positions, 'BBCA')).toBeNull();
  });
});

describe('planAddHolding with nothing bought yet', () => {
  it('adds the holding alone when Not recorded has nothing typed, and asks for figures once something is', () => {
    const empty = oneBuy('2026-09-21', 'IDR', { moneyId: NOT_RECORDED }, { brokerChoice: NO_BROKER_CHOICE });
    expect(plan1(bbca, empty, '2026-09-21', NOT_RECORDED)).toMatchObject({ broker: null, buys: [] });
    expect(() => plan1(bbca, { ...empty, purchases: [{ ...empty.purchases[0]!, quantity: '10' }] }, '2026-09-21', NOT_RECORDED)).toThrow('Enter the price per share');
  });
});

describe('a share bought now', () => {
  /* Invented figures: ten lots on a card, or from the broker's own cash. */
  const draft = oneBuy('2026-11-13', 'IDR', { quantity: '10', price: '4.120', moneyId: 'visa' }, { brokerChoice: 'rdn' });
  const card = { cashCurrency: 'IDR', isCard: true };
  const withPurchase = (patch: Partial<HoldingPurchase>) => ({ ...draft, purchases: [{ ...draft.purchases[0]!, ...patch }] });

  it('carries the category for points and the MCC when a card pays, as Trade does', () => {
    expect(plan1(bbca, withPurchase({ spendCategoryId: 'investments', mcc: ' 6211 ' }), '2026-11-13', 'visa', card).buys[0]!.buy).toMatchObject({
      cashAccountId: 'visa', grossMinor: 4_120_000, spendCategoryId: 'investments', mcc: '6211',
    });
  });

  it('leaves the card facts off a buy from an account', () => {
    const buy = plan1(bbca, withPurchase({ moneyId: 'rdn', spendCategoryId: 'investments', mcc: '6211' }), '2026-11-13', 'rdn', idr).buys[0]!.buy;
    expect(buy).not.toHaveProperty('spendCategoryId');
    expect(buy).not.toHaveProperty('mcc');
  });

  it('asks what paid, even before anything is typed, and refuses an account-paid purchase with nothing typed', () => {
    expect(() => plan1(bbca, withPurchase({ moneyId: '' }), '2026-11-13', '')).toThrow('Choose what paid for it');
    const blank = oneBuy('2026-11-13', 'IDR', {}, { brokerChoice: 'rdn' });
    expect(() => plan1(bbca, blank, '2026-11-13', '')).toThrow('Choose what paid for it');
    expect(() => plan1(bbca, blank, '2026-11-13', 'rdn', idr)).toThrow('Enter how many lots');
  });

  it('pays from the broker’s cash unless another account is picked, as Trade does', () => {
    const brokers = [{ id: 'rdn' }];
    expect(holdingPayer('', 'rdn', brokers)).toBe('rdn');
    expect(holdingPayer('visa', 'rdn', brokers)).toBe('visa');
    expect(holdingPayer(NOT_RECORDED, 'rdn', brokers)).toBe(NOT_RECORDED);
    // A broker not opened yet has no cash to pay from; nor does no broker at all.
    expect(holdingPayer('', NEW_BROKER, brokers)).toBe('');
    expect(holdingPayer('', NO_BROKER_CHOICE, brokers)).toBe('');
  });
});
