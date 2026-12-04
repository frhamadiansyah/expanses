/**
 * Checking a card statement against what cicis holds (statement-check spec §3.2–§3.6).
 *
 * `prepareStatementCheck` reads the screenshots' lines, loads the card's transactions and pending drafts around the
 * period, matches them, and suggests a category for every row that is missing. Nothing is written. The owner answers
 * the gaps, and `recordStatementCheck` then posts, corrects and links everything in one database transaction.
 *
 * The statement's text is never stored: only the transactions the owner records, the check and its links persist.
 * The check tables are device-local, as the card's terms are; the transactions posted here sync as any other.
 */
import {
  type Candidate,
  CARD_CASHBACK,
  type CaptureLine,
  cardTopUpLines,
  expenseLines,
  FEE_CHARGE_DESCRIPTION,
  FEE_DAYS_BEFORE,
  FEE_REVERSAL_DAYS_AFTER,
  FEE_REVERSAL_DESCRIPTION,
  feeCandidateWindow,
  looksLikeRefund,
  matchStatement,
  categoryKeyOf,
  merchantKeyOf,
  openingBalanceLines,
  type PostingLine,
  readStatement,
  refundLines,
  type RowOutcome,
  type StatementPeriod,
  type StatementRow,
  transferLines,
  uuidv7,
} from '@expanses/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { ownerScope, type WorkspaceContext } from '../context';
import type { Database, Db, Tx } from '../database';
import { accounts, entries, transactions } from '../schema';
import { cardPostings, cards } from '../schema-cards';
import { draftTransactions } from '../schema-drafts';
import { cardStatementSettings, type StatementLinkKind, statementChecks, statementLinks } from '../schema-statements';
import { ensureSystemAccountTx, systemAccountId } from './accounts';
import { recordActivityTx } from './activity-log';
import { ensureCategoryByKeyTx } from './categories';
import { feeFieldsByCard } from './fee-columns';
import { cardTopsUpWallet, TOP_UP_KEY } from './money-in';
import { confirmDraftTx, listDrafts } from './drafts';
import { guessCategoryFromHistory } from './entry';
import { listTransactions, nativeBalancesTx, postTransactionTx, replaceTransactionTx, type TransactionView, voidTransactionTx } from './ledger';
import { cardStatement, cardStatementLines, postingDates } from './statements';
import { eventPostingOfTx } from './event-only';
import { postEventRecordTx, setPaidFromTx } from './shared-event-postings';

export class StatementCheckError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'NO_SUCH_CARD' | 'NEEDS_CATEGORY' | 'ASK_UNANSWERED' | 'NO_PREVIOUS_BALANCE' | 'MIXED_CURRENCY' | 'CURRENCY' | 'EVENT_POSTING' | 'TOP_UP',
    message: string,
  ) {
    super(message);
    this.name = 'StatementCheckError';
  }
}

/** Fees & charges, and Refunds for money back with no purchase to go back under: both made under Miscellaneous on first use (§3.3). */
const FEES = { key: 'miscellaneous.fees_charges', name: 'Fees & charges' };
const REFUNDS = { key: 'miscellaneous.refunds', name: 'Refunds' };
/** The parent both are made under when missing. */
const MISCELLANEOUS_KEY = 'miscellaneous';
/** Days either side of the period whose transactions may still be a statement row (the matcher's widest window and some). */
const CANDIDATE_MARGIN_DAYS = 7;
/** Why a statement older than the card's start cannot be recorded yet (S10). */
export const NO_PREVIOUS_BALANCE_MESSAGE = 'This statement is older than the card’s start: turn on Already paid off, or add the summary screenshot with the previous balance, to record it.';
/** The quiet adjustment's description begins with this; the main transaction list hides it by it. */
export const PAYMENTS_NOT_TRACKED_PREFIX = 'Payments not tracked (';

export interface CheckDraftRow extends StatementRow {
  /** The row's place in the statement, which decisions refer to. */
  index: number;
  outcome: RowOutcome;
  /** The category it will be recorded under, when it needs one. */
  categoryId: string | null;
  /**
   * Where the category came from: an earlier transaction, another row of the same merchant, the fee rule, Refunds for
   * money back with no purchase to go back under, or the owner.
   */
  categorySource: 'known' | 'same-merchant' | 'fee' | 'refund' | 'owner' | null;
  /**
   * A missing card purchase filed under Top-ups and said to be a top-up of a digital wallet: the wallet it went into
   * and the part of the charge that was the fee (0 for none). Recorded as the one top-up every door records
   * (`cardTopUpLines`), the card owing the row's whole amount. Absent on anything else.
   */
  topUp?: { walletAccountId: string; feeMinor: number } | null;
}

export interface FlaggedTransaction {
  transactionId: string;
  on: string;
  description: string;
  amountMinor: number;
}

export interface PreparedCheck {
  cardAccountId: string;
  period: StatementPeriod;
  currency: string;
  rows: CheckDraftRow[];
  flagged: FlaggedTransaction[];
  closingMinor: number | null;
  previousMinor: number | null;
  emptyImages: number[];
  untrackedPaymentsMinor: number;
  untrackedPaymentsCount: number;
  /** cicis's closing for the period before recording. */
  cardBalanceAtEndMinor: number;
  /** The card's opening is later than the period's start (S10). */
  startsAfterPeriod: boolean;
  /**
   * The whole period is before the card's start: every row is older than the card, so the check starts out recorded
   * as already paid off (`paidOff`), by the date rule a purchase typed in follows (owner, 22 Nov 2026). Left out by an
   * older reading, false.
   */
  endsBeforeStart?: boolean;
  /**
   * Older than the card's start with no previous balance read, now or by an earlier check of the period: recording
   * waits for the summary screenshot that shows it.
   */
  needsPreviousBalance: boolean;
  alreadyChecked: boolean;
  /** The card's Track card payments setting (S7), which decides what a credit switched to a card payment becomes. */
  trackPayments: boolean;
  /** The day the check was prepared for: what recording reads the card's balance on, unless told otherwise. */
  today: string;
  /**
   * The card's instalment rows (worked out from its plans, never stored) the check could match a statement row with, by
   * candidate id (`instalment:` and the line's key). A row matched to one is linked to nothing: there is no transaction
   * to link, and nothing is recorded for it.
   */
  instalments: { id: string; on: string; description: string; amountMinor: number }[];
}

export interface CheckDecisions {
  /** Row index → which amount stands for an "Amount differs" row. Unanswered keeps what was recorded. */
  differs: Record<number, 'statement' | 'mine'>;
  /** Transaction id → what to do with a transaction the statement does not show. Unanswered keeps it. */
  flagged: Record<string, 'keep' | 'delete' | { moveTo: string }>;
  /** Row index → the candidate id chosen for a row the matcher could not decide. */
  ask: Record<number, string>;
  /** Move the card's start to the day before this statement, owing its previous balance (S10). */
  moveStart: boolean;
  /**
   * A statement older than the card's start, recorded as already paid off: each purchase it is missing is spending in
   * its own month with a settlement beside it, so the card owes today what it owed, and no previous balance is needed.
   * Its payments are not recorded — the settlements stand for them — and the card's start stays where it is.
   */
  paidOff?: boolean;
  /**
   * Which of the account's cards the statement's purchases and refunds were made on, for an account carrying more than
   * one: each one recorded from the statement names it, so the card's statement puts it under that card's digits.
   */
  cardId?: string | null;
}

export interface StatementCheckRow {
  id: string;
  cardAccountId: string;
  periodStart: string;
  periodEnd: string;
  closingMinor: number | null;
  previousMinor: number | null;
  status: 'reconciled' | 'differs' | 'open';
  differenceMinor: number;
  checkedAt: string;
}

export interface StatementLinkRow {
  checkId: string;
  transactionId: string;
  kind: StatementLinkKind;
}

