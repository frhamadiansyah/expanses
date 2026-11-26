import { isPaydayDay, isPaydayPotSource, isPaydayWeekend, type PaydayPotSource, type PaydaySettings, type PotAddition, withAddition } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { lineageOfTransaction, withCapture } from '../sync/capture';

/*
 * Until payday (0136): the pot's settings and the side income added to it, the workspace's own — the book's fields, so
 * both phones of a shared workspace read the same pot (synced as the book entity's `payday*` fields). Read and written by
 * name, never through the books table: a database stopped before 0136 has no such columns, and there Until payday is
 * simply not set up.
 */

export class UntilPaydayError extends Error {
  constructor(
    readonly code: 'NO_WORKSPACE' | 'NO_COLUMN' | 'BAD_DAY' | 'BAD_WEEKEND' | 'BAD_POT' | 'BAD_SOURCE' | 'NOT_FOUND',
    message: string,
  ) {
    super(message);
    this.name = 'UntilPaydayError';
  }
}

const paydayColumns = new WeakMap<Db, boolean>();

/** Whether migration 0136 has run. A positive answer is kept per handle: the columns never go once made. */
export async function paydayColumnsExist(db: Db): Promise<boolean> {
  if (paydayColumns.get(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('books') WHERE name = 'payday_added'`);
  if (rows.length > 0) paydayColumns.set(db, true);
  return rows.length > 0;
}

const potSourceColumn = new WeakMap<Db, boolean>();

/** Whether migration 0137 (the pot's source) has run; kept per handle once it has. */
export async function potSourceColumnExists(db: Db): Promise<boolean> {
  if (potSourceColumn.get(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('books') WHERE name = 'payday_pot_source'`);
  if (rows.length > 0) potSourceColumn.set(db, true);
  return rows.length > 0;
}

export interface UntilPaydayRead {
  /**
   * Null while Until payday is not set up: no payday, or no pot yet (Manual), or a value this build does not read. An
   * Automatic pot needs no typed figure: `potMinor` is then 0 when none was ever typed.
   */
  settings: PaydaySettings | null;
  /** The side income added to the pot, by the id `potAdditionIdsOf` gives a row. */
  added: PotAddition[];
}

/** The stored list, read leniently: anything that is not a list of { id, on } reads as nothing added. */
function readAdded(raw: unknown): PotAddition[] {
  try {
    const list = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(list)) return [];
    return list.flatMap((each): PotAddition[] =>
      each && typeof each === 'object' && typeof (each as PotAddition).id === 'string' && typeof (each as PotAddition).on === 'string' ? [{ id: (each as PotAddition).id, on: (each as PotAddition).on }] : [],
    );
  } catch {
    return [];
  }
}

/** The open workspace's Until payday; nothing set up when none is open (an owner-wide read) or before 0136. */
export async function untilPaydayFor(database: Database, ws: WorkspaceContext): Promise<UntilPaydayRead> {
  if (!ws.bookId || !(await paydayColumnsExist(database.db))) return { settings: null, added: [] };
  // Before 0137 every pot is Manual: the column is read as 'manual' rather than asked for.
  const source = (await potSourceColumnExists(database.db)) ? sql`payday_pot_source` : sql`'manual'`;
  const [row] = await database.db.values<[unknown, unknown, unknown, unknown, unknown, unknown, unknown]>(sql`
    SELECT payday_day, payday_weekend, payday_pot_minor, payday_leave_out_bills, payday_leave_out_events, payday_added, ${source}
    FROM books WHERE id = ${ws.bookId} AND workspace_id = ${ws.workspaceId}`);
  if (!row) return { settings: null, added: [] };
  const [day, weekend, pot, bills, events, added, rawSource] = row;
  const potSource: PaydayPotSource = isPaydayPotSource(rawSource) ? rawSource : 'manual';
  const potMinor = pot === null ? null : Number(pot);
  const typed = potMinor !== null && Number.isSafeInteger(potMinor) && potMinor >= 0;
  const settings: PaydaySettings | null =
    isPaydayDay(day === null ? null : Number(day)) && (typed || potSource === 'automatic')
      ? {
          day: Number(day),
          weekend: isPaydayWeekend(weekend) ? weekend : 'before',
          potMinor: typed ? potMinor! : 0,
          potSource,
          leaveOutBills: Number(bills) !== 0,
          leaveOutEvents: Number(events) !== 0,
        }
      : null;
  return { settings, added: readAdded(added) };
}

