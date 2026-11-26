import { isoDate, payPeriodOf, untilPayday, type UntilPayday } from '@expanses/core';
import { instalmentSpendingIn, listTransactionsIn, potAdditionIdsOf, untilPaydayFor } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useApp } from '../../app/context';
import { useAccounts } from '../../lib/queries';
import { useCardsWithArchived, useRowDigits } from '../cards/card-queries';
import { buildRows, instalmentRows, markSpread } from '../transactions/list-model';
import { type PotRow, potRowsOf, salaryCategoryIds } from './until-payday-model';

/** A period is a month at most: room for every row of a busy one, where a list's page stops at 500. */
const PERIOD_LIMIT = 5000;

/** The open workspace's Until payday settings and the side income added to its pot (0136); nothing set up until saved. */
export function useUntilPaydaySettings() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['until-payday', ws.workspaceId, ws.bookId ?? null], queryFn: () => untilPaydayFor(database, ws) });
}

export type UntilPaydayView = UntilPayday & {
  /** The rows taken from the pot so far and the period's side income, with the list rows they came from. */
  countedRows: PotRow[];
  sideRows: (PotRow & { added: boolean })[];
  currency: string;
};

/**
 * Until payday for today: the settings, the pay period's rows read as Cashflow reads them (`buildRows`, card plans
 * counted Each month included), and the sums core makes of them. `view` is null while Until payday is not set up.
 */
export function useUntilPayday(): { ready: boolean; setUp: boolean; view: UntilPaydayView | null } {
  const { database, ws } = useApp();
  const today = isoDate();
  const saved = useUntilPaydaySettings();
  const settings = saved.data?.settings ?? null;
  const period = settings ? payPeriodOf(today, settings.day, settings.weekend) : null;
  const accounts = useAccounts();
  const cards = useCardsWithArchived();
  const digits = useRowDigits();
  const read = useQuery({
    queryKey: ['until-payday-rows', ws.workspaceId, ws.bookId ?? null, period?.from ?? null, period?.to ?? null, settings?.leaveOutEvents ?? true],
    enabled: period !== null,
    queryFn: async () => {
      const { from, to } = period!;
      const list = await listTransactionsIn(database, ws, { from, to, limit: PERIOD_LIMIT });
      const instalments = await instalmentSpendingIn(database, ws, from, to, { excludeEvents: settings!.leaveOutEvents, billMonths: true });
      // Income rows are the ones that may be added to the pot: each known by its lineage, the same on both phones.
      const earning = list.transactions.filter((tx) => tx.entries.some((entry) => entry.accountKind === 'income')).map((tx) => tx.id);
      const ids = await potAdditionIdsOf(database, earning);
      return { transactions: list.transactions, currency: list.currency, instalments, ids };
    },
  });
  if (!saved.isSuccess) return { ready: false, setUp: false, view: null };
  if (!settings) return { ready: true, setUp: false, view: null };
  if (!read.data || !accounts.isSuccess || !cards.isSuccess) return { ready: false, setUp: true, view: null };

  const all = accounts.data;
  const { transactions, currency, instalments, ids } = read.data;
  const spreadOver = new Map(Object.entries(instalments.spreadMonths));
  const rows = [...markSpread(buildRows(transactions, [], all, cards.data, digits, ws.bookId), spreadOver), ...instalmentRows(instalments, all, currency)];
  const potRows = potRowsOf(rows, salaryCategoryIds(all), (id) => ids.get(id) ?? id);
  const sums = untilPayday({ today, settings, rows: potRows, added: saved.data.added });
  // Core hands back the rows it was given (with `added` spread onto the side income), so each still carries its list row.
  const countedRows = sums.counted as PotRow[];
  const sideRows = sums.sideIncome as (PotRow & { added: boolean })[];
  return { ready: true, setUp: true, view: { ...sums, countedRows, sideRows, currency } };
}