const DAY_MS = 86_400_000;
function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** A `Database` whose reads run on the open transaction, for read helpers that take one. Never opens a transaction. */
function within(database: Database, tx: Tx): Database {
  return {
    ...database,
    db: tx,
    transaction: () => {
      throw new Error('A statement check does not nest transactions');
    },
  };
}

const DRAFT_PREFIX = 'draft:';
const draftIdOf = (candidateId: string): string | null => (candidateId.startsWith(DRAFT_PREFIX) ? candidateId.slice(DRAFT_PREFIX.length) : null);
/** A candidate that is an instalment row of a plan: matched, it stands for the bank's line, and nothing is written for it. */
export const INSTALMENT_CANDIDATE_PREFIX = 'instalment:';
export const isInstalmentCandidate = (candidateId: string): boolean => candidateId.startsWith(INSTALMENT_CANDIDATE_PREFIX);

/** A row is recorded under a category: a missing purchase, fee or refund. A card payment needs none. */
const needsCategory = (outcome: RowOutcome): boolean => outcome.status === 'missing' && outcome.as !== 'payment';

/** The card's opening: the earliest posting between it and the opening-balance equity that no check posted, nor a plan's owed line (0124), nor a paid-off purchase's settlement. */
async function openingOfCard(db: Db, ws: WorkspaceContext, cardAccountId: string): Promise<{ id: string; occurredOn: string } | null> {
  const equityId = await systemAccountId(db, ws, 'opening_balance');
  const rows = await db.values<[string, string]>(sql`
    SELECT t.id, t.occurred_on FROM transactions t
    WHERE t.workspace_id = ${ws.workspaceId} AND t.status = 'posted'
      AND EXISTS (SELECT 1 FROM entries e WHERE e.transaction_id = t.id AND e.account_id = ${cardAccountId})
      AND EXISTS (SELECT 1 FROM entries e WHERE e.transaction_id = t.id AND e.account_id = ${equityId})
      AND t.id NOT IN (SELECT transaction_id FROM statement_links)
      AND (t.external_ref IS NULL OR (t.external_ref NOT LIKE 'plan-owed:%' AND t.external_ref NOT LIKE 'before-app:%'))
    ORDER BY t.occurred_on, t.created_at LIMIT 1
  `);
  const [row] = rows;
  return row ? { id: row[0], occurredOn: row[1] } : null;
}

async function cardOf(db: Db, ws: WorkspaceContext, cardAccountId: string): Promise<{ id: string; currency: string }> {
  const [card] = await db
    .select({ id: accounts.id, currency: accounts.currency })
    .from(accounts)
    .where(and(eq(accounts.id, cardAccountId), eq(accounts.workspaceId, ws.workspaceId)));
  if (!card) throw new StatementCheckError('NOT_FOUND', 'That card is not in this workspace');
  return { id: card.id, currency: card.currency ?? ws.baseCurrency };
}

/**
 * A category by its key, made under Miscellaneous the first time a check needs it (§3.3). Looked up as the posting
 * will file it: the book's own copy, else the oldest.
 */
/** Fees & charges or Refunds, the open book's own, made under Miscellaneous the first time a row needs it. */
function categoryByKeyTx(tx: Db, ws: WorkspaceContext, spec: { key: string; name: string }): Promise<string> {
  return ensureCategoryByKeyTx(tx, ws, { ...spec, kind: 'expense', parentKey: MISCELLANEOUS_KEY });
}

/** The transactions checks posted or linked as statement rows: they stay candidates, whatever they post against. */
async function linkedRows(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ transactionId: statementLinks.transactionId })
    .from(statementLinks)
    .where(and(inArray(statementLinks.transactionId, [...ids]), inArray(statementLinks.kind, ['matched', 'recorded', 'differs-kept', 'differs-updated'])));
  return new Set(rows.map((r) => r.transactionId));
}

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
/** Days in a period, both ends counted; days two periods share. */
const daysIn = (p: StatementPeriod) => dayNumber(p.end) - dayNumber(p.start) + 1;
const daysShared = (a: StatementPeriod, b: StatementPeriod) => Math.min(dayNumber(a.end), dayNumber(b.end)) - Math.max(dayNumber(a.start), dayNumber(b.start)) + 1;

/**
 * Two periods of one card name the same statement when they share more than half of the shorter one's days: dates
 * typed a few days off and then corrected still name it, while neighbouring statements typed a day into each other
 * do not.
 */
export function sameStatement(a: StatementPeriod, b: StatementPeriod): boolean {
  return daysShared(a, b) * 2 > Math.min(daysIn(a), daysIn(b));
}

/** The check already made of this statement, if any: the one with the same dates, else the one sharing most days. */
async function checkOfStatement(db: Db, cardAccountId: string, period: StatementPeriod) {
  const checks = await db.select().from(statementChecks).where(eq(statementChecks.cardAccountId, cardAccountId));
  return checks
    .filter((c) => sameStatement(period, { start: c.periodStart, end: c.periodEnd }))
    .sort((a, b) => daysShared(period, { start: b.periodStart, end: b.periodEnd }) - daysShared(period, { start: a.periodStart, end: a.periodEnd }))[0];
}

/**
 * The transactions a check of another statement of this card already took: each is that statement's row, so it is
 * no candidate for this one. Links of this statement's own check stay, even under corrected dates, so checking it
 * again finds them again.
 */
async function takenByOtherChecks(db: Db, cardAccountId: string, period: StatementPeriod, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ transactionId: statementLinks.transactionId, start: statementChecks.periodStart, end: statementChecks.periodEnd })
    .from(statementLinks)
    .innerJoin(statementChecks, eq(statementLinks.checkId, statementChecks.id))
    .where(and(eq(statementChecks.cardAccountId, cardAccountId), inArray(statementLinks.transactionId, [...ids])));
  return new Set(rows.filter((r) => !sameStatement(period, { start: r.start, end: r.end })).map((r) => r.transactionId));
}

/**
 * Each row's key, the same whatever dates the period was typed with: its date, amount and direction, and which of
 * its alike rows it is. A missing row is recorded with it in its ref; the payments line keeps the keys it sums.
 */
