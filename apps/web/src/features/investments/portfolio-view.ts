import { type AssetKind, formatMinor, gainBps, percentShares, portfolioSummary, type PortfolioSummary, type Position, sumToBase, unitsValueMinor } from '@expanses/core';
import type { AccountRow, AssetProfileRow, AssetValueRow, HoldingLinkRow, SecurityRow } from '@expanses/db';
import { brokerNameOf } from '../../lib/account-name';

export const NO_BROKER = 'none';
/** The key of a place a fund or bond is held at by name: an institution, not an account (0082). */
const PLACE = 'place:';
/** Unlinked holdings that belong on Investments. Gold and bonds stay on the Assets page (spec §7.1). */
const LISTED_KINDS: readonly AssetKind[] = ['stock', 'fund'];

export interface HoldingLine {
  accountId: string;
  name: string;
  brokerAccountId: string | null;
  brokerName: string;
  currency: string;
  unitsMicro: number;
  valueMinor: number;
  costMinor: number;
  /** The institution a fund or bond is held at, by name, when it is kept at no broker's account. */
  place: string | null;
  /** In base, each buy at its own day's rate; null for a foreign holding with no pinned base cost — never a zero. */
  costBaseMinor: number | null;
  /** The owner should type a fresh price — the Assets page's own flag. */
  stale: boolean;
}

export interface StockRow {
  key: string;
  /** A listed share's security; null for a mutual fund, which is one fund by its name alone (owner, 8 Dec 2026). */
  securityId: string | null;
  /** Set for an unlinked holding, and for a fund (its first place): its row opens the asset page, or the fund across its places. */
  accountId: string | null;
  /** A mutual fund: its places are the live funds named exactly alike (`fundNameKey`), whatever they are linked to. */
  fund: boolean;
  title: string;
  name: string;
  market: string | null;
  currency: string;
  lotSize: number | null;
  unitsMicro: number;
  valueMinor: number;
  costMinor: number;
  /** Null when any of its holdings' base cost is unknown. */
  costBaseMinor: number | null;
  /** In base through `sumToBase`; null when there is no rate for its currency. For ordering only — the row draws `approxLine`. */
  valueBaseMinor: number | null;
  gainBps: number | null;
  stale: boolean;
  holdings: HoldingLine[];
}

export interface BrokerRow {
  key: string;
  accountId: string | null;
  /** An institution a fund or bond is held at by name: a group of its own, with no page behind it. */
  place: boolean;
  name: string;
  holdings: HoldingLine[];
  /** The one currency every holding here is in, and their total in it — or both null when there are two. */
  currency: string | null;
  valueMinor: number | null;
  /** Everything here in base (`sumToBase`): null with the missing rates named, never the rest summed. */
  total: { totalMinor: number | null; missing: string[] };
  /** Null when any of its holdings' base cost is unknown. */
  costBaseMinor: number | null;
  /** Floor and remainder to the largest (the owner's ruling); null unless every broker could be added up. */
  sharePercent: number | null;
}

export interface PortfolioView {
  summary: PortfolioSummary;
  /** Holdings (by name) in another currency whose cost in base is not known: "Put in" names them rather than count 0. */
  costUnknown: string[];
  stocks: StockRow[];
  brokers: BrokerRow[];
}

export interface PortfolioInputs {
  values: readonly AssetValueRow[];
  profiles: readonly AssetProfileRow[];
  links: readonly HoldingLinkRow[];
  securities: readonly SecurityRow[];
  accounts: readonly AccountRow[];
  baseCosts: Readonly<Record<string, Position>>;
  baseCurrency: string;
  /** The rates this device holds for today (`useHeldRates`) — the ones the Assets page adds up with. */
  ratesToBase: Readonly<Record<string, number>>;
}

/**
 * Which place a holding is kept at: its broker's cash account, or — a fund or bond held by name (0082) — its
 * institution, one place however its name is cased. Holdings kept nowhere named share one key.
 */
export const placeKey = (h: Pick<HoldingLine, 'brokerAccountId' | 'place'>): string =>
  h.brokerAccountId ?? (h.place ? `${PLACE}${h.place.toLowerCase()}` : NO_BROKER);

/**
 * What makes two mutual funds one fund (owner, 8 Dec 2026): exactly the same name, capitals and extra spaces aside —
 * "harbour  money market " is "Harbour Money Market". Nothing is stored for it: renaming one to the other's name joins
 * them, renaming one apart splits them, and an older build that does not know the rule shows each place on its own.
 */
export const fundNameKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/**
 * The broker a holding's link names, as the broker's own account: a pocket's parent when the link names a pocket, so the
 * broker page, its cash and a holding's Broker row all read one account.
 */
