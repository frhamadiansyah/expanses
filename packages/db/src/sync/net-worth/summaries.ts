import {
  convertMinor,
  type CoretaxInputs,
  type CoretaxRowPart,
  type ItemBase,
  type ItemFace,
  type ItemPocketOf,
  type ItemSheetFacts,
  type ItemSummary,
  type ItemTax,
  lastMonthEnds,
  type PeriodMovement,
  splitPeriod,
  statementCycleFor,
  calendarCycleFor,
  summaryHash,
} from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../../context';
import { leftOutOfNetWorthTx } from '../../repos/business-net-worth';
import type { Database, Db } from '../../database';
import { assetValueSeries } from '../../repos/asset-values';
import { accountBanksTx, BALANCE_SUBTYPES } from '../../repos/accounts';
import { findRate } from '../../repos/fx';
import { type ActiveNetWorthGroup, activeNetWorthGroup, markHeldTx, outsiderDevices, sendAllowance } from '../../repos/net-worth-sharing';
import { setAsideTotals } from '../../repos/set-aside';
import { coretaxInputsFor, rowPartOf } from '../../repos/tax-inputs';
import { withCapture } from '../capture';
import { uuidv5 } from '../uuidv5';

/*
 * Summaries — compute, send, receive (joint-net-worth spec §5.2, §9, §10; task 6).
 *
 * An item is one of this device's own asset or liability accounts (never a member's placeholder, never a pocket parent,
 * never archived). Its summary is computed here, on its owner's phone, from the local ledger, and written as this
 * member's own `nw_items` row in the group log, captured: the op carries the summary alone — a balance, a chart of
 * month-ends, the Household lines' total and ONE other-use total — never a private line's amount, description or id,
 * and never a local account id (the item is known by `itemIdOf`, a one-way name the owner's phone keeps in
 * `nw_item_map`).
 *
 * When one is sent (§9): the member is in an active group, the item's share setting is `total` (absent = not reviewed =
 * nothing), and its summary differs from the one last sent (`nw_sent`). An item that stops being shared — set to
 * hidden, archived, deleted — sends `removed = true` with its summary blanked, so every other phone drops it and its
 * history. Capture calls `sendSummariesTx` at flush for every account a transaction touched; Share (task 5) and a
 * restored phone's rejoin call it for `'all'`.
 */

/** The device's local date (YYYY-MM-DD) at `ms`: an item's summary is as of its owner's day (§5.2 `asOf`). */
export function localDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Joint-net-worth §5.1: `itemId = uuidv5(groupBookId, 'item:' + accountId)` — one-way, so peers never learn the account id. */
export function itemIdOf(groupBookId: string, accountId: string): Promise<string> {
  return uuidv5(groupBookId, `item:${accountId}`);
}

/** An item's share setting (§5.4): `total`, `hidden`, or null — not reviewed yet, which sends nothing. */
async function shareSettingOf(tx: Db, accountId: string): Promise<'total' | 'hidden' | null> {
  const [row] = await tx.values<[string]>(sql`SELECT setting FROM nw_share_settings WHERE account_id = ${accountId}`);
  return row?.[0] === 'total' || row?.[0] === 'hidden' ? row[0] : null;
}

interface AccountRow {
  id: string;
  kind: string;
  subtype: string;
  name: string;
  currency: string | null;
  archivedAt: string | null;
}

async function accountOf(tx: Db, workspaceId: string, accountId: string): Promise<AccountRow | null> {
  const [row] = await tx.values<[string, string, string, string, string | null, string | null]>(
    sql`SELECT id, kind, subtype, name, currency, archived_at FROM accounts WHERE id = ${accountId} AND workspace_id = ${workspaceId}`,
  );
  return row ? { id: row[0], kind: row[1], subtype: row[2], name: row[3], currency: row[4], archivedAt: row[5] } : null;
}

/** Whether an account is an item at all (§5.2): an open asset or liability of the balance sheet, not a placeholder or a pocket parent. */
async function isItem(tx: Db, account: AccountRow | null): Promise<boolean> {
  if (!account || account.archivedAt !== null) return false;
  if (account.kind !== 'asset' && account.kind !== 'liability') return false;
  if (!(BALANCE_SUBTYPES[account.kind] as readonly string[]).includes(account.subtype)) return false;
  if ((await tx.values(sql`SELECT 1 FROM book_member_accounts WHERE account_id = ${account.id}`)).length > 0) return false;
  if ((await tx.values(sql`SELECT 1 FROM accounts WHERE parent_id = ${account.id} AND kind = 'asset' LIMIT 1`)).length > 0) return false;
  // A Business workspace switched out of net worth (0145): its accounts are no item of the household's either.
  if (await leftOutOfNetWorthTx(tx, account.id)) return false;
  return true;
}

const dayBefore = (date: string): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

const monthEnd = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** A read-only `Database` over a running transaction, for the repository reads that take one (never `transaction`). */
function readView(tx: Db): Database {
  return {
    db: tx,
    transaction: () => Promise.reject(new Error('summaries: read-only view of a running transaction')),
    execScript: () => Promise.reject(new Error('summaries: read-only view')),
    exportBytes: () => Promise.reject(new Error('summaries: read-only view')),
    importBytes: () => Promise.reject(new Error('summaries: read-only view')),
  };
}

/**
 * One item's summary (§5.2), on its owner's phone, from the local ledger.
 * - Balance sense: what an asset holds, what a liability owes (the ledger's debit-positive sum, negated for a liability).
 * - Period: a card's statement cycle containing `today` (`statementCycleFor`, as `cycleFor` with a statement anchor),
 *   else the calendar month of `today`. Movements count from the period's start up to `today`.
 * - Household: an entry whose transaction is filed in the workspace's book (`book_transactions.book_id`). Everything
 *   else is other use, summed into one figure. A valued asset's value change beyond its ledger movements (a new price,
 *   a new estimate) is other use too, so `openingMinor + householdMinor + otherUseMinor + transferMinor = balanceMinor`
 *   always holds. `transferMinor`: this phone's sides of transfers between partners in the period (wave 4 review).
 * - `monthEnds`: the value at each of the last 24 month-ends (`lastMonthEnds`), for the chart and year-end.
 * - `tax`: only when `taxGroup` is given — the active group, passed by the sender only once this person has Shared its
 *   active proposal (allowance `all`) — and it files with one tax ID from this workspace (`itemTaxOf`). Else null.
 */
