import { addMonths, isoDate, monthPeriod, periodMonthOf } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
// A cycle with flow-saved.ts (it reads put-away.ts): only functions cross it, used at call time.
import { savedAndInvestedIn } from '../repos/flow-saved';
import { monthStartFor } from '../repos/month-start';
import { lineageOfTransaction, seatIsElsewhere } from './capture';
import { ownRowsTx, type PutAwayItem, putAwayTablesExist, refreshPutAwayTx, RESERVE_KINDS, type ReserveKind, SAVINGS_SUBTYPES, sameRow, writeRowTx } from './put-away';
// A book's id is a uuid but for a Personal named by 0042 ('book-' + workspace id): namespaceOf takes either.
import { namespaceOf, uuidv5 } from './uuidv5';

/*
 * A shared workspace's reserves, as every phone reads them (review I2, 2 Dec 2026). Goals shared with the workspace,
 * its budgets' sinking funds and its bills' own funds are reserved on the member's own accounts, and a budget fund kept
 * in a savings account takes its share of what moved in there — all read from that member's ledger, which the partner's
 * phone does not have. So each member's phone works out its own share month by month (`savedAndInvestedIn`, `local`) and
 * sends it as put_away rows, one a kind a month, dated on the month's last day, in the workspace's money; every phone
 * reads the workspace's reserves from those rows alone.
 *
 * Worked out before each sync of the workspace (engine.ts) and on opening the app, over the last thirteen months, and
 * only when something could have changed them since the last time (a fingerprint, this device's own).
 */

/** How many months back a member's reserve rows are kept up to date: a year, and the month open. */
const MONTHS = 13;

/** Where this device keeps what it last worked from ('sync.' keys never leave the device). */
const reservesKey = (bookId: string) => `sync.put-away-reserves.${bookId}`;
const OPEN_KEY = 'sync.put-away-open';

/**
 * The rules the rows are worked out by: changed, every row is worked out again on the next open, once — 7 Dec 2026: a
 * broker's cash counts as savings, and a bill's fund in a savings account takes its share of it; then (C3/C4) a bill
 * fund's months begin on its workspace's first day of them (FUND_WORKSPACE_MONTHS_MIN_APP_VERSION), and, in a workspace
 * of one's own, a budget fund moved to its bill keeps its months before the move (the opening is no new saving).
 */
const RULES = 'rules:2026-12-07:c4';

/**
 * A cheap fingerprint of everything put-away is worked out from: transactions, trades, redacted transfers, rows, goal
 * reserves, earmarks and shares, sinking funds, budget funds, workspaces shared and the day each one's months start on,
 * budget funds moved, and the version each device of a shared workspace says (a rule waits on it: BILL_FUND_SPLIT_MIN_APP_VERSION,
 * FUND_WORKSPACE_MONTHS_MIN_APP_VERSION).
 * Two equal fingerprints: nothing to do.
 */
async function fingerprintOf(db: Db, today: string): Promise<string> {
  const part = async (query: ReturnType<typeof sql>) => {
    try {
      const [row] = await db.values<[unknown]>(query);
      return String(row?.[0] ?? '');
    } catch {
      return '-';
    }
  };
  return [
    RULES,
    today,
    await part(sql`SELECT count(*) || ':' || coalesce(max(rowid), 0) FROM transactions WHERE status = 'posted'`),
    await part(sql`SELECT count(*) || ':' || coalesce(max(rowid), 0) || ':' || coalesce(sum(length(coalesce(book_id, ''))), 0) FROM investment_trades WHERE status = 'active'`),
    await part(sql`SELECT count(*) || ':' || coalesce(sum(void), 0) FROM shared_transfers`),
    await part(sql`SELECT count(*) || ':' || coalesce(sum(void), 0) || ':' || coalesce(max(rowid), 0) FROM shared_put_away`),
    await part(sql`SELECT count(*) || ':' || coalesce(max(rowid), 0) FROM book_transactions`),
    await part(sql`SELECT group_concat(book_id || state) FROM shared_books`),
    await part(sql`SELECT count(*) || ':' || coalesce(sum(delta_minor), 0) || ':' || coalesce(max(rowid), 0) FROM goal_contributions`),
    await part(sql`SELECT count(*) || ':' || coalesce(max(rowid), 0) FROM goal_draws`),
    await part(sql`SELECT group_concat(goal_id || book_id || state) FROM goal_shares`),
    await part(sql`SELECT count(*) || ':' || coalesce(max(rowid), 0) || ':' || count(archived_at) FROM sinking_funds`),
    await part(sql`SELECT count(*) || ':' || coalesce(max(rowid), 0) FROM sinking_fund_entries`),
    // What each fund's months really put by (B + b1, 0151): a tick changes its reserve.
    await part(sql`SELECT count(*) || ':' || coalesce(sum(amount_minor), 0) || ':' || coalesce(max(rowid), 0) FROM set_aside_links`),
    await part(sql`SELECT group_concat(coalesce(fund_account_id, '') || coalesce(fund_started_month, '') || amount_minor) FROM budget_amounts WHERE fund_account_id IS NOT NULL`),
    // A budget fund moved (0149): its months before the move are read from the record (C4), its budget kept or removed.
    await part(sql`SELECT count(*) || ':' || coalesce(max(rowid), 0) || ':' || coalesce(sum(state = 'done'), 0) || ':' || (SELECT count(*) FROM budget_amounts) FROM budget_fund_moves`),
    await part(sql`SELECT count(*) FROM bill_payments`),
    // The day each workspace's months start on: every month row is cut by it.
    await part(sql`SELECT group_concat(id || ':' || month_start_day) FROM books`),
    await part(sql`SELECT count(*) || ':' || coalesce(sum(amount_minor), 0) || ':' || coalesce(max(rowid), 0) FROM goal_earmarks`),
    // The version each device says: a rule the rows are worked out by waits until every device of the workspace has it.
    await part(sql`SELECT group_concat(book_id || device_id || coalesce(app_version, '') || coalesce(removed_at, '')) FROM book_devices`),
    await part(sql`SELECT group_concat(device_id || coalesce(app_version, '') || coalesce(removed_at, '')) FROM self_devices`),
  ].join('|');
}

