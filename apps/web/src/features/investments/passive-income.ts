import { couponDatesBetween, type DividendHolding, dividendView, type DividendView, holdingPositionAfter, isoDate, yahooSymbol } from '@expanses/core';
import type { TradeRow } from '@expanses/db';
import { useMemo } from 'react';
import { useApp } from '../../app/context';
import { useAssetValues, useBondCoupons, useTrades } from '../networth/queries';
import { useDividendHistory } from '../prices/yahoo';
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

  const view = useMemo((): DividendView | null => {
    if (!portfolio || !trades.data || !history.data) return null;
    const byAccount = new Map<string, TradeRow[]>();
    for (const trade of trades.data) byAccount.set(trade.accountId, [...(byAccount.get(trade.accountId) ?? []), trade]);
    const holdings: DividendHolding[] = listed.map(({ row, security }) => ({
      securityId: security.id,
      title: row.title,
      currency: row.currency,
      unitsMicro: row.unitsMicro,
      unitsOn: (date) => row.holdings.reduce((sum, h) => sum + holdingPositionAfter(byAccount.get(h.accountId) ?? [], date).unitsMicro, 0),
      costBaseMinor: row.costBaseMinor,
      valueBaseMinor: row.valueBaseMinor,
      payments: history.data[security.id] ?? null,
    }));
    for (const { term, value } of bonds) {
      // A coupon per unit of par: the rate a year over the payments a year. Two years back and the year ahead cover
      // every reading the page makes — the last 12 months, this year and last.
      const perUnit = term.rateBps / 10_000 / term.perYear;
      const dates = couponDatesBetween({ nextOn: term.nextOn, perYear: term.perYear, payDay: term.payDay, maturesOn: term.maturesOn, from: shiftDays(today, -800), to: today });
      const own = byAccount.get(term.accountId) ?? [];
      holdings.push({
        securityId: term.accountId,
        title: value.name,
        currency: value.currency,
        unitsMicro: holdingPositionAfter(own, today).unitsMicro,
        unitsOn: (date) => holdingPositionAfter(own, date).unitsMicro,
        costBaseMinor: value.currency === base ? value.costMinor : null,
        valueBaseMinor: value.currency === base ? value.valueMinor : null,
        payments: dates.map((exDate) => ({ exDate, perShare: perUnit })),
      });
    }
    return dividendView({ holdings, today, baseCurrency: base, ratesToBase: rates });
  }, [portfolio, trades.data, history.data, listed, bonds, today, base, rates]);

  return { view, listed, bonds, bondIds, portfolio, rates, isPending, error, trades, couponTermsLoaded: couponTerms.data !== undefined };
}