export async function computeItemSummary(
  tx: Db,
  ws: WorkspaceContext,
  accountId: string,
  owner: string,
  workspaceBookId: string,
  today: string,
  taxGroup: Pick<ActiveNetWorthGroup, 'groupBookId' | 'workspaceBookId' | 'mode'> | null = null,
  taxSource: TaxSource = freshTaxSource(),
  setAsides?: SetAsideSource,
): Promise<ItemSummary> {
  const account = await accountOf(tx, ws.workspaceId, accountId);
  if (!account || (account.kind !== 'asset' && account.kind !== 'liability')) throw new Error(`summaries: ${accountId} is not an item`);
  const kind = account.kind;
  const sign = kind === 'liability' ? -1 : 1;
  const currency = account.currency ?? ws.baseCurrency;

  const [terms] =
    account.subtype === 'credit_card'
      ? await tx.values<[number | null, number]>(sql`SELECT credit_limit_minor, statement_day FROM card_terms WHERE account_id = ${accountId}`)
      : [];
  const cycle = terms ? statementCycleFor(today, Number(terms[1])) : null;
  const period = cycle ?? calendarCycleFor(today);
  const card = terms && cycle ? { limitMinor: Number(terms[0] ?? 0), cycleStart: cycle.start, cycleEnd: cycle.end } : null;

  // Every posted entry on the account, once: dated, signed in the item's sense, whether it is a Household line, and
  // whether it is this phone's side of a transfer between partners (its own part, `transferMinor`; wave 4 review).
  // The transfer is named by its group-log id (round 2), which every group member holds; the local transaction id never
  // goes out. A database from before the transfers table (migration 0057) has none.
  const postings = (await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'member_transfer_postings'`)).length > 0;
  const transferOf = postings ? sql`(SELECT p.transfer_id FROM member_transfer_postings p WHERE p.transaction_id = t.id LIMIT 1)` : sql`NULL`;
  // An account's opening balance (its transaction has an entry on the `opening_balance` system account) is not activity
  // in the period: one dated inside it is added to `openingMinor`, never counted as other use (final review item 4).
  const lines = (
    await tx.values<[string, string, number, number, string | null, number]>(sql`
      SELECT t.id, t.occurred_on, e.amount_minor,
             EXISTS (SELECT 1 FROM book_transactions bt WHERE bt.transaction_id = t.id AND bt.book_id = ${workspaceBookId}),
             ${transferOf},
             EXISTS (SELECT 1 FROM entries oe JOIN accounts oa ON oa.id = oe.account_id
                     WHERE oe.transaction_id = t.id AND oa.system_key = 'opening_balance' AND oa.workspace_id = ${ws.workspaceId})
      FROM entries e JOIN transactions t ON t.id = e.transaction_id
      WHERE e.account_id = ${accountId} AND t.status = 'posted'
      ORDER BY t.occurred_on, e.rowid`)
  ).map(([transactionId, occurredOn, amountMinor, household, transferId, opening]) => ({
    transactionId,
    occurredOn,
    amountMinor: sign * Number(amountMinor),
    household: Number(household) !== 0,
    transfer: transferId !== null,
    transferId: transferId ?? undefined,
    opening: Number(opening) !== 0,
  }));
  const ledgerAt = (date: string) => lines.reduce((sum, line) => (line.occurredOn <= date ? sum + line.amountMinor : sum), 0);

  // An asset is worth what the Net worth reader says (a price, an estimate, or its ledger balance), its inputs read
  // once for every date; a liability owes its ledger balance.
  const months = lastMonthEnds(today, 24);
  const dates = [today, dayBefore(period.start), ...months.map(monthEnd)];
  const series = kind === 'asset' ? await assetValueSeries(readView(tx), ws, accountId, dates, ledgerAt) : null;
  const values = series ?? dates.map(ledgerAt);
  const [balanceMinor, openingBefore] = values as [number, number];
  const inPeriod = lines.filter((line) => line.occurredOn >= period.start && line.occurredOn <= today);
  const openingMinor = openingBefore + inPeriod.reduce((sum, line) => (line.opening ? sum + line.amountMinor : sum), 0);
  const movements: PeriodMovement[] = inPeriod
    .filter((line) => !line.opening)
    .map(({ transactionId, amountMinor, household, transfer, transferId }) => ({ transactionId, amountMinor, household, transfer, transferId }));
  const split = splitPeriod(openingMinor, movements);
  const monthEnds: ItemSummary['monthEnds'] = months.map((month, i) => ({ month, balanceMinor: values[i + 2]! }));

  const [primary] = await tx.values<[string | null]>(
    sql`SELECT last4 FROM cards WHERE account_id = ${accountId} AND archived_at IS NULL AND last4 IS NOT NULL ORDER BY is_primary DESC, created_at LIMIT 1`,
  );
  const [jointRow] = await tx.values<[number]>(sql`SELECT 1 FROM nw_joint_accounts WHERE account_id = ${accountId}`);
  return {
    owner,
    kind,
    subtype: account.subtype,
    name: primary?.[0] ? `${account.name} ···· ${primary[0]}` : account.name,
    currency,
    balanceMinor,
    asOf: today,
    card,
    period: { start: period.start, end: period.end },
    openingMinor,
    householdMinor: split.householdMinor,
    // Anything the ledger lines do not explain (a valued asset's new price) is other use, so the parts add up.
    otherUseMinor: split.otherUseMinor + (balanceMinor - split.closingMinor),
    transferMinor: split.transferMinor,
    transfers: split.transfers,
    monthEnds,
    tax: taxGroup ? await itemTaxOf(tx, ws, accountId, taxGroup, workspaceBookId, today, taxSource) : null,
    ...(jointRow ? { joint: true as const } : {}),
    ...(await sheetFactsOf(tx, accountId, kind, account.subtype)),
    ...(await faceOfItemTx(tx, accountId, kind, account.subtype, Boolean(jointRow), primary?.[0] ?? null)),
    ...(jointRow && kind === 'asset' ? await setAsideFactsOf(ws, accountId, setAsides ?? freshSetAsideSource(tx, today)) : {}),
    ...(await sortOrderFactsOf(tx, accountId)),
    ...(await baseFactsOf(tx, currency, ws.baseCurrency, balanceMinor, today)),
  };
}

/**
 * The rate an item's own Net worth converts it at on this phone today: the stored rate for today, else the latest
 * earlier one — what `resolveRates` gives the sheet without a fetcher (a rate typed by hand for the day wins, as it is
 * never overwritten by a fetched one). Null in the base currency or with no rate stored at all.
 */
async function ownRateTx(tx: Db, currency: string, baseCurrency: string, today: string): Promise<{ rate: number; on: string } | null> {
  if (currency === baseCurrency) return null;
  const found = await findRate(readView(tx), currency, baseCurrency, today);
  return found && found.rate > 0 && Number.isFinite(found.rate) ? { rate: found.rate, on: found.onDate } : null;
}

/**
 * An item's `base` (`ItemSummary.base`): its balance in the base currency, converted here at the rate its own Net worth
 * uses (`ownRateTx`), so the partner's phone shows this very figure. Empty — no key at all — for an item in the base
 * currency, or with no rate stored.
 */
async function baseFactsOf(tx: Db, currency: string, baseCurrency: string, balanceMinor: number, today: string): Promise<{ base?: ItemBase }> {
  const own = await ownRateTx(tx, currency, baseCurrency, today);
  if (!own) return {};
  try {
    return { base: { currency: baseCurrency, minor: convertMinor(balanceMinor, currency, baseCurrency, own.rate), rate: own.rate, on: own.on } };
  } catch {
    return {}; // a currency the money library does not know: the partner converts it as before
  }
}

/**
 * A peer's `base`, read defensively: kept only when it is whole and is exactly the item's balance converted at the rate
 * it names — so a figure counted on this phone is always one the owner's phone could have drawn. Anything else is
 * dropped, and the item is converted at this phone's own rate, as from a build before it travelled.
 */
export function itemBaseOf(sent: unknown, balanceMinor: unknown, currency: unknown): { base?: ItemBase } {
  if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) return {};
  const raw = sent as Record<string, unknown>;
  if (typeof raw.currency !== 'string' || !/^[A-Z]{3}$/.test(raw.currency) || raw.currency === currency) return {};
  if (typeof currency !== 'string' || typeof balanceMinor !== 'number' || !Number.isSafeInteger(balanceMinor)) return {};
  if (typeof raw.minor !== 'number' || !Number.isSafeInteger(raw.minor)) return {};
  if (typeof raw.rate !== 'number' || !Number.isFinite(raw.rate) || raw.rate <= 0) return {};
  if (typeof raw.on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.on)) return {};
  try {
    if (convertMinor(balanceMinor, currency, raw.currency, raw.rate) !== raw.minor) return {};
  } catch {
    return {};
  }
  return { base: { currency: raw.currency, minor: raw.minor, rate: raw.rate, on: raw.on } };
}

/**
 * Whether a sent summary's `base` was worked at another rate than the item's own Net worth uses now (a new day's rate
 * fetched, one typed by hand), or is missing though a rate is now known — so the partner's figure follows the owner's
 * the next sync, not only at the item's next edit. Read lightly: the account's currency and one rate.
 */
async function baseRateStaleTx(tx: Db, accountId: string, sent: unknown, today: string): Promise<boolean> {
  const [row] = await tx.values<[string | null, string]>(sql`
    SELECT a.currency, w.base_currency FROM accounts a JOIN workspaces w ON w.id = a.workspace_id WHERE a.id = ${accountId}`);
  if (!row) return false;
  const baseCurrency = row[1];
  const own = await ownRateTx(tx, row[0] ?? baseCurrency, baseCurrency, today);
  const raw = sent !== null && typeof sent === 'object' && !Array.isArray(sent) ? (sent as Record<string, unknown>) : null;
  const sentRate = raw && raw.currency === baseCurrency && typeof raw.rate === 'number' ? raw.rate : null;
  return (own?.rate ?? null) !== sentRate;
}

/**
 * An item's `face`: a joint money account's or joint card's whole face (`faceFactsOf`); any other shared money account's
 * digits alone (`digitsFactsOf`, partner paid-with); nothing for a card or loan that is not joint.
 */
async function faceOfItemTx(tx: Db, accountId: string, kind: string, subtype: string, joint: boolean, cardLast4: string | null): Promise<{ face?: ItemFace }> {
  if (!facedKind(kind, subtype)) return {};
  if (joint) return faceFactsOf(tx, accountId, cardLast4);
  return kind === 'asset' ? digitsFactsOf(tx, accountId, cardLast4) : {};
}

/**
 * A shared money account that is not joint (partner paid-with, 1 Dec 2026): its number's last four, by the joint face's
 * own rule (the account's, for a pocket, else its own; none when a card's digits are already in the item's name), so
 * the partner's Paid with shows and finds it by them. Only the four digits: never its bank, tier or anything else.
 */
async function digitsFactsOf(tx: Db, accountId: string, cardLast4: string | null): Promise<{ face?: ItemFace }> {
  if (cardLast4 !== null) return {};
  const digits = await numberLast4Of(tx, accountId);
  return digits ? { face: { last4: digits } } : {};
}

/** An account's number's last four (0080): its account's for a pocket, else its own; none on a database from before. */
async function numberLast4Of(tx: Db, accountId: string): Promise<string | undefined> {
  if (!(await accountColumnExists(tx, 'number_last4'))) return undefined;
  const [parent] = await tx.values<[string | null]>(sql`SELECT parent_id FROM accounts WHERE id = ${accountId}`);
  for (const id of parent?.[0] ? [parent[0], accountId] : [accountId]) {
    const [row] = await tx.values<[string | null]>(sql`SELECT number_last4 FROM accounts WHERE id = ${id}`);
    if (row?.[0] && FACE_DIGITS.test(row[0])) return row[0];
  }
  return undefined;
}

/** An item's `sortOrder`: its account's place for a pocket, else its own; none when never placed (0). */
async function sortOrderFactsOf(tx: Db, accountId: string): Promise<{ sortOrder?: number }> {
  const [row] = await tx.values<[number | null]>(sql`
    SELECT COALESCE(p.sort_order, a.sort_order) FROM accounts a
    LEFT JOIN accounts p ON p.id = a.parent_id AND p.kind = 'asset'
    WHERE a.id = ${accountId}`);
  return sortOrderOf(row?.[0]);
}

/**
 * Whether a sent summary's digits (`face.last4`) or place (`sortOrder`) differ from the account's now — the two facts
 * the partner's Paid with lists an item by. Read lightly, on every sync: no bank or tier is looked up.
 */
async function paidWithFactsStaleTx(tx: Db, accountId: string, sent: Pick<ItemSummary, 'face' | 'sortOrder'>): Promise<boolean> {
  const [account] = await tx.values<[string, string]>(sql`SELECT kind, subtype FROM accounts WHERE id = ${accountId}`);
  if (!account) return false;
  let digits: string | undefined;
  if (account[0] === 'asset') {
    const [card] = await tx.values<[number]>(sql`SELECT 1 FROM cards WHERE account_id = ${accountId} AND archived_at IS NULL AND last4 IS NOT NULL LIMIT 1`);
    digits = card ? undefined : await numberLast4Of(tx, accountId);
  }
  if ((faceOf(sent.face).face?.last4 ?? null) !== (digits ?? null)) return true;
  return (sortOrderOf(sent.sortOrder).sortOrder ?? 0) !== ((await sortOrderFactsOf(tx, accountId)).sortOrder ?? 0);
}

/** A `sortOrder`, sent or read: a whole number above nought, else none (a peer's anything else reads as never placed). */
function sortOrderOf(sent: unknown): { sortOrder?: number } {
  const n = typeof sent === 'bigint' ? Number(sent) : sent;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? { sortOrder: n } : {};
}

/**
 * What every account of a workspace has set aside on it today (`setAsideTotals`, the figure the holder's Wallet takes
 * off), worked out at most once per workspace for one send or one check: a send of several joint accounts reads it once.
 */
export type SetAsideSource = (ws: WorkspaceContext) => Promise<Record<string, number>>;

export function freshSetAsideSource(tx: Db, today: string): SetAsideSource {
  const read = new Map<string, Promise<Record<string, number>>>();
  return (ws) => {
    let totals = read.get(ws.workspaceId);
    if (!totals) {
      totals = setAsideTotals(readView(tx), ws, today);
      read.set(ws.workspaceId, totals);
    }
    return totals;
  };
}

/**
 * A joint money account's `setAsideMinor` (`ItemSummary.setAsideMinor`): the whole of what goals — own or shared — and
 * sinking funds promise of it on this phone, the figure the holder's Wallet takes off Spending money. Never a goal's or a
 * bill's name. Empty — no key at all — when nothing is set aside. Called for a joint asset only.
 */
async function setAsideFactsOf(ws: WorkspaceContext, accountId: string, source: SetAsideSource): Promise<{ setAsideMinor?: number }> {
  return setAsideOf((await source(ws))[accountId]);
}

/** A `setAsideMinor`, sent or read: a whole figure above nought, else none (a peer's anything else reads as nothing set aside). */
function setAsideOf(sent: unknown): { setAsideMinor?: number } {
  return typeof sent === 'number' && Number.isSafeInteger(sent) && sent > 0 ? { setAsideMinor: sent } : {};
}

/**
 * This phone's live joint money items whose sent summary carries another `setAsideMinor` than the account has now: one
 * set aside on before the figure travelled, or one whose set-aside changed where nothing marked it (a sinking fund's
 * saving growing with the days, a shared goal archived by its sharer's phone). `refreshSummariesTx` sends them again on
 * every sync, so no one-time repair is needed. Nothing is worked out on a phone with no joint account.
 */
export async function itemsWithStaleSetAsideTx(tx: Db, today: string, source: SetAsideSource = freshSetAsideSource(tx, today)): Promise<string[]> {
  let own: [string, string, string, string][] = [];
  try {
    own = await tx.values<[string, string, string, string]>(sql`
      SELECT m.account_id, i.summary_json, a.workspace_id, w.base_currency FROM nw_items i
      JOIN nw_item_map m ON m.item_id = i.item_id AND m.group_book_id = i.book_id
      JOIN shared_books s ON s.book_id = i.book_id AND s.member_id = i.owner
      JOIN nw_joint_accounts j ON j.account_id = m.account_id
      JOIN accounts a ON a.id = m.account_id AND a.kind = 'asset'
      JOIN workspaces w ON w.id = a.workspace_id
      WHERE i.removed = 0 AND s.state = 'active'`);
  } catch {
    return []; // a database from before the joint switch (0097)
  }
  const stale: string[] = [];
  for (const [accountId, json, workspaceId, baseCurrency] of own) {
    const now = await source({ workspaceId, baseCurrency });
    let sent: unknown;
    try {
      sent = (JSON.parse(json) as { setAsideMinor?: unknown } | null)?.setAsideMinor;
    } catch {
      sent = undefined;
    }
    if ((setAsideOf(sent).setAsideMinor ?? 0) !== (setAsideOf(now[accountId]).setAsideMinor ?? 0)) stale.push(accountId);
  }
  return stale;
}

/**
 * Whether an item of this kind carries a `face` while joint: money (an asset), and a credit card (fix/joint-card-face),
 * the two kinds a partner's Wallet draws as a card. Never a loan or anything else owed.
 */
function facedKind(kind: string, subtype: string): boolean {
  return kind === 'asset' || (kind === 'liability' && subtype === 'credit_card');
}

/** The `face` an item's summary carries now (`computeItemSummary`), without computing the rest (`faceOfItemTx`). */
async function itemFaceTx(tx: Db, accountId: string): Promise<{ face?: ItemFace }> {
  const [account] = await tx.values<[string, string]>(sql`SELECT kind, subtype FROM accounts WHERE id = ${accountId}`);
  const [jointRow] = await tx.values<[number]>(sql`SELECT 1 FROM nw_joint_accounts WHERE account_id = ${accountId}`);
  if (!account || !facedKind(account[0], account[1])) return {};
  const [primary] = await tx.values<[string | null]>(
    sql`SELECT last4 FROM cards WHERE account_id = ${accountId} AND archived_at IS NULL AND last4 IS NOT NULL ORDER BY is_primary DESC, created_at LIMIT 1`,
  );
  return faceOfItemTx(tx, accountId, account[0], account[1], Boolean(jointRow), primary?.[0] ?? null);
}

/**
 * This phone's live items whose sent summary carries another `face` than the item has now (repair R4): one given a
 * tier before faces travelled, or made joint since. Nothing else counts — an item merely last sent on an earlier day is
 * not one — so a phone with no joint account finds none.
 */
export async function itemsWithStaleFaceTx(tx: Db): Promise<string[]> {
  let own: [string, string][] = [];
  try {
    own = await tx.values<[string, string]>(sql`
      SELECT m.account_id, i.summary_json FROM nw_items i
      JOIN nw_item_map m ON m.item_id = i.item_id AND m.group_book_id = i.book_id
      JOIN shared_books s ON s.book_id = i.book_id AND s.member_id = i.owner
      WHERE i.removed = 0 AND s.state = 'active'`);
  } catch {
    return []; // a database from before migration 0057
  }
  const stale: string[] = [];
  for (const [accountId, json] of own) {
    let sent: unknown;
    try {
      sent = (JSON.parse(json) as { face?: unknown } | null)?.face;
    } catch {
      sent = undefined;
    }
    const now = (await itemFaceTx(tx, accountId)).face;
    if (JSON.stringify(faceOf(sent).face ?? null) !== JSON.stringify(now ?? null)) stale.push(accountId);
  }
  return stale;
}

const FACE_BANK_MAX = 80;
const FACE_TIER = /^[a-z]{2,24}$/;
const FACE_DIGITS = /^\d{4}$/;
/** A catalogue entry's id, as the catalogue's own check has it (lowercase kebab-case), and of a sane length. */
const FACE_ENTRY = /^(?=.{1,80}$)[a-z0-9]+(-[a-z0-9]+)*$/;

/** Whether `accounts` has a column (0080 number_last4, 0087 card_tier): a database stopped before has none. */
async function accountColumnExists(tx: Db, name: string): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM pragma_table_info('accounts') WHERE name = ${name}`)).length > 0;
}

