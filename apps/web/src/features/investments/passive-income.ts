import { couponDatesBetween, type DividendHolding, dividendView, type DividendView, holdingPositionAfter, isoDate, yahooSymbol } from '@expanses/core';
import type { TradeRow } from '@expanses/db';
import { useMemo } from 'react';
import { useApp } from '../../app/context';
import { useAssetValues, useBondCoupons, useTrades } from '../networth/queries';
import { useDividendHistory } from '../prices/yahoo';
import { dividendPayments, type PaymentsYear, type RecordedIncome } from './dividend-payments';
import { usePortfolio } from './queries';

const DAY = 86_400_000;
export const shiftDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/**
 * What the shares and bonds held today pay (`dividendView`): each listed stock's dividend history (Yahoo's, read once a
 * day on this device) and each bond's coupons from the terms on its Settings, on the units held each day. The Passive
 * income page draws it whole; Financial health's Passive income card reads its year (`yearMinor`), so the two always
 * show the same figure.
 */
export function usePassiveIncome() {
  const { ws } = useApp();
  const base = ws.baseCurrency;
  const today = isoDate();
  const { view: portfolio, rates, securities, isPending, error } = usePortfolio();
  const trades = useTrades();

  // Only stocks Yahoo knows: a fund or a share named by hand has no ticker there.
  const listed = useMemo(() => {
    const byId = new Map(securities.map((s) => [s.id, s]));
    return (portfolio?.stocks ?? []).flatMap((row) => {
      const security = row.securityId ? byId.get(row.securityId) : undefined;
      return security && yahooSymbol(security) ? [{ row, security }] : [];
    });
  }, [portfolio, securities]);
  const history = useDividendHistory(listed.map((l) => l.security));
  // Bonds with coupon terms pay too: their schedule, from the terms on their Settings, on the par held each day.
  const couponTerms = useBondCoupons();
  const values = useAssetValues();
  const bonds = useMemo(
    () =>
      Object.values(couponTerms.data ?? {}).flatMap((term) => {
        const value = (values.data ?? []).find((row) => row.accountId === term.accountId);
        return value ? [{ term, value }] : [];
      }),
    [couponTerms.data, values.data],
  );
  const bondIds = useMemo(() => new Set(bonds.map((b) => b.term.accountId)), [bonds]);

  /*
   * Every payer the history knows, with what it pays by: each listed share across all its holdings, and each bond with
   * coupon terms. `dividendView` reads them for the hero; the Payments list (`dividendPayments`) reads them with the
   * holdings each records its payments on, and a bond's tax from its terms.
   */
  const payers = useMemo((): { holding: DividendHolding; accountIds: string[]; kind: 'dividend' | 'coupon'; taxBps: number | null }[] | null => {
    if (!portfolio || !trades.data || !history.data) return null;
    const byAccount = new Map<string, TradeRow[]>();
    for (const trade of trades.data) byAccount.set(trade.accountId, [...(byAccount.get(trade.accountId) ?? []), trade]);
    const out: { holding: DividendHolding; accountIds: string[]; kind: 'dividend' | 'coupon'; taxBps: number | null }[] = listed.map(({ row, security }) => ({
      holding: {
        securityId: security.id,
        title: row.title,
        currency: row.currency,
        unitsMicro: row.unitsMicro,
        unitsOn: (date) => row.holdings.reduce((sum, h) => sum + holdingPositionAfter(byAccount.get(h.accountId) ?? [], date).unitsMicro, 0),
        costBaseMinor: row.costBaseMinor,
        valueBaseMinor: row.valueBaseMinor,
        payments: history.data[security.id] ?? null,
      },
      accountIds: row.holdings.map((h) => h.accountId),
      kind: 'dividend',
      taxBps: null,
    }));
    for (const { term, value } of bonds) {
      // A coupon per unit of par: the rate a year over the payments a year. Two years back and the year ahead cover
      // every reading the page makes — the last 12 months, this year and last.
      const perUnit = term.rateBps / 10_000 / term.perYear;
      const dates = couponDatesBetween({ nextOn: term.nextOn, perYear: term.perYear, payDay: term.payDay, maturesOn: term.maturesOn, from: shiftDays(today, -800), to: today });
      const own = byAccount.get(term.accountId) ?? [];
      out.push({
        holding: {
          securityId: term.accountId,
          title: value.name,
          currency: value.currency,
          unitsMicro: holdingPositionAfter(own, today).unitsMicro,
          unitsOn: (date) => holdingPositionAfter(own, date).unitsMicro,
          costBaseMinor: value.currency === base ? value.costMinor : null,
          valueBaseMinor: value.currency === base ? value.valueMinor : null,
          payments: dates.map((exDate) => ({ exDate, perShare: perUnit })),
        },
        accountIds: [term.accountId],
        kind: 'coupon',
        taxBps: term.taxBps,
      });
    }
    return out;
  }, [portfolio, trades.data, history.data, listed, bonds, today, base]);

  const view = useMemo(
    (): DividendView | null => (payers ? dividendView({ holdings: payers.map((p) => p.holding), today, baseCurrency: base, ratesToBase: rates }) : null),
    [payers, today, base, rates],
  );

  return { view, payers, listed, bonds, bondIds, portfolio, rates, isPending, error, trades, couponTermsLoaded: couponTerms.data !== undefined };
}

/**
 * The year's payments (owner, 7 Dec 2026, "build d1"): each payer's expected dividends and coupons set against every
 * payment recorded on a holding, by `dividendPayments`' rules — matched, late, received, still to come, by the month
 * the money arrives. A payment recorded on a holding no history knows (a fund named by hand) is named by its holding.
 * Read off the page's own `usePassiveIncome`, so the history is walked once.
 */
export function useDividendPayments({ payers, rates, trades }: Pick<ReturnType<typeof usePassiveIncome>, 'payers' | 'rates' | 'trades'>): PaymentsYear | null {
  const { ws } = useApp();
  const values = useAssetValues();
  return useMemo(() => {
    if (!payers || !trades.data) return null;
    const recorded: RecordedIncome[] = trades.data
      .filter((t) => t.kind === 'income')
      .map((t) => ({ id: t.id, accountId: t.accountId, occurredOn: t.occurredOn, grossMinor: t.grossMinor, taxMinor: t.taxMinor, cashAccountId: t.cashAccountId, transactionId: t.transactionId }));
    return dividendPayments({
      payers: payers.map(({ holding, accountIds, kind, taxBps }) => ({
        key: holding.securityId,
        title: holding.title,
        currency: holding.currency,
        kind,
        accountIds,
        unitsMicro: holding.unitsMicro,
        unitsOn: holding.unitsOn,
        payments: holding.payments,
        taxBps,
      })),
      recorded,
      holdingOf: (accountId) => {
        const row = (values.data ?? []).find((v) => v.accountId === accountId);
        return row ? { title: row.name, currency: row.currency } : undefined;
      },
      today: isoDate(),
      baseCurrency: ws.baseCurrency,
      ratesToBase: rates,
    });
  }, [payers, trades.data, values.data, ws.baseCurrency, rates]);
}
