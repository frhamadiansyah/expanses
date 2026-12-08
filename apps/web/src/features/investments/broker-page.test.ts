import type { AccountRow, AssetProfileRow, AssetValueRow, HoldingLinkRow, SecurityRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { tradeCashDefault } from '../networth/trade-cash-default';
import { BROKER_CASH_LINE, tradeDestination } from './BrokerPage';
import { brokerIdOf, NO_BROKER, portfolioView } from './portfolio-view';
import { brokerPageModel, brokerTotal, brokerTradeChoices } from './security-view';

/*
 * The broker page (owner, 8 Dec 2026): total = holdings + the broker's cash; Buy lists every holding here, Sell only
 * those with something to sell; each opens the holding's own form, whose Paid with / Into starts on this broker's
 * cash. Invented data: broker "Contoh Sekuritas", its cash at "Bank Contoh", two holdings and one kept nowhere.
 */
const value = (accountId: string, name: string, currency: string, units: number, valueMinor: number, costMinor: number, mode: 'market' | 'amount' = 'market'): AssetValueRow =>
  ({ accountId, name, currency, planGroup: 'invest', mode, unitsMicro: units * 1_000_000, stale: false, valueMinor, costMinor, source: 'price', asOf: '2026-11-30' }) as AssetValueRow;
const security = (id: string, ticker: string, currency: string): SecurityRow => ({ id, ticker, name: ticker, market: 'IDX', currency, lotSize: 100, kind: 'share', source: 'catalogue' });
const link = (accountId: string, securityId: string | null, brokerAccountId: string | null): HoldingLinkRow => ({ accountId, securityId, brokerAccountId });
const account = (id: string, name: string, typedName: string, currency: string, parentId: string | null = null, subtype = 'fund') =>
  ({ id, name, typedName, currency, kind: 'asset', subtype, parentId, archivedAt: null }) as AccountRow;

const accounts = [
  account('cs', 'Bank Contoh', 'Contoh Sekuritas', 'IDR'),
  account('empty', 'Bank Lain', 'Sekuritas Kosong', 'IDR'),
  account('bca', 'Bank Biasa', 'Bank Biasa', 'IDR', null, 'current'),
];
const view = portfolioView({
  values: [
    value('ctoh', 'Contoh Tbk', 'IDR', 270, 2_810_000, 2_340_000),
    value('rdc', 'Reksa Dana Contoh', 'IDR', 0, 4_730_000, 4_500_000, 'amount'),
    value('lone', 'Saham Sendiri', 'IDR', 40, 615_000, 580_000),
  ],
  profiles: [{ accountId: 'rdc', assetKind: 'fund' } as AssetProfileRow, { accountId: 'ctoh', assetKind: 'stock' } as AssetProfileRow, { accountId: 'lone', assetKind: 'stock' } as AssetProfileRow],
  links: [link('ctoh', 'ctoh-s', 'cs'), link('rdc', null, 'cs'), link('lone', 'lone-s', null)],
  securities: [security('ctoh-s', 'CTOH', 'IDR'), security('lone-s', 'SNDR', 'IDR')],
  accounts,
  baseCosts: {},
  baseCurrency: 'IDR',
  ratesToBase: {},
});

describe('the broker page', () => {
  it('totals the holdings here and the broker’s cash, with each part', () => {
    const model = brokerPageModel({ view, key: 'cs', accounts, balances: { cs: 3_960_000 }, base: 'IDR' })!;
    expect(model.broker.name).toBe('Contoh Sekuritas');
    expect(model.cash).toEqual([{ accountId: 'cs', label: 'Cash idle', title: 'Bank Contoh', currency: 'IDR', minor: 3_960_000 }]);
    expect(brokerTotal(model.broker, model.cash, 'IDR', {})).toEqual({ currency: 'IDR', totalMinor: 11_500_000, holdingsMinor: 7_540_000, cashMinor: 3_960_000, missing: [] });
  });

  it('a page of holdings kept with no broker has no cash: its total is the holdings alone', () => {
    const model = brokerPageModel({ view, key: NO_BROKER, accounts, balances: { cs: 3_960_000 }, base: 'IDR' })!;
    expect(model.cash).toEqual([]);
    expect(brokerTotal(model.broker, model.cash, 'IDR', {})).toMatchObject({ totalMinor: 615_000, holdingsMinor: 615_000, cashMinor: 0 });
  });

  it('a broker’s cash account that keeps nothing still opens, with its cash as the whole total', () => {
    const model = brokerPageModel({ view, key: 'empty', accounts, balances: { empty: 125_000 }, base: 'IDR' })!;
    expect(model.broker.name).toBe('Sekuritas Kosong');
    expect(model.rows).toEqual([]);
    expect(brokerTotal(model.broker, model.cash, 'IDR', {})).toMatchObject({ totalMinor: 125_000, holdingsMinor: 0, cashMinor: 125_000 });
    // Any other account is no broker.
    expect(brokerPageModel({ view, key: 'bca', accounts, balances: {}, base: 'IDR' })).toBeNull();
  });

  it('adds cash in another currency in base, each part too, or names the rate it lacks', () => {
    const cash = [{ currency: 'USD', minor: 10_000 }];
    const broker = { holdings: view.brokers.find((b) => b.key === 'cs')!.holdings };
    expect(brokerTotal(broker, cash, 'IDR', { USD: 16_000 })).toEqual({ currency: null, totalMinor: 9_140_000, holdingsMinor: 7_540_000, cashMinor: 1_600_000, missing: [] });
    expect(brokerTotal(broker, cash, 'IDR', {})).toEqual({ currency: null, totalMinor: null, holdingsMinor: null, cashMinor: null, missing: ['USD'] });
    // A pocket at 0 is no second currency.
    expect(brokerTotal(broker, [{ currency: 'USD', minor: 0 }], 'IDR', {})).toMatchObject({ currency: 'IDR', totalMinor: 7_540_000 });
  });
});

describe('Buy and Sell from the broker page', () => {
  const model = brokerPageModel({ view, key: 'cs', accounts, balances: { cs: 3_960_000 }, base: 'IDR' })!;

  it('Buy lists every holding here; Sell only those with something to sell, never one at another broker', () => {
    expect(brokerTradeChoices(model.rows, 'buy').map((r) => r.holding.accountId).sort()).toEqual(['ctoh', 'rdc']);
    expect(brokerTradeChoices(model.rows, 'sell').map((r) => r.holding.accountId).sort()).toEqual(['ctoh', 'rdc']);
    const emptied = model.rows.map((r) => (r.holding.accountId === 'rdc' ? { ...r, holding: { ...r.holding, unitsMicro: 0, valueMinor: 0 } } : r));
    expect(brokerTradeChoices(emptied, 'sell').map((r) => r.holding.accountId)).toEqual(['ctoh']);
  });

  it('the form opened for a holding here starts Paid with (buy) and Into (sell) on this broker’s cash', () => {
    const choices = accounts.filter((a) => a.subtype !== 'fund' || a.id === 'cs');
    for (const row of brokerTradeChoices(model.rows, 'buy')) {
      expect(row.holding.brokerAccountId).toBe('cs');
      // Even when its last trade was paid from another account: the broker it is kept at wins.
      const trades = [{ kind: 'buy' as const, cashAccountId: 'bca', occurredOn: '2026-10-01', createdAt: '2026-10-01T09:00:00Z' }];
      expect(tradeCashDefault({ choices, linkedId: row.holding.brokerAccountId, trades })).toBe('cs');
    }
  });

  it('picking a holding opens its own page with its Buy or Sell sheet open', () => {
    expect(tradeDestination('ctoh', 'sell')).toEqual({ to: '/net-worth/assets/$accountId', params: { accountId: 'ctoh' }, search: { do: 'sell' } });
    expect(tradeDestination('rdc', 'buy').search).toEqual({ do: 'buy' });
  });

  it('the cash row’s line names no one', () => {
    expect(BROKER_CASH_LINE).toBe('Fund account · cash for trades');
    expect(BROKER_CASH_LINE).not.toMatch(/\byou(r)?\b/i);
  });

  it('a holding kept with no broker leaves Paid with for the form to ask, or its last trade’s account', () => {
    const none = brokerPageModel({ view, key: NO_BROKER, accounts, balances: {}, base: 'IDR' })!;
    const lone = none.rows[0]!.holding;
    expect(tradeCashDefault({ choices: accounts, linkedId: lone.brokerAccountId, trades: [] })).toBeNull();
  });
});

describe('a holding linked to a pocket', () => {
  it('is kept at the pocket’s parent: one broker, its cash the pockets', () => {
    const withPockets = [
      account('px', 'Bank Saku', 'Sekuritas Saku', 'IDR'),
      account('px-idr', 'Bank Saku', 'Sekuritas Saku', 'IDR', 'px'),
      account('px-usd', 'Bank Saku', 'Sekuritas Saku', 'USD', 'px'),
    ];
    expect(brokerIdOf('px-usd', withPockets)).toBe('px');
    expect(brokerIdOf('px', withPockets)).toBe('px');
    expect(brokerIdOf(null, withPockets)).toBeNull();
    const pocketed = portfolioView({
      values: [value('saku', 'Saham Saku', 'IDR', 10, 900_000, 800_000)],
      profiles: [{ accountId: 'saku', assetKind: 'stock' } as AssetProfileRow],
      links: [link('saku', 'saku-s', 'px-idr')],
      securities: [security('saku-s', 'SAKU', 'IDR')],
      accounts: withPockets,
      baseCosts: {},
      baseCurrency: 'IDR',
      ratesToBase: {},
    });
    expect(pocketed.brokers.map((b) => b.key)).toEqual(['px']);
    const model = brokerPageModel({ view: pocketed, key: 'px', accounts: withPockets, balances: { 'px-idr': 50_000, 'px-usd': 0 }, base: 'IDR' })!;
    expect(model.cash.map((c) => c.accountId)).toEqual(['px-idr', 'px-usd']);
    expect(brokerTotal(model.broker, model.cash, 'IDR', {})).toMatchObject({ currency: 'IDR', totalMinor: 950_000 });
  });
});