/**
 * What a joint money account's face is drawn from on its holder's phone (`ItemFace`, Wallet's `faceOf`): its bank (the
 * Nama institusi `accountBanksTx` shows it with — for a pocket, its account's, else the first pocket's that names one;
 * else its own profile's, for a kind no bank names), its card tier, and its number's last four when no card's digits are
 * in the item's name (`cardLast4`). A pocket's tier and digits are its account's, where Wallet's card is: the pocket's
 * own only when the account has none. Never the profile's other fields (its owner's name, its place). Empty — no `face`
 * key at all — when none is set. Called for a joint account only: an account merely shared, or private, sends none.
 *
 * A joint credit card (fix/joint-card-face): its issuer (`accountBanksTx`, the card's `card_identity`) and the catalogue
 * entry its live points programme is linked to — what the holder's Wallet draws its art and network from. Its card's
 * digits are already in the item's name; no holder's name, limit, programme or rule goes with it.
 */
async function faceFactsOf(tx: Db, accountId: string, cardLast4: string | null): Promise<{ face?: ItemFace }> {
  const face: ItemFace = {};
  const [kind] = await tx.values<[string, string]>(sql`SELECT kind, subtype FROM accounts WHERE id = ${accountId}`);
  if (kind?.[0] === 'liability') {
    if (kind[1] !== 'credit_card') return {};
    const bank = (await accountBanksTx(tx, [accountId])).get(accountId) ?? '';
    if (bank.length > 0 && bank.length <= FACE_BANK_MAX) face.bank = bank;
    // As the holder's Wallet finds it (`loadCardPoints`): the card's first live programme, by when it was made.
    const [entry] = await tx.values<[string | null]>(
      sql`SELECT catalog_entry_id FROM reward_programs WHERE card_account_id = ${accountId} AND archived_at IS NULL ORDER BY created_at LIMIT 1`,
    );
    if (entry?.[0] && FACE_ENTRY.test(entry[0])) face.entry = entry[0];
    return Object.keys(face).length > 0 ? { face } : {};
  }
  let bank = (await accountBanksTx(tx, [accountId])).get(accountId) ?? '';
  if (bank === '') {
    const [profile] = await tx.values<[string]>(sql`SELECT coretax_fields_json FROM asset_profiles WHERE account_id = ${accountId}`);
    try {
      const inst = profile ? (JSON.parse(profile[0]) as Record<string, unknown> | null)?.inst : undefined;
      bank = typeof inst === 'string' ? inst.trim() : '';
    } catch {
      // A profile whose fields do not parse names no bank.
    }
  }
  if (bank.length > 0 && bank.length <= FACE_BANK_MAX) face.bank = bank;
  // The account first (a pocket's card is its account's), then the item itself.
  const [parent] = await tx.values<[string | null]>(sql`SELECT parent_id FROM accounts WHERE id = ${accountId}`);
  const holders = parent?.[0] ? [parent[0], accountId] : [accountId];
  const firstOf = async (column: 'card_tier' | 'number_last4', valid: RegExp): Promise<string | undefined> => {
    if (!(await accountColumnExists(tx, column))) return undefined;
    for (const id of holders) {
      const [row] = await tx.values<[string | null]>(sql`SELECT ${sql.raw(column)} FROM accounts WHERE id = ${id}`);
      if (row?.[0] && valid.test(row[0])) return row[0];
    }
    return undefined;
  };
  const tier = await firstOf('card_tier', FACE_TIER);
  if (tier) face.tier = tier;
  const digits = cardLast4 === null ? await firstOf('number_last4', FACE_DIGITS) : undefined;
  if (digits) face.last4 = digits;
  return Object.keys(face).length > 0 ? { face } : {};
}