export function brokerIdOf(id: string | null, accounts: readonly Pick<AccountRow, 'id' | 'parentId'>[]): string | null {
  if (!id) return null;
  return accounts.find((a) => a.id === id)?.parentId ?? id;
}

const byBaseValue = <T extends { valueBaseMinor: number | null }>(a: T, b: T) => (b.valueBaseMinor ?? -1) - (a.valueBaseMinor ?? -1);

export function portfolioView(p: PortfolioInputs): PortfolioView {
  const linkOf = new Map(p.links.map((l) => [l.accountId, l]));
  const securityOf = new Map(p.securities.map((s) => [s.id, s]));
  const kindOf = new Map(p.profiles.map((profile) => [profile.accountId, profile.assetKind]));
  const accountOf = new Map(p.accounts.map((a) => [a.id, a]));
  const placeOf = new Map(
    p.profiles
      .filter((profile) => (profile.assetKind === 'fund' || profile.assetKind === 'bond') && profile.coretaxFields?.inst?.trim())
      .map((profile) => [profile.accountId, profile.coretaxFields!.inst!.trim()]),
  );
  const inBase = (amounts: readonly { minor: number; currency: string }[]) => sumToBase({ amounts, baseCurrency: p.baseCurrency, ratesToBase: p.ratesToBase });

  const lines: (HoldingLine & { securityId: string | null })[] = [];
  for (const value of p.values) {
    // Held: units by a price, or — for a fund tracked by money — money still in it or a value left.
    const held = value.mode === 'market' ? (value.unitsMicro ?? 0) > 0 : value.mode === 'amount' && (value.valueMinor > 0 || value.costMinor > 0);
    if (!held) continue;
    const link = linkOf.get(value.accountId);
    if (!link?.securityId && !LISTED_KINDS.includes(kindOf.get(value.accountId) ?? 'other')) continue;
    // A link naming a pocket (an account that took a second currency became one) is kept at the pocket's parent: the
    // broker is one account, whose cash is its pockets.
    const brokerAccountId = brokerIdOf(link?.brokerAccountId ?? null, p.accounts);
    lines.push({
      accountId: value.accountId,
      name: value.name,
      securityId: link?.securityId ?? null,
      brokerAccountId,
      // A fund or a bond is held at an institution by name (0082); a share at its broker's cash account.
      brokerName: brokerAccountId ? ((accountOf.get(brokerAccountId) ? brokerNameOf(accountOf.get(brokerAccountId)!) : 'Broker')) : (placeOf.get(value.accountId) ?? 'No broker named'),
      place: brokerAccountId ? null : (placeOf.get(value.accountId) ?? null),
      currency: value.currency,
      unitsMicro: value.unitsMicro ?? 0,
      valueMinor: value.valueMinor,
      costMinor: value.costMinor,
      // A foreign holding's base cost is what its buys pinned; with none pinned it is unknown — unless it cost nothing.
      costBaseMinor:
        value.currency === p.baseCurrency ? value.costMinor : (p.baseCosts[value.accountId]?.costMinor ?? (value.costMinor === 0 ? 0 : null)),
      stale: value.stale,
    });
  }

  const stocksByKey = new Map<string, StockRow>();
  for (const line of lines) {
    // A fund is one fund by its name in one currency, never by a link: a tie "Same fund as" once made between two
    // names no longer holds them together, and the fund opens across its places by any one of them.
    const fund = kindOf.get(line.accountId) === 'fund';
    const key = fund ? `fund:${line.currency}:${fundNameKey(line.name)}` : (line.securityId ?? `account:${line.accountId}`);
    const securityId = fund ? null : line.securityId;
    const security = securityId ? securityOf.get(securityId) : undefined;
    const row = stocksByKey.get(key) ?? {
      key, securityId, accountId: securityId ? null : line.accountId, fund,
      title: security ? (security.ticker ?? security.name) : line.name, name: security?.name ?? line.name, market: security?.market || null,
      currency: line.currency, lotSize: security?.lotSize ?? null, unitsMicro: 0, valueMinor: 0, costMinor: 0, costBaseMinor: 0,
      valueBaseMinor: null, gainBps: null, stale: false, holdings: [],
    };
    // One security, one currency (linkHolding refuses another), and a fund's key holds its currency: same-currency sums.
    row.unitsMicro += line.unitsMicro;
    row.valueMinor += line.valueMinor;
    row.costMinor += line.costMinor;
    row.costBaseMinor = addKnown(row.costBaseMinor, line.costBaseMinor);
    row.stale ||= line.stale;
    row.holdings.push(line);
    stocksByKey.set(key, row);
  }
  const stocks = [...stocksByKey.values()].map((row) => ({
    ...row,
    valueBaseMinor: inBase([{ minor: row.valueMinor, currency: row.currency }]).totalMinor,
    gainBps: gainBps(row.valueMinor, row.costMinor),
  }));
  stocks.sort((a, b) => byBaseValue(a, b) || a.title.localeCompare(b.title));

  const brokersByKey = new Map<string, HoldingLine[]>();
  for (const line of lines) {
    const key = placeKey(line);
    brokersByKey.set(key, [...(brokersByKey.get(key) ?? []), line]);
  }
  const brokers: BrokerRow[] = [...brokersByKey].map(([key, holdings]) => {
    const currencies = new Set(holdings.map((h) => h.currency));
    const single = currencies.size === 1 ? [...currencies][0]! : null;
    return {
      key,
      accountId: key === NO_BROKER || key.startsWith(PLACE) ? null : key,
      place: key.startsWith(PLACE),
      name: holdings[0]!.brokerName,
      holdings,
      currency: single,
      valueMinor: single ? holdings.reduce((sum, h) => sum + h.valueMinor, 0) : null,
      total: inBase(holdings.map((h) => ({ minor: h.valueMinor, currency: h.currency }))),
      costBaseMinor: holdings.reduce<number | null>((sum, h) => addKnown(sum, h.costBaseMinor), 0),
      sharePercent: null,
    };
  });
  const byTotal = (a: BrokerRow, b: BrokerRow) => (b.total.totalMinor ?? -1) - (a.total.totalMinor ?? -1);
  brokers.sort((a, b) => byTotal(a, b) || a.name.localeCompare(b.name));
  // A share is of a whole: with any broker unconvertible there is no whole, so no broker gets a share.
  if (brokers.every((b) => b.total.totalMinor !== null)) {
    percentShares(brokers.map((b) => b.total.totalMinor!)).forEach((share, i) => {
      brokers[i]!.sharePercent = share;
    });
  }

  return {
    summary: portfolioSummary(lines.map((l) => ({ currency: l.currency, valueMinor: l.valueMinor, costMinor: l.costMinor, costBaseMinor: l.costBaseMinor })), p.baseCurrency, p.ratesToBase),
    costUnknown: lines.filter((l) => l.costBaseMinor === null).map((l) => l.name),
    stocks,
    brokers,
  };
}

