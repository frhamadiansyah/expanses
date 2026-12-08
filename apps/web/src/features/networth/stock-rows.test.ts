import { describe, expect, it } from 'vitest';
import type { AssetRow } from './asset-rows';
import { linesByStock } from './stock-rows';

const M = 1_000_000;

function row(accountId: string, over: Partial<AssetRow> = {}): AssetRow {
  return {
    accountId,
    name: accountId,
    planGroup: 'invest',
    valueMinor: 1000,
    currency: 'IDR',
    method: 'Units × price',
    coretax: '',
    stale: false,
    sold: false,
    due: false,
    pockets: null,
    missing: [],
    converted: false,
    kind: { key: 'stock', label: 'Listed shares' },
    section: 'invest',
    person: null,
    ...over,
  };
}

const securities = [
  { id: 'bbca', ticker: 'BBCA', name: 'Bank Central Asia', lotSize: 100 },
  { id: 'aapl', ticker: 'AAPL', name: 'Apple', lotSize: null },
  { id: 'named', ticker: null, name: 'Named', lotSize: null },
];

describe('linesByStock', () => {
  it('folds a stock held at two brokers into one line, by its ticker among the names, adding up value and units', () => {
    const rows = [row('bbca-stockbit', { name: 'BBCA · Stockbit', valueMinor: 10_944_000 }), row('aapl-1', { name: 'Zeta Apple', currency: 'USD' }), row('bbca-ajaib', { name: 'BBCA · Ajaib', valueMinor: 2_736_000 })];
    const lines = linesByStock('stock', rows, {
      links: [
        { accountId: 'bbca-stockbit', securityId: 'bbca', brokerAccountId: 'stockbit' },
        { accountId: 'bbca-ajaib', securityId: 'bbca', brokerAccountId: 'ajaib' },
        { accountId: 'aapl-1', securityId: 'aapl', brokerAccountId: 'stockbit' },
      ],
      securities,
      units: new Map([
        ['bbca-stockbit', 1200 * M],
        ['bbca-ajaib', 300 * M],
        ['aapl-1', 10 * M],
      ]),
    });
    expect(lines).toHaveLength(2);
    expect(lines[0]!.stock).toMatchObject({
      kind: 'stock',
      opensId: 'bbca',
      title: 'BBCA',
      subtitle: '15 lots · 2 brokers',
      valueMinor: 13_680_000,
      currency: 'IDR',
      stale: false,
    });
    expect(lines[0]!.stock!.rows.map((one) => one.accountId)).toEqual(['bbca-stockbit', 'bbca-ajaib']);
    // A stock at one broker stays as its holding's own row.
    expect(lines[1]!.row?.accountId).toBe('aapl-1');
  });

  it('says the holdings, not brokers, when both are kept at one place, and asks for a price when either does', () => {
    const lines = linesByStock('stock', [row('a'), row('b', { stale: true })], {
      links: [
        { accountId: 'a', securityId: 'aapl', brokerAccountId: null },
        { accountId: 'b', securityId: 'aapl', brokerAccountId: null },
      ],
      securities,
      units: new Map([
        ['a', 2 * M],
        ['b', 3 * M],
      ]),
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.stock).toMatchObject({ subtitle: '5 shares · 2 holdings', stale: true });
  });

  it('leaves sold holdings, unlinked or ticker-less holdings and other drawers as they are', () => {
    const links = [
      { accountId: 'live', securityId: 'bbca', brokerAccountId: 'x' },
      { accountId: 'sold', securityId: 'bbca', brokerAccountId: 'y' },
      { accountId: 'n1', securityId: 'named', brokerAccountId: 'x' },
      { accountId: 'n2', securityId: 'named', brokerAccountId: 'y' },
    ];
    const rows = [row('live'), row('sold', { sold: true, valueMinor: 0 }), row('n1'), row('n2'), row('loose')];
    const lines = linesByStock('stock', rows, { links, securities, units: new Map() });
    // Every line by its name (owner, 8 Dec 2026).
    expect(lines.map((line) => line.row?.accountId)).toEqual(['live', 'loose', 'n1', 'n2', 'sold']);
    // Another drawer is never read by stock, even when its rows are linked.
    const bonds = [row('live', { kind: { key: 'bond', label: 'Government bonds' } }), row('other', { kind: { key: 'bond', label: 'Government bonds' } })];
    const other = linesByStock('bond', bonds, { links: [...links, { accountId: 'other', securityId: 'bbca', brokerAccountId: 'y' }], securities, units: new Map() });
    expect(other.every((line) => line.row !== undefined)).toBe(true);
  });
});

// One fund to a name (owner, 8 Dec 2026): live funds named exactly alike, capitals and extra spaces aside, are one row.
describe('linesByStock, mutual funds', () => {
  const FUND = { key: 'fund', label: 'Mutual fund' };
  const fund = (accountId: string, name: string, over: Partial<AssetRow> = {}) => row(accountId, { name, kind: FUND, method: 'Money in', ...over });
  const HMM = 'Harbour Money Market';
  const places = new Map([
    ['mm-app', 'Fund App'],
    ['mm-bank', 'Northbank'],
    ['mm-third', 'Third Broker'],
  ]);
  const noLinks = { links: [], securities: [], units: new Map<string, number>(), places };

  it('folds funds of the same name into one line where the first stood, at both values added up, by nothing but the name', () => {
    const rows = [fund('mm-app', HMM, { valueMinor: 1_052_000 }), fund('loose', 'Other Fund', { valueMinor: 500_000 }), fund('mm-bank', HMM, { valueMinor: 2_340_000 })];
    const lines = linesByStock('fund', rows, noLinks);
    expect(lines).toHaveLength(2);
    expect(lines[0]!.stock).toMatchObject({ kind: 'fund', opensId: 'mm-app', title: HMM, subtitle: '2 places', valueMinor: 3_392_000, currency: 'IDR', stale: false });
    expect(lines[0]!.stock!.rows.map((one) => one.accountId)).toEqual(['mm-app', 'mm-bank']);
    // A fund of another name keeps its own row, opening its own page.
    expect(lines[1]!.row?.accountId).toBe('loose');
  });

  it('reads the name without its capitals or extra spaces, and draws it as the first place spells it', () => {
    const rows = [fund('mm-app', '  Harbour  Money Market '), fund('mm-bank', 'harbour money MARKET')];
    const lines = linesByStock('fund', rows, noLinks);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.stock).toMatchObject({ title: 'Harbour  Money Market', subtitle: '2 places' });
  });

  it('keeps funds of different names apart, even when an earlier "Same fund as" gave them one security', () => {
    const rows = [fund('mm-app', HMM), fund('mm-bank', 'Harbour MM at bank')];
    const tied = {
      ...noLinks,
      links: [
        { accountId: 'mm-app', securityId: 'mm', brokerAccountId: null },
        { accountId: 'mm-bank', securityId: 'mm', brokerAccountId: null },
      ],
      securities: [{ id: 'mm', ticker: null, name: HMM, lotSize: null }],
    };
    expect(linesByStock('fund', rows, tied).map((line) => line.row?.accountId)).toEqual(['mm-bank', 'mm-app']);
    // A rename apart ("Harbour Money Market Bareksa") splits a pair that was one.
    expect(linesByStock('fund', [fund('mm-app', HMM), fund('mm-bank', `${HMM} Bareksa`)], noLinks).every((line) => line.row)).toBe(true);
  });

  it('keeps a fund its own row when the other of its name is archived (not among the rows) or sold', () => {
    expect(linesByStock('fund', [fund('mm-app', HMM)], noLinks)).toEqual([{ row: expect.objectContaining({ accountId: 'mm-app' }) }]);
    const sold = linesByStock('fund', [fund('mm-app', HMM), fund('mm-bank', HMM, { sold: true, valueMinor: 0 })], noLinks);
    expect(sold.map((line) => line.row?.accountId)).toEqual(['mm-app', 'mm-bank']);
  });

  it('never folds another member’s shared fund into one of this phone’s, nor one name in two currencies', () => {
    const received = linesByStock('fund', [fund('mm-app', HMM), fund('item-1', HMM, { received: true, owner: 'partner' })], noLinks);
    expect(received.map((line) => line.row?.accountId)).toEqual(['mm-app', 'item-1']);
    const currencies = linesByStock('fund', [fund('mm-app', HMM), fund('mm-usd', HMM, { currency: 'USD' })], noLinks);
    expect(currencies.map((line) => line.row?.accountId)).toEqual(['mm-app', 'mm-usd']);
  });

  it('folds three places of one name into one line, and asks for a value when any does', () => {
    const rows = [fund('mm-app', HMM), fund('mm-bank', HMM, { stale: true }), fund('mm-third', HMM)];
    const lines = linesByStock('fund', rows, noLinks);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.stock).toMatchObject({ subtitle: '3 places', valueMinor: 3000, stale: true });
  });

  it('counts holdings, not places, when every place is the same institution or none is named', () => {
    const same = new Map([
      ['mm-app', 'Fund App'],
      ['mm-bank', 'fund app'],
    ]);
    expect(linesByStock('fund', [fund('mm-app', HMM), fund('mm-bank', HMM)], { ...noLinks, places: same })[0]!.stock!.subtitle).toBe('2 holdings');
    expect(linesByStock('fund', [fund('mm-app', HMM), fund('mm-bank', HMM)], { ...noLinks, places: undefined })[0]!.stock!.subtitle).toBe('2 holdings');
  });

  it('leaves listed shares of one name at two brokers apart unless one ticker links them', () => {
    const shares = [row('s1', { name: HMM }), row('s2', { name: HMM })];
    expect(linesByStock('stock', shares, noLinks).every((line) => line.row)).toBe(true);
  });
});