/** A peer's `face`, read defensively: a short bank name, a tier word, four digits and a catalogue id survive; anything else is dropped. */
function faceOf(sent: unknown): { face?: ItemFace } {
  if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) return {};
  const raw = sent as Record<string, unknown>;
  const face: ItemFace = {};
  if (typeof raw.bank === 'string' && raw.bank.trim().length > 0 && raw.bank.length <= FACE_BANK_MAX) face.bank = raw.bank.trim();
  if (typeof raw.tier === 'string' && FACE_TIER.test(raw.tier)) face.tier = raw.tier;
  if (typeof raw.last4 === 'string' && FACE_DIGITS.test(raw.last4)) face.last4 = raw.last4;
  if (typeof raw.entry === 'string' && FACE_ENTRY.test(raw.entry)) face.entry = raw.entry;
  return Object.keys(face).length > 0 ? { face } : {};
}

/** A peer's `face` on an item that is not joint, read defensively: its four digits alone survive, anything else is dropped. */
function digitsOf(sent: unknown): { face?: ItemFace } {
  const last4 = faceOf(sent).face?.last4;
  return last4 ? { face: { last4 } } : {};
}

/**
 * The item's finer kind (`ItemSheetFacts`), read from what files it on this phone's own Net worth: an asset's catalogue
 * code (its asset profile's, or a receivable's debt profile's), a loan's catalogue item and what the loan is against.
 * Empty — no `sheet` key at all — when the subtype says it all.
 */