/** A sum that stays unknown once any part of it is. */
const addKnown = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b);

/** "Put in": the figure, or — when a foreign holding's base cost is not known — the words naming it, never a zero. */
export function putInLine(costBaseMinor: number | null, unknown: readonly string[], base: string): string {
  if (costBaseMinor !== null) return formatMinor(costBaseMinor, base);
  return `Not known — no ${base} cost for ${unknown.join(', ')}`;
}

/** The price page's "This changes": each holding at the new price, and its move from the last one. */
export function priceChangeLines(holdings: readonly HoldingLine[], lastPriceMicro: number | null, newPriceMicro: number) {
  return holdings.map((holding) => {
    const valueMinor = unitsValueMinor(holding.unitsMicro, newPriceMicro);
    return { holding, valueMinor, changeMinor: lastPriceMicro === null ? null : valueMinor - unitsValueMinor(holding.unitsMicro, lastPriceMicro) };
  });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "8 Mar 2025" — built by hand, since en-GB writes "Sept" on some engines and the day must never shift a zone. */
export const dayLabel = (isoDay: string): string => `${Number(isoDay.slice(8, 10))} ${MONTHS[Number(isoDay.slice(5, 7)) - 1]} ${isoDay.slice(0, 4)}`;

/**
 * Where a stock is kept, in words: one broker by name, several counted. Two holdings with no broker named are two
 * holdings, never two brokers — each is still its own line on the stock page until it is told where it is kept.
 */
export function keptAt(row: StockRow): string {
  const brokers = new Set(row.holdings.map((h) => h.brokerAccountId ?? NO_BROKER));
  if (brokers.size > 1) return `${brokers.size} brokers`;
  const one = row.holdings[0]!.brokerName;
  return row.holdings.length > 1 ? `${one} · ${row.holdings.length} holdings` : one;
}

/**
 * Where a fund is held, in words: the places counted, or — every holding at one institution — that institution and the
 * holdings counted. A place is an institution's name, never the bank account a fund was once linked to.
 */
export function heldAtPlaces(row: Pick<StockRow, 'holdings'>): string {
  const places = new Set(row.holdings.map(placeKey)).size;
  if (places > 1) return `${places} places`;
  return [row.holdings[0]!.place, `${row.holdings.length} holdings`].filter(Boolean).join(' · ');
}