function rowKeysOf(rows: readonly StatementRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = `${row.on}:${row.amountMinor}:${row.direction}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return `${key}:${n}`;
  });
}
const rowRefPrefix = (cardAccountId: string) => `statement:${cardAccountId}:`;
const paymentsRefPrefix = (cardAccountId: string) => `statement-payments:${cardAccountId}:`;
/** The row key a check's posting was recorded under, from its ref (`statement:{card}:{start}:{key}`). */
function keyOfRef(ref: string | null | undefined, cardAccountId: string): string | null {
  if (!ref?.startsWith(rowRefPrefix(cardAccountId))) return null;
  const parts = ref.slice(rowRefPrefix(cardAccountId).length).split(':');
  return parts.length === 5 ? parts.slice(1).join(':') : null;
}
/** The row keys the payments line sums, from its ref. */
function keysOfPaymentsRef(ref: string | null | undefined, cardAccountId: string): Set<string> {
  if (!ref?.startsWith(paymentsRefPrefix(cardAccountId))) return new Set();
  return new Set(ref.slice(paymentsRefPrefix(cardAccountId).length).split(',').filter((k) => k !== ''));
}

/** What a recorded transaction is to the card: a charge or a credit, and of which kind. Null when it is not one. */
function candidateOf(view: TransactionView, cardAccountId: string, postedOn: string | undefined, linked: ReadonlySet<string>): Candidate | null {
  // An opening and a balance correction (the "Payments not tracked" line, a start's bridge) are not statement rows; a
  // card payment a check recorded against the correction account is one, and stays one.
  const keys = view.entries.map((e) => e.accountSystemKey);
  if (keys.includes('opening_balance')) return null;
  if (keys.includes('balance_correction') && !linked.has(view.id)) return null;
  const onCard = view.entries.filter((e) => e.accountId === cardAccountId).reduce((sum, e) => sum + e.amountMinor, 0);
  if (onCard === 0) return null;
  const direction = onCard < 0 ? 'out' : 'in';
  const others = view.entries.filter((e) => e.accountId !== cardAccountId);
  const fromCategory = others.some((e) => e.accountKind === 'income' || e.accountKind === 'expense');
  const kind = direction === 'out' ? 'purchase' : fromCategory ? 'refund' : 'payment';
  return { id: view.id, on: postedOn ?? view.occurredOn, amountMinor: Math.abs(onCard), direction, kind, description: view.description, isDraft: false };
}

/**
 * Matches the screenshots' rows with the card's transactions and suggests categories. Writes nothing but Fees &
 * charges or Refunds, made the first time a row needs one.
 */
export async function prepareStatementCheck(
  database: Database,
  ws: WorkspaceContext,
  input: { cardAccountId: string; period: StatementPeriod; images: CaptureLine[][]; today: string },
): Promise<PreparedCheck> {
  const { cardAccountId, period } = input;
  const card = await cardOf(database.db, ws, cardAccountId);
  const reading = readStatement(input.images, period, card.currency);
  const trackPayments = await getTrackPayments(database, cardAccountId);

  // The card's balance counts what it paid in every workspace, so every one of those transactions may be a row.
  const window = { accountId: cardAccountId, from: addDays(period.start, -CANDIDATE_MARGIN_DAYS), to: addDays(period.end, CANDIDATE_MARGIN_DAYS), limit: 2000 };
  const views = await listTransactions(database, ownerScope(ws), window);
  // A category is only taken from what this workspace holds: a row is recorded here, under this workspace's categories.
  const here = ws.bookId ? new Set((await listTransactions(database, ws, window)).map((v) => v.id)) : null;
  const posted = await postingDates(database, ws, views.map((v) => v.id));
  const viewById = new Map(views.filter((v) => here === null || here.has(v.id)).map((v) => [v.id, v]));
  const linked = await linkedRows(database.db, views.map((v) => v.id));
  const taken = await takenByOtherChecks(database.db, cardAccountId, period, views.map((v) => v.id));
  const candidates: Candidate[] = [];
  for (const view of [...views].reverse()) {
    if (taken.has(view.id)) continue;
    const candidate = candidateOf(view, cardAccountId, posted.get(view.id), linked);
    if (candidate) candidates.push(candidate);
  }
  /*
   * The Fee waiver page's own fee charge and reversal (owner ruling, 13 Nov 2026): the bank posts them weeks from the
   * day the page dated them, so each carries its fee's window, and those dated outside the usual margin are looked for
   * too. A statement row of the same amount in that window is them, never missing.
   */
  const feeOn = (await feeFieldsByCard(database.db, ws)).get(cardAccountId)?.annualFeeOn ?? null;
  if (feeOn) {
    const reach = FEE_DAYS_BEFORE + FEE_REVERSAL_DAYS_AFTER;
    const wideWindow = { accountId: cardAccountId, from: addDays(period.start, -reach), to: addDays(period.end, reach), limit: 2000 };
    const wide = await listTransactions(database, ownerScope(ws), wideWindow);
    const hereWide = ws.bookId ? new Set((await listTransactions(database, ws, wideWindow)).map((v) => v.id)) : null;
    const seen = new Set(candidates.map((c) => c.id));
    const widePosted = await postingDates(database, ws, wide.map((v) => v.id));
    for (const view of wide) {
      if (seen.has(view.id) || taken.has(view.id) || (view.description !== FEE_CHARGE_DESCRIPTION && view.description !== FEE_REVERSAL_DESCRIPTION)) continue;
      if (hereWide !== null && !hereWide.has(view.id)) continue;
      const candidate = candidateOf(view, cardAccountId, widePosted.get(view.id), linked);
      if (candidate) {
        candidates.push(candidate);
        viewById.set(view.id, view);
      }
    }
    for (const c of candidates) {
      const window = feeCandidateWindow(c.description, c.direction, feeOn, c.on);
      if (window) c.feeWindow = window;
    }
  }
  const lo = addDays(period.start, -CANDIDATE_MARGIN_DAYS);
  const hi = addDays(period.end, CANDIDATE_MARGIN_DAYS);
  // A draft read in another currency (a purchase abroad, in the merchant's figure) is no candidate: a row is matched by
  // its amount, and that figure is not the card's. It waits in Review, where the charged figure is asked.
  const drafts = (await listDrafts(database, ws)).filter((d) => d.occurredOn >= lo && d.occurredOn <= hi && d.currency === card.currency);
  const draftById = new Map(drafts.map((d) => [d.id, d]));
  for (const d of drafts) {
    const base = { id: `${DRAFT_PREFIX}${d.id}`, on: d.occurredOn, amountMinor: Math.abs(d.amountMinor), description: d.description, isDraft: true };
    if (d.kind === 'transfer' && d.toAccountId === cardAccountId) candidates.push({ ...base, direction: 'in', kind: 'payment' });
    else if (d.kind === 'expense' && d.accountId === cardAccountId) candidates.push({ ...base, direction: 'out', kind: 'purchase' });
    else if (d.kind === 'income' && d.accountId === cardAccountId) candidates.push({ ...base, direction: 'in', kind: 'refund' });
  }
  // Each month's instalment of a plan is a charge the bank prints ("CICILAN 01/12"): a row it matches is no missing
  // purchase, so nothing is recorded twice. The instalments are worked out from the plans, on their statement dates.
  const instalments = (await cardStatementLines(database, ws, cardAccountId))
    .filter((line) => line.instalment && line.statementOn >= lo && line.statementOn <= hi && line.owedMinor > 0)
    .map((line) => ({
      id: `${INSTALMENT_CANDIDATE_PREFIX}${line.key}`,
      on: line.statementOn,
      description: `${line.description} ${line.instalment!.number}/${line.instalment!.of}`,
      amountMinor: line.owedMinor,
    }));
  for (const line of instalments) candidates.push({ ...line, direction: 'out', kind: 'purchase', isDraft: false });

  const purchases = candidates.filter((c) => c.kind === 'purchase');
  const refundHints = new Map<number, boolean>();
  reading.rows.forEach((row, i) => {
    if (row.direction !== 'in') return;
    const earlier = [
      ...reading.rows.filter((r) => r.direction === 'out' && r.on <= row.on),
      ...purchases.filter((c) => c.on <= row.on),
    ].map((p) => ({ description: p.description, amountMinor: p.amountMinor }));
    refundHints.set(i, looksLikeRefund(row, earlier));
  });

  // The owner's earlier answers for this statement stand: a row a check already recorded is that posting, whatever
  // kind the reading now takes it for, and a credit the payments line already sums stays in it.
  const existing = await checkOfStatement(database.db, cardAccountId, period);
  const keys = rowKeysOf(reading.rows);
  const refOf = new Map(views.map((v) => [v.id, v.externalRef]));
  const recordedAs = new Map<string, string>();
  for (const c of candidates) {
    const key = c.isDraft ? null : keyOfRef(refOf.get(c.id), cardAccountId);
    if (key !== null && !recordedAs.has(key)) recordedAs.set(key, c.id);
  }
  const fixed = new Map<number, RowOutcome>();
  keys.forEach((key, i) => {
    const id = recordedAs.get(key);
    if (id !== undefined) fixed.set(i, { row: i, status: 'matched', candidateIds: [id] });
  });
  const adopted = new Set([...fixed.values()].flatMap((o) => (o.status === 'matched' ? o.candidateIds : [])));
  const open = reading.rows.map((_, i) => i).filter((i) => !fixed.has(i));
  const openHints = new Map<number, boolean>();
  open.forEach((i, j) => {
    const hint = refundHints.get(i);
    if (hint !== undefined) openHints.set(j, hint);
  });
  const result = matchStatement(open.map((i) => reading.rows[i]!), candidates.filter((c) => !adopted.has(c.id)), { period, trackPayments, refundHints: openHints });
  const inPaymentsLine = existing ? await paymentsLineKeys(database.db, existing.id, cardAccountId) : new Set<string>();
  const outcomes: RowOutcome[] = reading.rows.map((row, i) => {
    const done = fixed.get(i);
    if (done) return done;
    const outcome = { ...result.outcomes[open.indexOf(i)]!, row: i };
    if (outcome.status === 'missing' && row.direction === 'in' && inPaymentsLine.has(keys[i]!)) return { row: i, status: 'payment-untracked' };
    return outcome;
  });
  // An instalment row the statement does not show is no transaction to keep or delete: it is left out of the list.
  const flagged = result.flagged.filter((id) => !isInstalmentCandidate(id));

  // Fees & charges and Refunds are made on first use, here, only when a row needs them.
  const made = new Map<string, string>();
  const ensure = async (spec: { key: string; name: string }) => {
    if (!made.has(spec.key)) made.set(spec.key, await database.transaction((tx) => categoryByKeyTx(tx, ws, spec)));
    return made.get(spec.key)!;
  };
  const categoryOfView = (id: string): string | null => {
    const lines = viewById.get(id)?.entries.filter((e) => e.accountKind === 'expense') ?? [];
    return lines.length === 1 ? lines[0]!.accountId : null;
  };
  const rows: CheckDraftRow[] = [];
  for (const [index, row] of reading.rows.entries()) {
    const outcome = outcomes[index]!;
    let categoryId: string | null = null;
    let categorySource: CheckDraftRow['categorySource'] = null;
    // A matched draft with no category is recorded with the row, so it wants one too.
    const draftWithout = (outcome.status === 'matched' ? outcome.candidateIds : outcome.status === 'differs' ? [outcome.candidateId] : [])
      .map((id) => draftById.get(draftIdOf(id) ?? ''))
      .some((d) => d !== undefined && d.kind !== 'transfer' && !d.categoryAccountId);
    if (needsCategory(outcome) || draftWithout) {
      // A fee, or a fee credited back: both are Fees & charges, the reversal taking it back down.
      if (outcome.status === 'missing' && (outcome.as === 'fee' || (outcome.as === 'refund' && row.isFee))) {
        categoryId = await ensure(FEES);
        categorySource = 'fee';
      } else {
        // This card's own history first: one card may carry a platform's food and another its rides, both "GRAB*".
        categoryId = (await guessFromCard(database, ws, cardAccountId, row.description)) ?? (await guessCategoryFromHistory(database, ws, row.description));
        // A refund with no merchant history goes back under the most recent earlier purchase of the same amount.
        if (!categoryId && outcome.status === 'missing' && outcome.as === 'refund') {
          const same = purchases
            .filter((c) => !c.isDraft && c.amountMinor === row.amountMinor && c.on <= row.on)
            .sort((a, b) => b.on.localeCompare(a.on))[0];
          categoryId = same ? categoryOfView(same.id) : null;
        }
        if (categoryId) categorySource = 'known';
        else if (outcome.status === 'missing' && outcome.as === 'refund') {
          // The purchase it reverses may be on this statement too: it goes back under that row's category, taken now
          // when it has one, or filled with it when the owner chooses one (same merchant). Only money back with no
          // purchase to go back under is filed as Refunds.
          const key = merchantKeyOf(row.description);
          const reverses = rows
            .filter((r) => r.direction === 'out' && r.on <= row.on && (r.amountMinor === row.amountMinor || (key !== '' && merchantKeyOf(r.description) === key)))
            .at(-1);
          if (reverses) {
            categoryId = reverses.categoryId;
            categorySource = categoryId ? 'known' : null;
          } else {
            categoryId = await ensure(REFUNDS);
            categorySource = 'refund';
          }
        }
      }
    }
    rows.push({ ...row, index, outcome, categoryId, categorySource });
  }

  const byCandidate = new Map(candidates.map((c) => [c.id, c]));
  const opening = await openingOfCard(database.db, ws, cardAccountId);
  const startsAfterPeriod = opening !== null && opening.occurredOn > period.start;

  return {
    cardAccountId,
    period,
    currency: card.currency,
    ...untrackedOf(rows),
    rows,
    flagged: flagged.map((id) => {
      const c = byCandidate.get(id)!;
      return { transactionId: id, on: c.on, description: c.description, amountMinor: c.amountMinor };
    }),
    closingMinor: reading.closingMinor,
    previousMinor: reading.previousMinor,
    emptyImages: reading.emptyImages,
    cardBalanceAtEndMinor: (await cardStatement(database, ws, cardAccountId, period, input.today)).closingMinor,
    startsAfterPeriod,
    endsBeforeStart: opening !== null && opening.occurredOn > period.end,
    needsPreviousBalance: startsAfterPeriod && reading.previousMinor === null && (existing?.previousMinor ?? null) === null,
    alreadyChecked: existing !== undefined,
    trackPayments,
    today: input.today,
    instalments,
  };
}

/**
 * The category this card's own purchases of the same merchant were last filed under: the newest one, read by the
 * merchant a category is chosen for (`categoryKeyOf`), so "GRAB* A-6XYZ" finds the card's earlier "GRAB* B-2KQ".
 * Narrowed to the open workspace's categories, as any guess is. Null when the card has none.
 */
async function guessFromCard(database: Database, ws: WorkspaceContext, cardAccountId: string, description: string): Promise<string | null> {
  const key = categoryKeyOf(description);
  if (!key) return null;
  const inBook = ws.bookId ? sql`AND e.account_id IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})` : sql``;
  const rows = await database.db.values<[string, string, string]>(sql`
    SELECT t.id, t.description, e.account_id
    FROM entries e
    JOIN transactions t ON t.id = e.transaction_id
    JOIN accounts a ON a.id = e.account_id
    WHERE e.workspace_id = ${ws.workspaceId}
      AND t.status = 'posted'
      AND a.kind = 'expense'
      -- Cashback & rewards is money back into the card, never a purchase's category: no evidence for a row.
      AND (a.system_key IS NULL OR a.system_key <> ${CARD_CASHBACK.key})
      AND EXISTS (SELECT 1 FROM entries c WHERE c.transaction_id = t.id AND c.account_id = ${cardAccountId})
      ${inBook}
    ORDER BY t.occurred_on DESC, t.created_at DESC
    LIMIT 400
  `);
  const categories = new Map<string, { description: string; ids: Set<string> }>();
  for (const [id, seen, category] of rows) {
    const one = categories.get(id) ?? { description: seen, ids: new Set<string>() };
    one.ids.add(category);
    categories.set(id, one);
  }
  for (const { description: seen, ids } of categories.values()) {
    if (ids.size === 1 && categoryKeyOf(seen) === key) return [...ids][0]!;
  }
  return null;
}

/**
 * The owner chose a category for one row: it is theirs, and every unanswered row of the same merchant in this check
 * takes it too — the category only, never a top-up's wallet and fee, which are one row's. Pure; the rows given are not
 * changed.
 */
export function fillSameMerchant(rows: CheckDraftRow[], index: number, categoryId: string): CheckDraftRow[] {
  const chosen = rows.find((r) => r.index === index);
  if (!chosen) return rows;
  // By the merchant a category is chosen for: every "GRAB* …" line is Grab, whatever code follows the `*`.
  const key = categoryKeyOf(chosen.description);
  return rows.map((r) => {
    // Another category than the row had takes it out of being a top-up: Into and Fee went with Top-ups.
    if (r.index === index) return r.categoryId === categoryId ? { ...r, categorySource: 'owner' } : { ...r, categoryId, categorySource: 'owner', topUp: null };
    if (r.categoryId === null && needsCategory(r.outcome) && key !== '' && categoryKeyOf(r.description) === key) {
      return { ...r, categoryId, categorySource: 'same-merchant' };
    }
    return r;
  });
}

/** The row keys the check's standing payments line sums. */
async function paymentsLineKeys(db: Db, checkId: string, cardAccountId: string): Promise<Set<string>> {
  const [line] = await db
    .select({ externalRef: transactions.externalRef })
    .from(statementLinks)
    .innerJoin(transactions, eq(statementLinks.transactionId, transactions.id))
    .where(and(eq(statementLinks.checkId, checkId), eq(statementLinks.kind, 'payments-untracked'), eq(transactions.status, 'posted')));
  return keysOfPaymentsRef(line?.externalRef, cardAccountId);
}

/** The statement's card payments that match nothing recorded: one quiet line on the card (§3.6). */
function untrackedOf(rows: readonly CheckDraftRow[]): { untrackedPaymentsMinor: number; untrackedPaymentsCount: number } {
  const untracked = rows.filter((r) => r.outcome.status === 'payment-untracked');
  return { untrackedPaymentsMinor: untracked.reduce((sum, r) => sum + r.amountMinor, 0), untrackedPaymentsCount: untracked.length };
}

/** The check with the owner's rows, its payments line counted from them. Pure. */
export function withRows(prepared: PreparedCheck, rows: CheckDraftRow[]): PreparedCheck {
  return { ...prepared, rows, ...untrackedOf(rows) };
}

/** A credit row the owner may call money back or a card payment: one still to record or in the payments line. */
export function creditKindOf(row: CheckDraftRow): 'refund' | 'payment' | null {
  if (row.direction !== 'in') return null;
  if (row.outcome.status === 'payment-untracked') return 'payment';
  if (row.outcome.status === 'missing') return row.outcome.as === 'payment' ? 'payment' : 'refund';
  return null;
}

/**
 * The owner says what a missing credit is: money back, recorded under a category, or a card payment — into the
 * payments line, or recorded as a card payment when the card's payments are tracked. The category it had stays, so
 * switching back restores it. Any other row is left as it is. Pure; the rows given are not changed.
 */
export function setCreditKind(rows: CheckDraftRow[], index: number, kind: 'refund' | 'payment', trackPayments: boolean): CheckDraftRow[] {
  return rows.map((r) => {
    if (r.index !== index || creditKindOf(r) === null) return r;
    const outcome: RowOutcome =
      kind === 'refund' ? { row: r.outcome.row, status: 'missing', as: 'refund' } : trackPayments ? { row: r.outcome.row, status: 'missing', as: 'payment' } : { row: r.outcome.row, status: 'payment-untracked' };
    return { ...r, outcome };
  });
}

/** A transaction's lines as they stand, to post again with a change. */
async function linesOf(tx: Db, ws: WorkspaceContext, id: string) {
  const [row] = await tx
    .select({ occurredOn: transactions.occurredOn, description: transactions.description, status: transactions.status })
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.workspaceId, ws.workspaceId)));
  if (!row) throw new StatementCheckError('NOT_FOUND', `Transaction ${id} is not in this workspace`);
  const lines = await tx
    .select({ accountId: entries.accountId, amountMinor: entries.amountMinor, currency: entries.currency, memo: entries.memo, spendCategoryId: entries.spendCategoryId, fxRateToBase: entries.fxRateToBase })
    .from(entries)
    .where(eq(entries.transactionId, id))
    .orderBy(asc(entries.id));
  const ratesToBase = Object.fromEntries(lines.map((l) => [l.currency, l.fxRateToBase]));
  const posting: PostingLine[] = lines.map(({ fxRateToBase: _rate, ...l }) => l);
  return { ...row, lines: posting, ratesToBase };
}

/** Why a check leaves a shared event's transaction alone: the record is changed on the event, never here (C1). */
const onTheEvent = (description: string) => `“${description}” follows a shared event’s record. Change it on the event.`;

/**
 * "Use the statement's figure" on a transaction a shared event put on this card (final review C1). Replacing it here
 * would leave the record saying otherwise, and the next change to the record would post it again: the card charged
 * twice. What a card in another currency than the expense was charged is this phone's own fact (ruling R5), so that
 * figure is written where the derivation reads it and the derivation brings the transaction in line. An expense in the
 * card's own currency is charged exactly its amount, and that amount is the record's: it is changed on the event.
 * Returns the transaction that now stands.
 */
async function statementFigureOnEventTx(tx: Tx, cardAccountId: string, derived: { bookId: string; recordId: string; kind: 'expense' | 'settlement' }, statementMinor: number, description: string): Promise<string> {
  const [record] =
    derived.kind === 'expense'
      ? await tx.values<[string, string | null, string | null]>(sql`
          SELECT x.currency, p.account_id, a.currency
          FROM event_expenses x JOIN event_postings p ON p.book_id = x.book_id AND p.record_id = x.id
          LEFT JOIN accounts a ON a.id = p.account_id
          WHERE x.book_id = ${derived.bookId} AND x.id = ${derived.recordId}`)
      : [];
  if (!record || record[1] !== cardAccountId || record[2] === null || record[0] === record[2] || !(statementMinor > 0)) {
    throw new StatementCheckError('EVENT_POSTING', onTheEvent(description));
  }
  await setPaidFromTx(tx, derived.bookId, derived.recordId, 'expense', { accountId: cardAccountId, amountMinor: statementMinor });
  await postEventRecordTx(tx, derived.bookId, 'expense', derived.recordId, null);
  const [now] = await tx.values<[string | null, string | null]>(sql`SELECT transaction_id, unposted FROM event_postings WHERE book_id = ${derived.bookId} AND record_id = ${derived.recordId}`);
  if (!now || now[0] === null || now[1] !== null) throw new StatementCheckError('EVENT_POSTING', onTheEvent(description));
  return now[0];
}

/** The same lines with the card's side at `amountMinor`, the other side scaled to match. Never a zero line. */
function rescaled(lines: PostingLine[], cardAccountId: string, amountMinor: number): PostingLine[] {
  if (new Set(lines.map((l) => l.currency)).size > 1) throw new StatementCheckError('MIXED_CURRENCY', 'A transaction in two currencies is corrected on its own screen');
  const onCard = lines.filter((l) => l.accountId === cardAccountId).reduce((sum, l) => sum + l.amountMinor, 0);
  const factor = amountMinor / Math.abs(onCard);
  const out = lines.map((l) => ({ ...l, amountMinor: Math.round(l.amountMinor * factor) }));
  // Rounding left over lands on the largest line off the card, so the posting still balances.
  const rest = out.reduce((sum, l) => sum + l.amountMinor, 0);
  if (rest !== 0) {
    const largest = out.filter((l) => l.accountId !== cardAccountId).sort((a, b) => Math.abs(b.amountMinor) - Math.abs(a.amountMinor))[0];
    if (largest) largest.amountMinor -= rest;
  }
  // A small side scaled to nothing is dropped; what is left still balances.
  return out.filter((l) => l.amountMinor !== 0);
}

/** What the card owed at the end of a day: everything posted on it up to then. */
async function owedAt(tx: Db, ws: WorkspaceContext, cardAccountId: string, day: string): Promise<number> {
  return -((await nativeBalancesTx(tx, ws, day))[cardAccountId] ?? 0);
}

/** The posting that keeps a moved card's later balance whole (S10), while its history is checked statement by statement. */
const bridgeRefOf = (cardAccountId: string) => `statement-bridge:${cardAccountId}`;

/** Missing rows are recorded with this ref: the period's start, then the row's key (`rowKeysOf`). */
function externalRefsOf(prepared: PreparedCheck): { refs: Map<number, string>; keys: Map<number, string> } {
  const keyList = rowKeysOf(prepared.rows);
  const keys = new Map(prepared.rows.map((row, i) => [row.index, keyList[i]!]));
  const refs = new Map([...keys].map(([index, key]) => [index, `${rowRefPrefix(prepared.cardAccountId)}${prepared.period.start}:${key}`]));
  return { refs, keys };
}

/**
 * Records a finished check in one database transaction: moves the card's start if asked, confirms matched drafts,
 * posts missing rows, applies the owner's answers, posts the "Payments not tracked" adjustment, keeps a moved card's
 * bridge right, and saves the check with its links. Checking the same period again reuses the check and posts
 * nothing twice. `today` (the day the card's balance is read on) defaults to the day the check was prepared for.
 */
export async function recordStatementCheck(
  database: Database,
  ws: WorkspaceContext,
  prepared: PreparedCheck,
  decisions: CheckDecisions,
  today: string = prepared.today,
): Promise<{ checkId: string; status: 'reconciled' | 'differs' | 'open'; differenceMinor: number }> {
  const gap = prepared.rows.find((r) => needsCategory(r.outcome) && r.categoryId === null);
  if (gap) throw new StatementCheckError('NEEDS_CATEGORY', `Choose a category for “${gap.description}”`);
  const unanswered = prepared.rows.find((r) => r.outcome.status === 'ask' && !r.outcome.candidateIds.includes(decisions.ask[r.index] ?? ''));
  if (unanswered) throw new StatementCheckError('ASK_UNANSWERED', `Say which recorded transaction “${unanswered.description}” is`);
  if ((prepared.needsPreviousBalance && !decisions.paidOff) || (decisions.moveStart && !decisions.paidOff && prepared.previousMinor === null)) {
    throw new StatementCheckError('NO_PREVIOUS_BALANCE', NO_PREVIOUS_BALANCE_MESSAGE);
  }
  const { cardAccountId, period } = prepared;
  const card = await cardOf(database.db, ws, cardAccountId);
  for (const answer of Object.values(decisions.flagged)) {
    if (typeof answer !== 'object') continue;
    const [to] = await database.db
      .select({ currency: accounts.currency })
      .from(accounts)
      .where(and(eq(accounts.id, answer.moveTo), eq(accounts.workspaceId, ws.workspaceId)));
    if (!to) throw new StatementCheckError('NOT_FOUND', 'That card is not in this workspace');
    if (to.currency !== card.currency) throw new StatementCheckError('CURRENCY', `Move it to a ${card.currency} card`);
  }
  const { refs, keys } = externalRefsOf(prepared);

  return database.transaction(async (tx) => {
    const now = new Date().toISOString();
    const correctionId = await ensureSystemAccountTx(tx, ws, 'balance_correction');

    // The same statement checked again, even under corrected dates, is the same check: its links and its payments
    // line carry on, and it takes the dates given now.
    const existing = await checkOfStatement(tx, cardAccountId, period);
    const checkId = existing?.id ?? uuidv7();
    // A re-check without the summary keeps the balances the earlier check read.
    const closingMinor = prepared.closingMinor ?? existing?.closingMinor ?? null;
    const previousMinor = prepared.previousMinor ?? existing?.previousMinor ?? null;
    if (!existing) {
      await tx.insert(statementChecks).values({
        id: checkId,
        workspaceId: ws.workspaceId,
        cardAccountId,
        periodStart: period.start,
        periodEnd: period.end,
        closingMinor,
        previousMinor,
        status: 'open',
        differenceMinor: 0,
        checkedAt: now,
      });
    }
    const priorLinks = await tx.select().from(statementLinks).where(eq(statementLinks.checkId, checkId));
    // A link already made keeps its kind: what a check recorded stays "recorded" when a re-check finds it matched.
    const link = async (transactionId: string, kind: StatementLinkKind) => {
      await tx.insert(statementLinks).values({ checkId, transactionId, kind }).onConflictDoNothing();
    };

    // S10's bridge: what the card owed at its start, held there while the history before it is checked, so nothing
    // is counted twice and today's balance never changes, whether the start moves or not. Read before anything below
    // changes the card.
    const [bridge] = await tx
      .select({ id: transactions.id, occurredOn: transactions.occurredOn })
      .from(transactions)
      .where(and(eq(transactions.workspaceId, ws.workspaceId), eq(transactions.externalRef, bridgeRefOf(cardAccountId)), eq(transactions.status, 'posted')));
    const opening = await openingOfCard(tx, ws, cardAccountId);
    const beforeStart = opening !== null && opening.occurredOn > period.start;
    // Paid off: nothing before the start is owed through this check, so no previous balance is asked and no bridge made.
    const paidOff = beforeStart && decisions.paidOff === true;
    // The card the purchases were made on must be one of this account's: asked before anything is written.
    const chosenCard = decisions.cardId ?? null;
    if (chosenCard) {
      const [own] = await tx
        .select({ id: cards.id })
        .from(cards)
        .where(and(eq(cards.id, chosenCard), eq(cards.accountId, cardAccountId), eq(cards.workspaceId, ws.workspaceId)));
      if (!own) throw new StatementCheckError('NO_SUCH_CARD', 'That card is not on this account');
    }
    if (beforeStart && previousMinor === null && !paidOff) throw new StatementCheckError('NO_PREVIOUS_BALANCE', NO_PREVIOUS_BALANCE_MESSAGE);
    const bridgeOn: string | null = bridge?.occurredOn ?? (beforeStart && !paidOff ? opening.occurredOn : null);
    const owedThen = bridgeOn ? await owedAt(tx, ws, cardAccountId, bridgeOn) : 0;

    // S10: the card starts the day before this statement, owing what the statement says was owed before it.
    if (decisions.moveStart && !paidOff) {
      if (opening && beforeStart) {
        if (previousMinor === 0) {
          await voidTransactionTx(tx, ws, opening.id);
        } else {
          const was = await linesOf(tx, ws, opening.id);
          const equityId = await systemAccountId(tx, ws, 'opening_balance');
          const lines = openingBalanceLines({ accountId: cardAccountId, kind: 'liability', balanceMinor: previousMinor!, currency: card.currency, equityAccountId: equityId });
          // No goal due-month cap (`LedgerDoor.dueCap`) on this file's edits: a statement check rewrites card rows, never a due month's transfer.
          await replaceTransactionTx(tx, ws, opening.id, { occurredOn: addDays(period.start, -1), description: was.description, lines, ratesToBase: was.ratesToBase });
        }
      }
    }

    /** A candidate as a posted transaction: a draft is confirmed, with the row's category when it has none. */
    const resolve = async (candidateId: string, row: CheckDraftRow, amountMinor?: number): Promise<string> => {
      const draftId = draftIdOf(candidateId);
      if (draftId === null) return candidateId;
      const [draft] = await tx.select().from(draftTransactions).where(and(eq(draftTransactions.id, draftId), eq(draftTransactions.workspaceId, ws.workspaceId)));
      if (draft?.status === 'confirmed' && draft.transactionId) return draft.transactionId;
      const patch: Partial<typeof draftTransactions.$inferInsert> = {};
      if (draft && draft.kind !== 'transfer' && !draft.categoryAccountId && row.categoryId) patch.categoryAccountId = row.categoryId;
      if (draft && amountMinor !== undefined) patch.amountMinor = Math.sign(draft.amountMinor || 1) * amountMinor;
      if (Object.keys(patch).length > 0) await tx.update(draftTransactions).set(patch).where(eq(draftTransactions.id, draftId));
      // Paid off, a draft takes the start day mark a purchase typed in would (paid off before the card's start); else
      // the check's own bridge holds what the card owed then, so it posts as it stands.
      return (await confirmDraftTx(tx, ws, draftId, paidOff ? {} : { mark: {} })).transactionId;
    };

    /** The posting a check already recorded for this row under this period, whatever kind it was recorded as. */
    const recordedFor = async (row: CheckDraftRow): Promise<string | null> => {
      const [already] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.workspaceId, ws.workspaceId), eq(transactions.externalRef, refs.get(row.index)!), eq(transactions.status, 'posted')));
      return already?.id ?? null;
    };
    const chosen = new Set<string>();
    const tied = new Set<string>();
    const untracked: CheckDraftRow[] = [];
    for (const row of prepared.rows) {
      const outcome = row.outcome;
      if (outcome.status === 'payment-untracked') {
        // Paid off, the purchases' settlements stand for the statement's payments: none is recorded again.
        if (paidOff) continue;
        // A credit the owner recorded as money back stays that: it is not summed into the payments line again.
        const already = await recordedFor(row);
        if (already) await link(already, 'recorded');
        else untracked.push(row);
      } else if (outcome.status === 'matched') {
        // An instalment row is worked out from its plan: matched, there is nothing to link or record.
        for (const id of outcome.candidateIds) if (!isInstalmentCandidate(id)) await link(await resolve(id, row), 'matched');
      } else if (outcome.status === 'ask') {
        for (const id of outcome.candidateIds) tied.add(id);
        const pick = decisions.ask[row.index]!;
        if (!chosen.has(pick)) {
          chosen.add(pick);
          if (!isInstalmentCandidate(pick)) await link(await resolve(pick, row), 'matched');
        }
      } else if (outcome.status === 'differs') {
        const useStatement = decisions.differs[row.index] === 'statement';
        // An instalment's figure is the plan's: the plan is changed on its own page, never by a check.
        if (isInstalmentCandidate(outcome.candidateId)) continue;
        if (draftIdOf(outcome.candidateId) !== null) {
          const id = await resolve(outcome.candidateId, row, useStatement ? outcome.statementMinor : undefined);
          await link(id, useStatement ? 'differs-updated' : 'differs-kept');
        } else if (useStatement) {
          const was = await linesOf(tx, ws, outcome.candidateId);
          const derived = was.status === 'posted' ? await eventPostingOfTx(tx, outcome.candidateId) : null;
          if (derived) {
            await link(await statementFigureOnEventTx(tx, cardAccountId, derived, outcome.statementMinor, was.description), 'differs-updated');
          } else if (was.status === 'posted') {
            const id = await replaceTransactionTx(tx, ws, outcome.candidateId, {
              occurredOn: was.occurredOn,
              description: was.description,
              lines: rescaled(was.lines, cardAccountId, outcome.statementMinor),
              ratesToBase: was.ratesToBase,
            });
            await link(id, 'differs-updated');
          }
        } else {
          await link(outcome.candidateId, 'differs-kept');
        }
      } else if (outcome.status === 'missing') {
        const externalRef = refs.get(row.index)!;
        const already = await recordedFor(row);
        if (already) {
          await link(already, 'recorded');
          continue;
        }
        const amount = { amountMinor: row.amountMinor, currency: card.currency };
        const isPayment = outcome.as === 'payment';
        if (isPayment && paidOff) continue;
        const topUp = outcome.as === 'purchase' && row.direction === 'out' && row.topUp ? row.topUp : null;
        const lines = topUp
          ? await topUpLinesTx(tx, ws, { row, topUp, cardAccountId, currency: card.currency })
          : isPayment
          ? // The bank account it came from is asked for later; until then it is a correction, as an untracked one is.
            transferLines({ fromAccountId: correctionId, toAccountId: cardAccountId, ...amount })
          : outcome.as === 'refund'
            ? // Money back: the card is owed less, and the category it was spent under takes it back.
              refundLines({ categoryAccountId: row.categoryId!, paymentAccountId: cardAccountId, ...amount })
            : expenseLines({ categoryAccountId: row.categoryId!, paymentAccountId: cardAccountId, ...amount });
        // A foreign purchase or refund keeps its own currency and amount beside the charged lines, as one typed by
        // hand does: points and the tax report read it. A card payment has none.
        const original = !isPayment && !topUp && row.original ? { originalCurrency: row.original.currency, originalAmountMinor: row.original.amountMinor } : {};
        const id = await postTransactionTx(tx, ws, {
          occurredOn: row.on,
          description: isPayment ? 'Card payment' : row.description,
          source: 'screen',
          externalRef,
          lines,
          ...original,
          // A payment is the account's, never one card's.
          ...(chosenCard && !isPayment ? { cardId: chosenCard } : {}),
          // Paid off before the card's start here: spending in its month, the card's balance today left as it is.
          ...(paidOff ? { settledBeforeApp: true } : {}),
        });
        // The bank's posting date decides the statement it is billed on, as it did for this one.
        if (row.postedOn && row.postedOn > row.on) await tx.insert(cardPostings).values({ transactionId: id, workspaceId: ws.workspaceId, postedOn: row.postedOn });
        await link(id, 'recorded');
      }
    }

    // §3.6: the statement's card payments that match nothing recorded, as one quiet balance correction. Counted from
    // the rows, so a credit the owner switched to a card payment is in it.
    const { untrackedPaymentsCount: count, untrackedPaymentsMinor: total } = untrackedOf(untracked);
    const description = `${PAYMENTS_NOT_TRACKED_PREFIX}${count} payment${count === 1 ? '' : 's'})`;
    // The line keeps which rows it sums (their keys, no text), so a re-check keeps a credit the owner put in it there.
    const paymentsRef = `${paymentsRefPrefix(cardAccountId)}${untracked.map((r) => keys.get(r.index)!).join(',')}`;
    const adjustmentLines = transferLines({ fromAccountId: correctionId, toAccountId: cardAccountId, amountMinor: total, currency: card.currency });
    const priorAdjustment = priorLinks.find((l) => l.kind === 'payments-untracked');
    const [standing] = priorAdjustment
      ? await tx
          .select({ status: transactions.status, description: transactions.description, externalRef: transactions.externalRef })
          .from(transactions)
          .where(eq(transactions.id, priorAdjustment.transactionId))
      : [];
    const standingAmount = standing?.status === 'posted'
      ? (await tx.select({ amountMinor: entries.amountMinor }).from(entries).where(and(eq(entries.transactionId, priorAdjustment!.transactionId), eq(entries.accountId, cardAccountId))))[0]?.amountMinor
      : undefined;
    if (standing?.status === 'posted' && count === 0) {
      await voidTransactionTx(tx, ws, priorAdjustment!.transactionId);
    } else if (standing?.status === 'posted' && (standingAmount !== total || standing.description !== description || standing.externalRef !== paymentsRef)) {
      const id = await replaceTransactionTx(tx, ws, priorAdjustment!.transactionId, { occurredOn: period.end, description, lines: adjustmentLines, externalRef: paymentsRef, excludedFromReport: true });
      await link(id, 'payments-untracked');
      await recordStatementAdjustTx(tx, ws, id, cardAccountId);
    } else if (standing?.status !== 'posted' && count > 0) {
      const id = await postTransactionTx(tx, ws, { occurredOn: period.end, description, lines: adjustmentLines, externalRef: paymentsRef, excludedFromReport: true });
      await link(id, 'payments-untracked');
      await recordStatementAdjustTx(tx, ws, id, cardAccountId);
    }

    // What the statement does not show: the owner's answer for each, and nothing for one unanswered. A tied
    // candidate no row took counts as one of these.
    const answerable = new Set([...prepared.flagged.map((f) => f.transactionId), ...[...tied].filter((id) => !chosen.has(id) && !isInstalmentCandidate(id))]);
    for (const [id, answer] of Object.entries(decisions.flagged)) {
      if (!answerable.has(id) || answer === 'keep') continue;
      const draftId = draftIdOf(id);
      if (draftId !== null) {
        const [draft] = await tx.select({ toAccountId: draftTransactions.toAccountId }).from(draftTransactions).where(eq(draftTransactions.id, draftId));
        // A payment draft has the card on its "to" side; anything else pays from it.
        const patch =
          answer === 'delete'
            ? { status: 'dismissed' as const, resolvedAt: now }
            : draft?.toAccountId === cardAccountId
              ? { toAccountId: answer.moveTo }
              : { accountId: answer.moveTo };
        await tx.update(draftTransactions).set(patch).where(and(eq(draftTransactions.id, draftId), eq(draftTransactions.status, 'pending')));
        continue;
      }
      const was = await linesOf(tx, ws, id);
      if (was.status !== 'posted') continue;
      // Deleted or moved here, a shared event's transaction would be posted again on this card the next time its
      // record changes (C1): it goes, or moves, on the event.
      if (await eventPostingOfTx(tx, id)) throw new StatementCheckError('EVENT_POSTING', onTheEvent(was.description));
      if (answer === 'delete') {
        await voidTransactionTx(tx, ws, id);
      } else {
        const lines = was.lines.map((l) => (l.accountId === cardAccountId ? { ...l, accountId: answer.moveTo } : l));
        // The physical card it was made on belongs to this card's account, not the other one.
        await replaceTransactionTx(tx, ws, id, { occurredOn: was.occurredOn, description: was.description, lines, ratesToBase: was.ratesToBase, cardId: null });
      }
    }

    // S10's bridge, made or brought up to date: at the old start the card owes what it owed there before the move,
    // so today's balance never changes; it shrinks as each older statement is checked, and goes at zero.
    if (bridgeOn !== null) {
      const bridgeOwed = bridge
        ? -((await tx.select({ amountMinor: entries.amountMinor }).from(entries).where(and(eq(entries.transactionId, bridge.id), eq(entries.accountId, cardAccountId))))[0]?.amountMinor ?? 0)
        : 0;
      const wanted = owedThen - ((await owedAt(tx, ws, cardAccountId, bridgeOn)) - bridgeOwed);
      const lines = [
        { accountId: cardAccountId, amountMinor: -wanted, currency: card.currency },
        { accountId: correctionId, amountMinor: wanted, currency: card.currency },
      ];
      const [name] = await tx.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, cardAccountId));
      const input = { occurredOn: bridgeOn, description: `Balance before the checked statements: ${name?.name ?? ''}`.trim(), lines, externalRef: bridgeRefOf(cardAccountId) };
      if (bridge && wanted === 0) await voidTransactionTx(tx, ws, bridge.id);
      else if (bridge && wanted !== bridgeOwed) await recordStatementAdjustTx(tx, ws, await replaceTransactionTx(tx, ws, bridge.id, input), cardAccountId);
      else if (!bridge && wanted !== 0) await recordStatementAdjustTx(tx, ws, await postTransactionTx(tx, ws, input), cardAccountId);
    }

    // Links to what a correction or a deletion replaced go: the check names what stands.
    await tx.run(sql`DELETE FROM statement_links WHERE check_id = ${checkId} AND transaction_id IN (SELECT id FROM transactions WHERE status = 'void')`);

    const closing = (await cardStatement(within(database, tx), ws, cardAccountId, period, today)).closingMinor;
    const differenceMinor = closingMinor === null ? 0 : closingMinor - closing;
    const status = closingMinor === null ? 'open' : differenceMinor === 0 ? 'reconciled' : 'differs';
    await tx
      .update(statementChecks)
      .set({ periodStart: period.start, periodEnd: period.end, closingMinor, previousMinor, status, differenceMinor, checkedAt: now })
      .where(eq(statementChecks.id, checkId));
    return { checkId, status, differenceMinor };
  });
}

/** The Activity page's line for a balancing row a statement check posted: read-only, as the check stands on it. */
async function recordStatementAdjustTx(tx: Tx, ws: WorkspaceContext, transactionId: string, cardAccountId: string): Promise<void> {
  const [card] = await tx.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, cardAccountId));
  await recordActivityTx(tx, ws, 'adjust', transactionId, { accountId: cardAccountId, accountName: card?.name ?? '', statement: true });
}

/**
 * A missing row recorded as a card's top-up of a wallet: the wallet checked — one of this workspace's digital wallets,
 * in the card's currency — and the fee less than the row, then the same lines the Top up door posts, the card owing
 * the statement's whole figure so the row still matches it.
 */
async function topUpLinesTx(
  tx: Db,
  ws: WorkspaceContext,
  p: { row: CheckDraftRow; topUp: { walletAccountId: string; feeMinor: number }; cardAccountId: string; currency: string },
): Promise<PostingLine[]> {
  const { row, topUp } = p;
  const [wallet] = await tx
    .select({ id: accounts.id, kind: accounts.kind, subtype: accounts.subtype, currency: accounts.currency })
    .from(accounts)
    .where(and(eq(accounts.id, topUp.walletAccountId), eq(accounts.workspaceId, ws.workspaceId)));
  if (!wallet || !cardTopsUpWallet({ kind: 'liability', subtype: 'credit_card' }, wallet)) {
    throw new StatementCheckError('TOP_UP', `Choose the wallet “${row.description}” went into`);
  }
  if (wallet.currency !== p.currency) throw new StatementCheckError('CURRENCY', `Choose a wallet that holds ${p.currency} for “${row.description}”`);
  if (!Number.isSafeInteger(topUp.feeMinor) || topUp.feeMinor < 0 || topUp.feeMinor >= row.amountMinor) {
    throw new StatementCheckError('TOP_UP', `The fee on “${row.description}” must be less than the amount charged`);
  }
  const [category] = row.categoryId ? await tx.select({ key: accounts.systemKey }).from(accounts).where(eq(accounts.id, row.categoryId)) : [];
  if (category?.key !== TOP_UP_KEY.key) throw new StatementCheckError('TOP_UP', `“${row.description}” is a top-up only under Top-ups`);
  return cardTopUpLines({
    cardAccountId: p.cardAccountId,
    walletAccountId: wallet.id,
    chargedMinor: row.amountMinor,
    feeMinor: topUp.feeMinor,
    currency: p.currency,
    topUpsCategoryId: row.categoryId!,
    feeCategoryId: topUp.feeMinor > 0 ? await categoryByKeyTx(tx, ws, FEES) : null,
  });
}

/** Whether the card's payments are matched with transfers (S7). Off unless the owner turned it on. */
export async function getTrackPayments(database: Database, cardAccountId: string): Promise<boolean> {
  const [row] = await database.db
    .select({ trackPayments: cardStatementSettings.trackPayments })
    .from(cardStatementSettings)
    .where(eq(cardStatementSettings.cardAccountId, cardAccountId));
  return row?.trackPayments === 1;
}

export async function setTrackPayments(database: Database, cardAccountId: string, on: boolean): Promise<void> {
  const trackPayments = on ? 1 : 0;
  await database.db
    .insert(cardStatementSettings)
    .values({ cardAccountId, trackPayments })
    .onConflictDoUpdate({ target: cardStatementSettings.cardAccountId, set: { trackPayments } });
}

/** The card's checked statements, newest period first. */
export async function listStatementChecks(database: Database, ws: WorkspaceContext, cardAccountId: string): Promise<StatementCheckRow[]> {
  const rows = await database.db
    .select()
    .from(statementChecks)
    .where(and(eq(statementChecks.workspaceId, ws.workspaceId), eq(statementChecks.cardAccountId, cardAccountId)));
  return rows
    .map(({ workspaceId: _ws, ...row }) => row)
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
}

/** Which transactions a check matched, recorded or adjusted. */
export async function listStatementLinks(database: Database, checkId: string): Promise<StatementLinkRow[]> {
  return database.db.select().from(statementLinks).where(eq(statementLinks.checkId, checkId)).orderBy(asc(statementLinks.transactionId));
}