async function sheetFactsOf(tx: Db, accountId: string, kind: 'asset' | 'liability', subtype: string): Promise<{ sheet?: ItemSheetFacts }> {
  const facts: ItemSheetFacts = {};
  if (kind === 'asset') {
    const [code] = await tx.values<[string | null]>(
      sql`SELECT COALESCE((SELECT coretax_code FROM asset_profiles WHERE account_id = ${accountId}), (SELECT coretax_code FROM debt_profiles WHERE account_id = ${accountId}))`,
    );
    if (code?.[0]) facts.code = code[0];
  } else if (subtype === 'loan') {
    const [item] = await tx.values<[string]>(sql`SELECT item_id FROM loan_items WHERE account_id = ${accountId}`);
    if (item?.[0]) facts.item = item[0];
    // As the balance sheet reads it (`debtIcon`): a loan against a property is a home loan, one against a vehicle a lease.
    const [against] = await tx.values<[string | null]>(
      sql`SELECT a.subtype FROM loan_terms t JOIN accounts a ON a.id = t.asset_account_id WHERE t.account_id = ${accountId}`,
    );
    facts.icon = against?.[0] === 'property' ? 'home' : against?.[0] === 'vehicle' ? 'car' : 'loan';
  }
  return Object.keys(facts).length > 0 ? { sheet: facts } : {};
}