async function writable(database: Database, ws: WorkspaceContext): Promise<string> {
  if (!ws.bookId) throw new UntilPaydayError('NO_WORKSPACE', 'Open a workspace to set up Until payday');
  if (!(await paydayColumnsExist(database.db))) throw new UntilPaydayError('NO_COLUMN', 'This database is too old to keep the setting; reopen the app to update it');
  const [row] = await database.db.values(sql`SELECT 1 FROM books WHERE id = ${ws.bookId} AND workspace_id = ${ws.workspaceId}`);
  if (!row) throw new UntilPaydayError('NOT_FOUND', 'That workspace is not here');
  return ws.bookId;
}

/**
 * What Save keeps: the settings, the pot as typed — null with Automatic when nothing valid is typed, which keeps the one
 * held (so going back to Manual finds it) — and the pot's source, Manual unless said.
 */
export type UntilPaydaySave = Omit<PaydaySettings, 'potMinor' | 'potSource'> & { potMinor: number | null; potSource?: PaydayPotSource };

/** Keeps the open workspace's Until payday settings. In a shared workspace they are the book's, so both phones follow. */
export async function saveUntilPayday(database: Database, ws: WorkspaceContext, settings: UntilPaydaySave): Promise<void> {
  const potSource = settings.potSource ?? 'manual';
  if (!isPaydayDay(settings.day)) throw new UntilPaydayError('BAD_DAY', 'Payday is a day of the month, from the 1st to the 31st');
  if (!isPaydayWeekend(settings.weekend)) throw new UntilPaydayError('BAD_WEEKEND', 'A payday on a weekend moves to the Friday before, the Monday after, or stays');
  if (!isPaydayPotSource(potSource)) throw new UntilPaydayError('BAD_SOURCE', 'The pot is Manual or Automatic');
  if (settings.potMinor === null ? potSource === 'manual' : !Number.isSafeInteger(settings.potMinor) || settings.potMinor < 0) {
    throw new UntilPaydayError('BAD_POT', 'The pot is an amount of nothing or more');
  }
  const bookId = await writable(database, ws);
  const withSource = await potSourceColumnExists(database.db);
  if (potSource === 'automatic' && !withSource) throw new UntilPaydayError('NO_COLUMN', 'This database is too old to keep the setting; reopen the app to update it');
  await database.transaction((tx) =>
    withCapture(tx, { entity: 'book', id: bookId }, () =>
      tx.run(sql`
        UPDATE books SET payday_day = ${settings.day}, payday_weekend = ${settings.weekend},
          payday_pot_minor = ${settings.potMinor === null ? sql`payday_pot_minor` : sql`${settings.potMinor}`},
          payday_leave_out_bills = ${settings.leaveOutBills ? 1 : 0}, payday_leave_out_events = ${settings.leaveOutEvents ? 1 : 0}
          ${withSource ? sql`, payday_pot_source = ${potSource}` : sql``}
        WHERE id = ${bookId} AND workspace_id = ${ws.workspaceId}`),
    ),
  );
}

/**
 * The id a side income row is added to the pot by: its lineage — the same on both phones of a shared workspace, and
 * kept when the row is edited (an edit is a new transactions row replacing the old). By transaction id.
 */
export async function potAdditionIdsOf(database: Database, transactionIds: readonly string[]): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const id of new Set(transactionIds)) ids.set(id, await lineageOfTransaction(database.db, id).catch(() => id));
  return ids;
}

/**
 * Adds a side income row to this period's pot, or takes it out again (`add: false`). Additions from before the period
 * (`periodFrom`) are let go in the same write, so the list never outgrows a period.
 */
export async function setPotAddition(database: Database, ws: WorkspaceContext, change: { transactionId: string; on: string; add: boolean; periodFrom: string }): Promise<void> {
  const bookId = await writable(database, ws);
  const [id] = [...(await potAdditionIdsOf(database, [change.transactionId])).values()];
  await database.transaction(async (tx) => {
    const [row] = await tx.values<[unknown]>(sql`SELECT payday_added FROM books WHERE id = ${bookId} AND workspace_id = ${ws.workspaceId}`);
    const next = withAddition(readAdded(row?.[0]), change.periodFrom, { id: id!, on: change.on, add: change.add });
    await withCapture(tx, { entity: 'book', id: bookId }, () =>
      tx.run(sql`UPDATE books SET payday_added = ${JSON.stringify(next)} WHERE id = ${bookId} AND workspace_id = ${ws.workspaceId}`),
    );
  });
}