async function settingTx(db: Db, key: string): Promise<string | null> {
  const [row] = await db.values<[string]>(sql`SELECT value FROM settings WHERE key = ${key}`);
  return row?.[0] ?? null;
}

async function setSettingTx(db: Db, key: string, value: string): Promise<void> {
  await db.run(sql`INSERT INTO settings (key, value) VALUES (${key}, ${value}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
}

const PARTS: readonly [ReserveKind, 'goalReservesMinor' | 'fundReservesMinor' | 'billFundReservesMinor' | 'intoFundAccountsMinor'][] = [
  ['goal_reserve', 'goalReservesMinor'],
  ['fund_reserve', 'fundReservesMinor'],
  ['bill_fund_reserve', 'billFundReservesMinor'],
  ['fund_share', 'intoFundAccountsMinor'],
];

/**
 * This member's reserve rows of one shared workspace, in step with its own ledger over the last thirteen months.
 * Returns how many rows it wrote or voided; 0 when the workspace is not shared here, another linked device keeps it in
 * step, or nothing changed since the last time.
 */
export async function refreshPutAwayReserves(database: Database, bookId: string, opts: { today?: string; force?: boolean } = {}): Promise<number> {
  if (!(await putAwayTablesExist(database.db))) return 0;
  const [book] = await database.db
    .values<[string, string, string]>(sql`
      SELECT s.member_id, b.workspace_id, w.base_currency FROM shared_books s JOIN books b ON b.id = s.book_id JOIN workspaces w ON w.id = b.workspace_id
      WHERE s.book_id = ${bookId} AND s.state = 'active'`)
    .catch(() => [] as [string, string, string][]);
  if (!book) return 0;
  if (await seatIsElsewhere(database.db)) return 0;
  const [memberId, workspaceId, baseCurrency] = book;
  const today = opts.today ?? isoDate();
  const fingerprint = await fingerprintOf(database.db, today);
  if (!opts.force && (await settingTx(database.db, reservesKey(bookId))) === fingerprint) return 0;

  const ws: WorkspaceContext = { workspaceId, baseCurrency, bookId };
  const startDay = await monthStartFor(database, ws);
  const newest = periodMonthOf(today, startDay);
  const wanted: PutAwayItem[] = [];
  for (let back = MONTHS - 1; back >= 0; back -= 1) {
    const month = addMonths(newest, -back);
    const range = monthPeriod(month, startDay);
    const saved = await savedAndInvestedIn(database, ws, range, { today, local: true });
    for (const [kind, key] of PARTS) {
      const amountMinor = saved.savingsParts[key];
      if (amountMinor === 0) continue;
      wanted.push({ itemId: await uuidv5(await namespaceOf(bookId), `reserve:${memberId}:${kind}:${month}`), occurredOn: range.to, kind, amountMinor, currency: saved.currency });
    }
  }
  const window = { from: monthPeriod(addMonths(newest, -(MONTHS - 1)), startDay).from, to: monthPeriod(newest, startDay).to };
  return database.transaction(async (tx) => {
    let written = 0;
    const had = await ownRowsTx(tx, bookId, memberId, RESERVE_KINDS, window);
    for (const row of had) {
      if (row.void || wanted.some((item) => item.itemId === row.itemId)) continue;
      await writeRowTx(tx, bookId, memberId, null, null, row.itemId);
      written += 1;
    }
    for (const item of wanted) {
      const same = had.find((row) => row.itemId === item.itemId);
      if (same && sameRow(same, item)) continue;
      await writeRowTx(tx, bookId, memberId, null, item, item.itemId);
      written += 1;
    }
    await setSettingTx(tx, reservesKey(bookId), fingerprint);
    return written;
  });
}

/**
 * Every live transaction of this phone's that counts in an active shared workspace, kept in step, and each workspace's
 * reserve rows: what opening the app does, for a write a phone made while another device kept the workspace in step, or
 * one from before 0145. Nothing when nothing changed since the last open (a fingerprint).
 */
export async function refreshAllPutAway(database: Database, opts: { today?: string } = {}): Promise<void> {
  if (!(await putAwayTablesExist(database.db))) return;
  const books = await database.db
    .values<[string, string]>(sql`SELECT book_id, member_id FROM shared_books WHERE state = 'active'`)
    .catch(() => [] as [string, string][]);
  if (books.length === 0) return;
  // Another of the owner's devices keeps the workspace in step (Link my devices): its own open does this, so a row is
  // written where it is captured for the household, never only copied to that device unsent.
  if (await seatIsElsewhere(database.db)) return;
  const today = opts.today ?? isoDate();
  const fingerprint = await fingerprintOf(database.db, today);
  if ((await settingTx(database.db, OPEN_KEY)) === fingerprint) return;

  const ids = new Set<string>();
  for (const [bookId] of books) {
    const rows = await database.db.values<[string]>(sql`
      SELECT transaction_id FROM investment_trades WHERE book_id = ${bookId} AND status = 'active' AND transaction_id IS NOT NULL
      UNION SELECT bt.transaction_id FROM book_transactions bt
        WHERE bt.book_id = ${bookId} AND EXISTS (SELECT 1 FROM entries e JOIN accounts a ON a.id = e.account_id
          WHERE e.transaction_id = bt.transaction_id AND a.kind = 'asset' AND a.subtype IN ${SAVINGS_SUBTYPES})
      UNION SELECT transaction_id FROM shared_transfers WHERE book_id = ${bookId} AND void = 0 AND transaction_id IS NOT NULL
      UNION SELECT source_id FROM shared_put_away WHERE book_id = ${bookId} AND void = 0 AND source_id IS NOT NULL`);
    for (const [id] of rows) ids.add(id);
  }
  // Each one's lineage (the first of its chain) and its live transaction (the last), a slice at a time, in two reads.
  const lineages = new Map<string, string>();
  const live = new Set<string>();
  const list = [...ids];
  for (let at = 0; at < list.length; at += 400) {
    const seed = sql.join(list.slice(at, at + 400).map((id) => sql`(${id})`), sql`, `);
    const roots = await database.db.values<[string, string]>(sql`
      WITH RECURSIVE seed(id) AS (VALUES ${seed}),
      earlier(start, id, depth) AS (
        SELECT id, id, 0 FROM seed
        UNION ALL SELECT e.start, t.replaces_transaction_id, e.depth + 1 FROM transactions t JOIN earlier e ON t.id = e.id WHERE t.replaces_transaction_id IS NOT NULL)
      SELECT start, id FROM earlier e WHERE depth = (SELECT max(depth) FROM earlier x WHERE x.start = e.start)`);
    const rootOf = new Map(roots);
    const heads = await database.db.values<[string, string]>(sql`
      WITH RECURSIVE seed(id) AS (VALUES ${seed}),
      later(start, id) AS (SELECT id, id FROM seed UNION ALL SELECT l.start, t.id FROM transactions t JOIN later l ON t.replaces_transaction_id = l.id)
      SELECT l.start, l.id FROM later l JOIN transactions t ON t.id = l.id WHERE t.status = 'posted'`);
    const headOf = new Map(heads);
    /*
     * A lineage household sharing knows of (sync_lineage: a shared purchase's head, or a root held under another id —
     * sharing resilience D-A2) is read as the flush reads it (`lineageOfTransaction`), so both ways always name the
     * same row; every other chain's lineage is its first transaction, which is what that read gives too.
     */
    const pairs = list.slice(at, at + 400).map((id) => ({ head: headOf.get(id) ?? id, root: rootOf.get(id) ?? id }));
    const known = new Set(
      (
        await database.db
          .values<[string]>(sql`
            SELECT head_transaction_id FROM sync_lineage WHERE head_transaction_id IN ${pairs.map((pair) => pair.head)}
            UNION SELECT lineage_id FROM sync_lineage WHERE lineage_id IN ${pairs.map((pair) => pair.root)}`)
          .catch(() => [] as [string][])
      ).map(([id]) => id),
    );
    for (const { head, root } of pairs) {
      live.add(head);
      lineages.set(head, known.has(head) || known.has(root) ? await lineageOfTransaction(database.db, head) : root);
    }
  }
  // The rows of transactions and the reserve rows are two jobs: one failing never stops the other, and the
  // fingerprint is kept only when both went through, so the next open tries again (review, 2 Dec 2026).
  let failed = false;
  try {
    if (live.size > 0) await database.transaction((tx) => refreshPutAwayTx(tx, books.map(([bookId, memberId]) => ({ bookId, memberId })), live, lineages));
  } catch (error) {
    failed = true;
    console.warn('Shared put-away rows of transactions were not brought up to date', error);
  }
  for (const [bookId] of books) {
    try {
      await refreshPutAwayReserves(database, bookId, { today });
    } catch (error) {
      failed = true;
      console.warn('Shared put-away reserve rows were not brought up to date', error);
    }
  }
  if (!failed) await setSettingTx(database.db, OPEN_KEY, await fingerprintOf(database.db, today));
}