const SHEET_ICONS = new Set(['home', 'car', 'loan']);
const isShortText = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 64;

/** A peer's `sheet` facts, read defensively: only short strings and a known icon survive; anything else is dropped. */
function sheetOf(sent: unknown): { sheet?: ItemSheetFacts } {
  if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) return {};
  const raw = sent as Record<string, unknown>;
  const facts: ItemSheetFacts = {};
  if (isShortText(raw.code)) facts.code = raw.code;
  if (isShortText(raw.item)) facts.item = raw.item;
  if (typeof raw.icon === 'string' && SHEET_ICONS.has(raw.icon)) facts.icon = raw.icon as ItemSheetFacts['icon'];
  return Object.keys(facts).length > 0 ? { sheet: facts } : {};
}

/**
 * A pocket's `pocketOf` (`ItemSummary.pocketOf`): the account it sits in, by `itemIdOf` of its id — one-way, as every
 * item id is — and its name. Empty — no key at all — for an account in no other, so its summary is what it was.
 */
async function pocketOfTx(tx: Db, ws: WorkspaceContext, accountId: string, groupBookId: string): Promise<{ pocketOf?: ItemPocketOf }> {
  const [row] = await tx.values<[string, string]>(sql`
    SELECT p.id, p.name FROM accounts a JOIN accounts p ON p.id = a.parent_id
    WHERE a.id = ${accountId} AND a.kind = 'asset' AND p.kind = 'asset' AND p.workspace_id = ${ws.workspaceId}`);
  return row ? { pocketOf: { id: await itemIdOf(groupBookId, row[0]), name: row[1] } } : {};
}

/** A peer's `pocketOf`, read defensively: a short id and a name of reasonable length, or nothing. */
function pocketOfSent(sent: unknown): { pocketOf?: ItemPocketOf } {
  if (sent === null || typeof sent !== 'object' || Array.isArray(sent)) return {};
  const raw = sent as Record<string, unknown>;
  if (!isShortText(raw.id) || typeof raw.name !== 'string' || raw.name.length === 0 || raw.name.length > 200) return {};
  return { pocketOf: { id: raw.id, name: raw.name } };
}

/**
 * Where an item's tax slice comes from (final review item 7): the workspace's whole `coretaxInputsFor` is built at most
 * once per tax year for one send and sliced per item, instead of once per item. `reuse` gives the tax part last sent for
 * an item when the write being flushed cannot have changed that year (every date it touched is after its 31 December),
 * so a flush of an ordinary purchase of this year builds nothing at all.
 */
export interface TaxSource {
  inputs(tx: Db, ws: WorkspaceContext, taxYear: number): Promise<CoretaxInputs>;
  reuse(tx: Db, itemId: string, taxYear: number): Promise<ItemTax | undefined>;
}

/** A tax source for one send: inputs built once per year; the last-sent part reused only when `touchedFrom` is after the year. */
export function freshTaxSource(touchedFrom?: string): TaxSource {
  const built = new Map<number, Promise<CoretaxInputs>>();
  return {
    inputs(tx, ws, taxYear) {
      let inputs = built.get(taxYear);
      if (!inputs) {
        inputs = coretaxInputsFor(readView(tx), ws, taxYear);
        built.set(taxYear, inputs);
      }
      return inputs;
    },
    async reuse(tx, itemId, taxYear) {
      if (touchedFrom === undefined || touchedFrom <= `${taxYear}-12-31`) return undefined;
      const [row] = await tx.values<[string]>(sql`SELECT summary_json FROM nw_items WHERE item_id = ${itemId} AND removed = 0`);
      try {
        const tax = row ? (JSON.parse(row[0]) as Pick<ItemSummary, 'tax'> | null)?.tax : undefined;
        return tax && tax.taxYear === taxYear && tax.part ? tax : undefined;
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * The item's `tax` (§5.2, §8.4; task 10): only while the group (the one active group this person is in, already read by
 * the sender, and already Shared) files with one tax ID and lives in this workspace, the item's slice of `coretaxInputsFor` for the latest finished tax year (today's year − 1).
 * Each row is known by the item's id instead of the local account id, and a foreign holding's `purchases` (each buy, a
 * private line's amount and date) stay behind: the report's note under that row is its owner's alone. An item that files
 * nothing that year carries an empty slice, so it is never mistaken for one still waiting.
 */
async function itemTaxOf(
  tx: Db,
  ws: WorkspaceContext,
  accountId: string,
  group: Pick<ActiveNetWorthGroup, 'groupBookId' | 'workspaceBookId' | 'mode'>,
  workspaceBookId: string,
  today: string,
  source: TaxSource,
): Promise<ItemTax> {
  if (group.mode !== 'joint' || group.workspaceBookId !== workspaceBookId) return null;
  const taxYear = Number(today.slice(0, 4)) - 1;
  const itemId = await itemIdOf(group.groupBookId, accountId);
  const kept = await source.reuse(tx, itemId, taxYear);
  if (kept) return kept;
  const found = rowPartOf(await source.inputs(tx, ws, taxYear), accountId);
  const part: CoretaxRowPart = {
    cash: (found?.cash ?? []).map((row) => ({ ...row, accountId: itemId })),
    holdings: (found?.holdings ?? []).map(({ purchases: _purchases, ...row }) => ({ ...row, accountId: itemId })),
    estimated: (found?.estimated ?? []).map((row) => ({ ...row, accountId: itemId })),
    receivables: (found?.receivables ?? []).map((row) => ({ ...row, accountId: itemId })),
    debts: (found?.debts ?? []).map((row) => ({ ...row, accountId: itemId })),
  };
  return { taxYear, part };
}

/** The workspace (its id and currency) a shared book lives in on this device. */
async function workspaceOfBook(tx: Db, bookId: string): Promise<WorkspaceContext | null> {
  const [row] = await tx.values<[string, string]>(
    sql`SELECT w.id, w.base_currency FROM books b JOIN workspaces w ON w.id = b.workspace_id WHERE b.id = ${bookId}`,
  );
  return row ? { workspaceId: row[0], baseCurrency: row[1] } : null;
}

/** Writes this member's own item row in the group log, captured: the op the group's other phones receive. */
async function writeItemTx(tx: Db, groupBookId: string, itemId: string, owner: string, summaryJson: string, removed: boolean): Promise<void> {
  await withCapture(tx, { entity: 'nw_item', id: itemId, bookId: groupBookId }, async () => {
    await tx.run(sql`
      INSERT INTO nw_items (book_id, item_id, owner, summary_json, removed) VALUES (${groupBookId}, ${itemId}, ${owner}, ${summaryJson}, ${removed ? 1 : 0})
      ON CONFLICT (book_id, item_id) DO UPDATE SET summary_json = excluded.summary_json, removed = excluded.removed`);
  });
}

/**
 * Sends the summaries of `accountIds` (or of every item, `'all'`) that changed, into the group log of the one active group
 * this member is in (§4): a new or changed summary for an item shared `total`; `removed = true` (summary blanked) for one this
 * member had shared that is now hidden, archived, deleted or no item at all; nothing for the rest. Inside the caller's
 * transaction, captured, so the ops leave with the next sync. Returns how many items it wrote.
 *
 * `touchedFrom`: the earliest date the write being flushed touched, when known (capture passes it); a write wholly after
 * the tax year's 31 December keeps each item's tax part as last sent (final review item 7). Unknown = build it, once.
 */
export async function sendSummariesTx(
  tx: Db,
  accountIds: readonly string[] | 'all',
  today: string,
  touchedFrom?: string,
  setAsides: SetAsideSource = freshSetAsideSource(tx, today),
): Promise<number> {
  // One group per person (§4): the one active group this member is in, read by the one group-state reader (task 5).
  const group = await activeNetWorthGroup(tx);
  if (!group) return 0;
  // Nothing new before this person's own review of this activation, except the refresh of a live item when nobody was
  // added (§6 Review, wave 3 merge review round 1). A removal is never held back: it only takes away (round 2).
  const allowance = await sendAllowance(tx, group);
  const { groupBookId, workspaceBookId, me: memberId } = group;
  // Held while an outsider is still in the log (round 4): the group log's sync sends every item once they are out.
  if (allowance === 'none' && (await outsiderDevices(tx, groupBookId, group.members)).length > 0) await markHeldTx(tx, groupBookId);
  const ws = await workspaceOfBook(tx, workspaceBookId);
  if (!ws) return 0;
  let written = 0;
  const taxSource = freshTaxSource(touchedFrom);
  const ids = new Set<string>();
  if (accountIds === 'all') {
    for (const [id] of await tx.values<[string]>(sql`SELECT id FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind IN ('asset', 'liability') ORDER BY id`)) ids.add(id);
    for (const [id] of await tx.values<[string]>(sql`SELECT account_id FROM nw_item_map WHERE group_book_id = ${groupBookId}`)) ids.add(id);
  } else for (const id of accountIds) ids.add(id);

  for (const accountId of ids) {
    const itemId = await itemIdOf(groupBookId, accountId);
    const account = await accountOf(tx, ws.workspaceId, accountId);
    const shared = (await isItem(tx, account)) && (await shareSettingOf(tx, accountId)) === 'total';
    if (shared && allowance === 'none') continue; // a shared item waits for the Share; removals below always go
    if (shared) {
      // The tax row only after this person's Share of the active proposal (task 10 review round 1): a Change to one tax
      // ID must not send it on a mere refresh (`live`) before the review has said what it now carries.
      const summary: ItemSummary = {
        ...(await computeItemSummary(tx, ws, accountId, memberId, workspaceBookId, today, allowance === 'all' ? group : null, taxSource, setAsides)),
        ...(await pocketOfTx(tx, ws, accountId, groupBookId)),
      };
      const hash = summaryHash(summary);
      const [sent] = await tx.values<[string]>(sql`SELECT summary_hash FROM nw_sent WHERE item_id = ${itemId}`);
      const [live] = await tx.values<[number]>(sql`SELECT removed FROM nw_items WHERE book_id = ${groupBookId} AND item_id = ${itemId}`);
      if (sent?.[0] === hash && live && Number(live[0]) === 0) continue;
      if (allowance === 'live' && !(live && Number(live[0]) === 0)) continue; // a new item waits for the Share
      await tx.run(sql`
        INSERT INTO nw_item_map (account_id, group_book_id, item_id) VALUES (${accountId}, ${groupBookId}, ${itemId})
        ON CONFLICT (account_id) DO UPDATE SET group_book_id = excluded.group_book_id, item_id = excluded.item_id`);
      await writeItemTx(tx, groupBookId, itemId, memberId, JSON.stringify(summary), false);
      await tx.run(sql`INSERT INTO nw_sent (item_id, summary_hash) VALUES (${itemId}, ${hash}) ON CONFLICT (item_id) DO UPDATE SET summary_hash = excluded.summary_hash`);
      written += 1;
      continue;
    }
    // Not shared (any more): an item this member had shared, still live in the log, is taken back.
    await tx.run(sql`DELETE FROM nw_sent WHERE item_id = ${itemId}`);
    const [live] = await tx.values<[string, number]>(sql`SELECT owner, removed FROM nw_items WHERE book_id = ${groupBookId} AND item_id = ${itemId}`);
    if (!live || live[0] !== memberId || Number(live[1]) !== 0) continue;
    await writeItemTx(tx, groupBookId, itemId, memberId, 'null', true);
    written += 1;
  }
  return written;
}

/**
 * A peer's `transferMinor` and `transfers` (new in this release; round 2), read defensively: the list only when every
 * entry is a string id with a whole-number part and they sum to `transferMinor`; otherwise no list, and the figure as
 * sent when it is a whole number, else 0. With no list, a partner's page shows no "Other transfers" row it cannot vouch for.
 */
function transfersOf(summary: Partial<Pick<ItemSummary, 'transferMinor' | 'transfers'>>): Pick<ItemSummary, 'transferMinor' | 'transfers'> {
  const transferMinor = Number.isSafeInteger(summary.transferMinor) ? summary.transferMinor! : 0;
  const list = summary.transfers;
  const good =
    Array.isArray(list) &&
    list.every((x) => x !== null && typeof x === 'object' && typeof x.transferId === 'string' && Number.isSafeInteger(x.minor)) &&
    list.reduce((sum, x) => sum + x.minor, 0) === transferMinor;
  return { transferMinor, transfers: good ? list.map((x) => ({ transferId: x.transferId, minor: x.minor })) : [] };
}

/**
 * This member's own accounts the group holds live right now — exactly what the other members receive (a hidden one, one
 * waiting for the Share, one taken back are not among them). The household's Assets and Liabilities count only these
 * of this phone's own, so both phones add up the same items.
 */
export async function ownSentAccountIds(database: Database, groupBookId: string): Promise<string[]> {
  const rows = await database.db.values<[string]>(sql`
    SELECT m.account_id FROM nw_item_map m
    JOIN nw_items i ON i.book_id = m.group_book_id AND i.item_id = m.item_id
    JOIN shared_books s ON s.book_id = m.group_book_id
    WHERE m.group_book_id = ${groupBookId} AND i.removed = 0 AND i.owner = s.member_id
    ORDER BY m.account_id`);
  return rows.map(([id]) => id);
}

/** The items other members share with this device's group (§8.2, §8.3): live ones only, never this member's own. */
export async function receivedItems(database: Database, groupBookId: string): Promise<(ItemSummary & { itemId: string })[]> {
  const [self] = await database.db.values<[string]>(sql`SELECT member_id FROM shared_books WHERE book_id = ${groupBookId}`);
  if (!self) return [];
  const rows = await database.db.values<[string, string, string]>(
    sql`SELECT item_id, owner, summary_json FROM nw_items WHERE book_id = ${groupBookId} AND removed = 0 AND owner <> ${self[0]} ORDER BY owner, item_id`,
  );
  const out: (ItemSummary & { itemId: string })[] = [];
  for (const [itemId, owner, json] of rows) {
    try {
      const summary = JSON.parse(json) as ItemSummary | null;
      // The owner is the row's, which the writer rule vouches for; never what the summary's own text claims.
      if (summary && typeof summary === 'object') {
        const { joint, sheet, face, pocketOf, setAsideMinor, sortOrder, base, ...rest } = summary;
        // Only a literal `true` makes an item joint; anything else a peer sends reads as off. A whole face and a set-aside
        // only on a joint item (a card's face too); a set-aside that is not a whole figure above nought reads as nothing set
        // aside. Any other item keeps its face's four digits and nothing else (partner paid-with).
        const jointFacts = joint === true ? { joint: true as const, ...faceOf(face), ...setAsideOf(setAsideMinor) } : digitsOf(face);
        out.push({ ...rest, ...transfersOf(summary), ...jointFacts, ...sheetOf(sheet), ...pocketOfSent(pocketOf), ...sortOrderOf(sortOrder), ...itemBaseOf(base, rest.balanceMinor, rest.currency), owner, itemId });
      }
    } catch {
      // A summary that does not parse is shown as nothing, not as a wrong number.
    }
  }
  return out;
}

/**
 * What the engine sends after a sync (task 6 review round 1): the items apply changed (a peer's edit or void of a
 * Household line on one of this device's accounts, `pending`), and every item whose summary is for a period that has
 * ended (§5.2: the period is today's cycle or month) or was made in an earlier year (its tax row is last year's). The hash skip keeps an unchanged one from going out.
 */
export async function refreshSummariesTx(tx: Db, pending: readonly string[], today: string): Promise<number> {
  const ids = new Set(pending);
  let own: [string, string][] = [];
  try {
    own = await tx.values<[string, string]>(sql`
      SELECT m.account_id, i.summary_json FROM nw_items i
      JOIN nw_item_map m ON m.item_id = i.item_id AND m.group_book_id = i.book_id
      JOIN shared_books s ON s.book_id = i.book_id AND s.member_id = i.owner
      WHERE i.removed = 0 AND s.state = 'active'`);
  } catch {
    return 0; // a database from before migration 0057
  }
  // A pocket last sent by a build before `pocketOf` goes out again once, naming its account (one row on both phones).
  const pockets = new Set(
    (await tx.values<[string]>(sql`SELECT a.id FROM accounts a JOIN accounts p ON p.id = a.parent_id WHERE a.kind = 'asset' AND p.kind = 'asset'`)).map(([id]) => id),
  );
  for (const [accountId, json] of own) {
    try {
      const summary = JSON.parse(json) as Pick<ItemSummary, 'period' | 'asOf' | 'pocketOf' | 'face' | 'sortOrder' | 'base'> | null;
      // A period that has ended, or a new year begun: a card's cycle can run over 1 January, and the new year's tax row
      // and December month-end must not wait for the cycle to close (task 10 review round 1).
      if (!summary?.period || summary.period.end < today) ids.add(accountId);
      else if (typeof summary.asOf !== 'string' || summary.asOf.slice(0, 4) !== today.slice(0, 4)) ids.add(accountId);
      else if (pockets.has(accountId) && !summary.pocketOf) ids.add(accountId);
      // Partner paid-with: digits or a place the sent summary lacks or has wrong — one sent by a build before they
      // travelled, or an account put in another place by Reorder cards, which marks nothing for a send.
      else if (await paidWithFactsStaleTx(tx, accountId, summary)) ids.add(accountId);
      // Household same net worth: the rate behind the sent base figure is not the one its own Net worth uses now.
      else if (await baseRateStaleTx(tx, accountId, summary.base, today)) ids.add(accountId);
    } catch {
      ids.add(accountId);
    }
  }
  // A joint account's set-aside changed where nothing marked it, or was never sent (a build before it travelled).
  // Read once for the check and the send that follows it (nothing at all on a phone with no joint account).
  const setAsides = freshSetAsideSource(tx, today);
  for (const accountId of await itemsWithStaleSetAsideTx(tx, today, setAsides)) ids.add(accountId);
  return ids.size === 0 ? 0 : sendSummariesTx(tx, [...ids], today, undefined, setAsides);
}

