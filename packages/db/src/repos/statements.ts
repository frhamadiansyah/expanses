import { coverStatement, type Cycle, installmentSchedule, nextStatementStart, payTopDown, type PoolLine, statementCycleFor, transferLines, uuidv7Ms } from '@expanses/core';
import { cardOpeningOfTx, PLAN_OWED_REF } from './plan-owed';
import { cardInstallments } from '../schema-loans';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { inBook, type WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts, transactions } from '../schema';
import { cardPartPayments, cardPaymentParts, cardPostings, cardSettlements } from '../schema-cards';
import { cardTerms } from '../schema-points';
import { splitBooksOfMany } from './book-splits';
import { listInstallmentsTx } from './installments';
import { FEE_BEFORE_APP_REF, postTransactionTx } from './ledger';
import { feeReversalIds } from './fee-left-out';
import { recordActivityTx } from './activity-log';
import { fileTransferTx } from './move-group';
import { ReimbursementError, reimbursementSourceTx } from './reimbursement';
import type { SetAsideChoice } from './set-aside-tx';

export class StatementError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'POSTED_BEFORE_PURCHASE' | 'INVALID_DATE' | 'NO_STATEMENT_DAY' | 'NOTHING_TO_PAY' | 'NOT_A_CHARGE' | 'ALREADY_PAID' | 'CURRENCY' | 'INVALID_AMOUNT' | 'STALE_AMOUNT',
    message: string,
  ) {
    super(message);
    this.name = 'StatementError';
  }
}

/** One row of a card statement: a transaction, or one month of an instalment plan. */
export interface StatementLine {
  /** Unique within the statement: the transaction's id, or the plan's id and instalment number. */
  key: string;
  /** The transaction, or for an instalment the purchase it was converted from. */
  transactionId: string;
  occurredOn: string;
  /** The bank's posting date, when the owner gave one. */
  postedOn: string | null;
  /** The date that decides the statement: the posting date when there is one, otherwise the purchase date. */
  statementOn: string;
  description: string;
  cardId: string | null;
  /**
   * The category the row is drawn by: its largest category line (a purchase's, a refund's, cashback's), else the
   * category a purchase of something not spending carries for the points engine (0009). Null for money moved onto the
   * card, an opening balance, a correction. An instalment row's is its plan's (`instalment.categoryId`).
   */
  categoryId?: string | null;
  /** What it added to the card's ledger balance: positive for a charge, negative for a payment or refund. */
  owedMinor: number;
  /**
   * What it adds to the statement. A purchase converted to instalments counts nothing here; its instalments
   * count instead, one a month, the way the bank bills it. Everything else counts what it added to the balance.
   */
  countedMinor: number;
  /**
   * For an instalment row: which plan, which of its months, how the plan counts its spending (0120) and the category of
   * the purchase it came from (its largest category line), for the row's icon and name.
   */
  instalment: {
    planId: string;
    number: number;
    of: number;
    countMode?: 'at_purchase' | 'each_month';
    categoryId?: string | null;
    /**
     * A plan with no purchase (its purchase is not in the app): its row's `transactionId` is the line it is billed out
     * of — the plan's owed line, or the card's opening balance — not a purchase: nothing to open or assign. Its ✓ is the
     * plan's list's: ticked, it and every one before it are paid (`setPlanPaidSoFar`).
     */
    noPurchase?: true;
    /** For such a row: how many of the plan's instalments are paid, so the latest ticked one can be unticked. */
    paidSoFar?: number;
  } | null;
  /** For a purchase converted to instalments: the plan it became. */
  convertedTo: { planId: string; months: number } | null;
  /** A purchase or refund, as opposed to money moved onto the card. */
  spending: boolean;
  /** An investment bought with the card (a bond, a stock, a fund): a charge on the card, never spending. */
  trade?: true;
  /** For such a line: the holding it bought and its catalogue code, for the row's icon and kind. */
  holding?: { accountId: string; name: string; code: string | null };
  /** The currency and amount the merchant charged, when the card converted it. */
  originalCurrency: string | null;
  originalAmountMinor: number | null;
  /** The payment that was made for this purchase, while that payment stands. */
  paidBy: { transactionId: string; paidOn: string } | null;
  /** For a payment: how many purchases were ticked off when it was made. Zero for everything else. */
  settles: number;
  /**
   * For a payment that paid part of one purchase (0130): that purchase's transaction id. Of the payment, as much as the
   * purchase still charged went to it; anything over is an ordinary card payment (`poolLinesOf`).
   */
  paysPartOf?: string;
  /**
   * For a payment that paid part of one purchase or more: each, with what it paid of it (several ticked, 0152), or null
   * for as much as the purchase still charged, up to all of the payment (0130). `paysPartOf` names the first.
   */
  paysParts?: { purchase: string; amountMinor: number | null }[];
  /** A purchase recorded as already paid off before the app: its balancing settlement stands beside it. */
  paidOff: boolean;
  /**
   * The balancing settlement of such a purchase. It counts in the totals, so the card stays even, but a statement
   * does not draw it: the purchase carries the mark instead.
   */
  balancing: boolean;
  /**
   * A plan's owed line (0124): the plan it holds the owed rest of. Not drawn, like a balancing settlement: the plan's
   * instalment rows bill it a month at a time.
   */
  owedOf?: string;
  /**
   * A purchase split across workspaces (0084) is one line, the whole charge as the bank prints it; these are its parts'
   * categories, largest first, for the line to name ("Groceries · Office supplies"). Absent on any other line.
   */
  splitCategories?: string[];
  /**
   * An annual fee's money back, or the fee row the app added beside a fee reversed before the app (owner, 22 Nov 2026):
   * shown settled (the paid ✓, "Settled") on its own, with no mark to give or take back. The money back still counts
   * and is used as credit like any refund; the added fee row and its settlement count nothing (they net to nothing),
   * so no total, cover or "N of M paid" changes for them.
   */
  feeSettled?: true;
}

export interface CardStatement {
  cycle: Cycle;
  currency: string;
  openingMinor: number;
  chargesMinor: number;
  /** Payments and refunds in the cycle, as a positive amount. */
  creditsMinor: number;
  closingMinor: number;
  /** Charges and credits whose statement date falls in the cycle, oldest first. */
  lines: StatementLine[];
  /** The statement date has passed. */
  closed: boolean;
  /** Payments and refunds after the statement date, up to today. Only for a closed statement. */
  paidSinceMinor: number;
  /** What is still owed from this statement, once it is closed. */
  leftToPayMinor: number | null;
  /**
   * The credits `paidSinceMinor` adds up (payments and money back after the statement date, up to today), oldest
   * first, without the balancing settlements no statement draws. Empty for an open statement.
   */
  laterCredits: StatementLine[];
  /**
   * What the card's payments cover of each charge on the statement that is not settled on its own, by line key, oldest
   * first (`statementCoverOf`). Worked out, never stored: deleting a payment makes its purchases owed again.
   */
  cover: Record<string, StatementCover>;
}

/** How much of one charge the card's payments cover, and which credit (a line key, in `lines` or `laterCredits`) completed it. */
export interface StatementCover {
  coveredMinor: number;
  leftMinor: number;
  whole: boolean;
  /** Null when nothing covers it yet, or the cover came from credit left on the card from before. */
  creditKey: string | null;
  /** How many credits went into its cover (credit carried from before counts none). */
  credits: number;
  /**
   * Those credits' line keys: a credit named by any charge here is spent on this statement, so money back named here
   * is used and cannot be ticked to pay with (`tickableMoneyBack`).
   */
  creditKeys: string[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The ref a purchase's paid-off-before-the-app settlement carries (ledger's `beforeAppRef`). */
const BEFORE_APP = 'before-app:';

async function cardLines(db: Db, ws: WorkspaceContext, cardAccountId: string): Promise<StatementLine[]> {
  const rows = await db.values<[string, string, string | null, string, string | null, number, number, string | null, string | null, string | null, number | null, number, string | null, number, string | null, string | null, string | null, string | null]>(sql`
    SELECT t.id, t.occurred_on, p.posted_on, t.description, t.card_id,
      -SUM(e.amount_minor),
      EXISTS (SELECT 1 FROM entries x JOIN accounts xa ON xa.id = x.account_id WHERE x.transaction_id = t.id AND xa.kind IN ('expense', 'income'))
        OR EXISTS (SELECT 1 FROM entries y WHERE y.transaction_id = t.id AND y.spend_category_id IS NOT NULL),
      pay.id, pay.occurred_on, t.original_currency, t.original_amount_minor,
      (SELECT COUNT(*) FROM card_settlements cs WHERE cs.payment_transaction_id = t.id
        AND (SELECT SUM(x.amount_minor) FROM entries x WHERE x.transaction_id = cs.purchase_transaction_id AND x.account_id = ${cardAccountId}) < 0),
      t.external_ref,
      EXISTS (SELECT 1 FROM investment_trades it WHERE it.transaction_id = t.id),
      COALESCE(
        (SELECT c.account_id FROM entries c JOIN accounts ca ON ca.id = c.account_id
          WHERE c.transaction_id = t.id AND ca.kind IN ('expense', 'income') ORDER BY ABS(c.amount_minor) DESC, c.rowid LIMIT 1),
        (SELECT c.spend_category_id FROM entries c WHERE c.transaction_id = t.id AND c.spend_category_id IS NOT NULL ORDER BY ABS(c.amount_minor) DESC, c.rowid LIMIT 1)),
      (SELECT it.account_id FROM investment_trades it WHERE it.transaction_id = t.id LIMIT 1),
      (SELECT ha.name FROM investment_trades it JOIN accounts ha ON ha.id = it.account_id WHERE it.transaction_id = t.id LIMIT 1),
      (SELECT ap.coretax_code FROM investment_trades it JOIN asset_profiles ap ON ap.account_id = it.account_id WHERE it.transaction_id = t.id LIMIT 1)
    FROM transactions t
    JOIN entries e ON e.transaction_id = t.id AND e.account_id = ${cardAccountId}
    LEFT JOIN card_postings p ON p.transaction_id = t.id
    LEFT JOIN card_settlements s ON s.purchase_transaction_id = t.id
    LEFT JOIN transactions pay ON pay.id = s.payment_transaction_id AND pay.status = 'posted'
    WHERE t.workspace_id = ${ws.workspaceId} AND t.status = 'posted'
    GROUP BY t.id
  `);
  // A purchase split across workspaces names its parts' categories (0084): one query for every split on the card. So
  // does one with a part counted in no workspace, which names that part "Not counted".
  const splits = await splitBooksOfMany(db, rows.map((row) => row[0]));
  const notCounted = rows.length
    ? await db.values<[string]>(sql`
        SELECT DISTINCT e.transaction_id FROM entries e JOIN accounts a ON a.id = e.account_id
        WHERE e.account_id IN (SELECT id FROM accounts WHERE kind = 'equity' AND system_key = 'not_counted') AND e.transaction_id IN ${rows.map((row) => row[0])}`)
    : [];
  const parted = new Set([...splits.keys(), ...notCounted.map(([id]) => id)]);
  const partNames = new Map<string, string[]>();
  if (parted.size > 0) {
    const parts = await db.values<[string, string]>(sql`
      SELECT e.transaction_id, a.name FROM entries e JOIN accounts a ON a.id = e.account_id
      WHERE e.transaction_id IN ${[...parted]} AND (a.kind IN ('expense', 'income') OR (a.kind = 'equity' AND a.system_key = 'not_counted'))
      ORDER BY ABS(e.amount_minor) DESC, e.rowid`);
    for (const [transactionId, name] of parts) partNames.set(transactionId, [...(partNames.get(transactionId) ?? []), name]);
  }
  const settled = new Set(rows.flatMap((row) => (row[12]?.startsWith(BEFORE_APP) ? [row[12].slice(BEFORE_APP.length)] : [])));
  const partOf = await partPaymentsOf(db, ws, cardAccountId);
  // The fee rows the app added for fees reversed before the app, and their settlements: they net to nothing on the card.
  const feePairs = new Set(rows.flatMap((row) => (row[12]?.startsWith(FEE_BEFORE_APP_REF) ? [row[0]] : [])));
  const netsNothing = (id: string, ref: string | null) => feePairs.has(id) || (ref?.startsWith(BEFORE_APP) === true && feePairs.has(ref.slice(BEFORE_APP.length)));
  return rows
    .map(([transactionId, occurredOn, postedOn, description, cardId, owed, spending, paymentId, paidOn, originalCurrency, originalAmount, settles, ref, trade, categoryId, holdingId, holdingName, holdingCode]) => ({
      transactionId,
      occurredOn,
      postedOn,
      statementOn: postedOn ?? occurredOn,
      description,
      cardId,
      categoryId,
      key: transactionId,
      owedMinor: Number(owed),
      countedMinor: netsNothing(transactionId, ref) ? 0 : Number(owed),
      instalment: null,
      convertedTo: null,
      spending: Boolean(spending),
      originalCurrency,
      originalAmountMinor: originalAmount === null ? null : Number(originalAmount),
      paidBy: paymentId && paidOn ? { transactionId: paymentId, paidOn } : null,
      settles: Number(settles),
      ...(partOf.has(transactionId) ? { paysPartOf: partOf.get(transactionId)![0]!.purchase, paysParts: partOf.get(transactionId)! } : {}),
      paidOff: settled.has(transactionId),
      balancing: (ref?.startsWith(BEFORE_APP) || ref?.startsWith(PLAN_OWED_REF)) ?? false,
      ...(ref?.startsWith(PLAN_OWED_REF) ? { owedOf: ref.slice(PLAN_OWED_REF.length) } : {}),
      ...(partNames.has(transactionId) ? { splitCategories: partNames.get(transactionId)! } : {}),
      ...(Number(trade) === 1 ? { trade: true as const } : {}),
      ...(Number(trade) === 1 && holdingId ? { holding: { accountId: holdingId, name: holdingName ?? description, code: holdingCode } } : {}),
      ...(feePairs.has(transactionId) ? { feeSettled: true as const } : {}),
    }))
    .sort((a, b) => a.statementOn.localeCompare(b.statementOn) || a.occurredOn.localeCompare(b.occurredOn) || a.transactionId.localeCompare(b.transactionId));
}

/**
 * Which purchases each of the card's payments paid part of, by payment id: the one of a 0130 row (how much: the payment's
 * own amount), or each of its 0152 rows with what it paid of it. None before 0130 ran.
 */
async function partPaymentsOf(db: Db, ws: WorkspaceContext, cardAccountId: string): Promise<Map<string, { purchase: string; amountMinor: number | null }[]>> {
  const has = async (table: string) => (await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${table}`)).length > 0;
  const onCard = sql`SELECT e.transaction_id FROM entries e WHERE e.account_id = ${cardAccountId}`;
  const out = new Map<string, { purchase: string; amountMinor: number | null }[]>();
  const add = (payment: string, purchase: string, amountMinor: number | null) => out.set(payment, [...(out.get(payment) ?? []), { purchase, amountMinor }]);
  if (await has('card_part_payments')) {
    for (const [payment, purchase] of await db.values<[string, string]>(sql`
      SELECT payment_transaction_id, purchase_transaction_id FROM card_part_payments
      WHERE workspace_id = ${ws.workspaceId} AND payment_transaction_id IN (${onCard})`)) {
      add(payment, purchase, null);
    }
  }
  if (await has('card_payment_parts')) {
    for (const [payment, purchase, amountMinor] of await db.values<[string, string, number]>(sql`
      SELECT payment_transaction_id, purchase_transaction_id, amount_minor FROM card_payment_parts
      WHERE workspace_id = ${ws.workspaceId} AND payment_transaction_id IN (${onCard}) ORDER BY purchase_transaction_id`)) {
      add(payment, purchase, Number(amountMinor));
    }
  }
  return out;
}

/**
 * The card's lines as the bank bills them: a purchase converted to a plan stays in its place but counts nothing,
 * and each instalment is a row on the statement it is billed on. A plan tied to a purchase no longer on the card has
 * no rows; one with no purchase bills its months out of its owed line (`noPurchaseLinesTx`).
 */
async function billedLines(db: Db, ws: WorkspaceContext, cardAccountId: string): Promise<StatementLine[]> {
  const lines = await cardLines(db, ws, cardAccountId);
  const [terms] = await db
    .select({ statementDay: cardTerms.statementDay })
    .from(cardTerms)
    .where(and(eq(cardTerms.accountId, cardAccountId), eq(cardTerms.workspaceId, ws.workspaceId)));
  const byTransaction = new Map(lines.map((line) => [line.transactionId, line]));
  const instalments: StatementLine[] = [];
  const plans = await listInstallmentsTx(db, ws, cardAccountId);
  const categoryOf = await largestCategoryOf(db, plans.flatMap((plan) => (plan.transactionId && byTransaction.has(plan.transactionId) ? [plan.transactionId] : [])));
  for (const plan of plans) {
    const purchase = plan.transactionId ? byTransaction.get(plan.transactionId) : undefined;
    if (!purchase) continue;
    purchase.convertedTo = { planId: plan.id, months: plan.months };
    purchase.countedMinor = 0;
    for (const bill of installmentSchedule(plan, terms?.statementDay ?? 1)) {
      instalments.push({
        key: `${plan.id}#${bill.number}`,
        transactionId: purchase.transactionId,
        occurredOn: bill.statementOn,
        postedOn: null,
        statementOn: bill.statementOn,
        description: plan.description,
        cardId: purchase.cardId,
        owedMinor: bill.amountMinor,
        countedMinor: bill.amountMinor,
        instalment: { planId: plan.id, number: bill.number, of: plan.months, countMode: plan.countMode, categoryId: categoryOf.get(purchase.transactionId) ?? null },
        convertedTo: null,
        spending: true,
        originalCurrency: null,
        originalAmountMinor: null,
        paidBy: null,
        settles: 0,
        paidOff: false,
        balancing: false,
      });
    }
  }
  await noPurchaseLinesTx(db, ws, cardAccountId, plans, lines, instalments, terms?.statementDay ?? 1);
  return [...lines, ...instalments].sort(
    (a, b) => a.statementOn.localeCompare(b.statementOn) || a.occurredOn.localeCompare(b.occurredOn) || a.key.localeCompare(b.key),
  );
}

/**
 * The statement rows of plans with no purchase (owner, 17 Nov 2026: one plain rule): such a plan's purchase is not in the
 * app, but the bank bills each of its months, so every instalment is a row on its own statement. Those paid
 * (`paidSoFar`) say so and add nothing to what is due; the rest are billed and due like any line, and paid as the card's
 * payments cover them. In either Count spending mode: what the bank bills does not change with how it counts.
 *
 * What keeps nothing counted twice: the owed rest is already on the card's balance, in the plan's owed line — or, on a
 * card with an opening balance of its own, inside that opening (what the bank said was owed, the plan's unbilled months
 * included). That line counts less on the statements by the instalments still owed (never more than it holds), and each
 * counts on its own statement instead. Over the plan's months they add back to it, so the statements end where the
 * card's balance is, and what a statement asks (closing, due, cover) is what the bank bills. The balance, net worth and
 * the ledger are never touched by this.
 */
async function noPurchaseLinesTx(
  db: Db,
  ws: WorkspaceContext,
  cardAccountId: string,
  plans: Awaited<ReturnType<typeof listInstallmentsTx>>,
  lines: StatementLine[],
  instalments: StatementLine[],
  statementDay: number,
): Promise<void> {
  const unlinked = plans.filter((plan) => !plan.transactionId);
  if (unlinked.length === 0) return;
  const openingRow = await cardOpeningOfTx(db, ws, cardAccountId);
  const opening = openingRow ? lines.find((line) => line.transactionId === openingRow.id) : undefined;
  for (const plan of unlinked) {
    // What the owed instalments are billed out of: the plan's owed line, else the card's own opening balance.
    const holder = lines.find((line) => line.owedOf === plan.id) ?? opening;
    let owed = 0;
    for (const bill of installmentSchedule(plan, statementDay)) {
      const paid = bill.number <= plan.paidSoFar;
      if (!paid) owed += bill.amountMinor;
      instalments.push({
        key: `${plan.id}#${bill.number}`,
        transactionId: holder?.transactionId ?? '',
        occurredOn: bill.statementOn,
        postedOn: null,
        statementOn: bill.statementOn,
        description: plan.description,
        cardId: null,
        owedMinor: bill.amountMinor,
        countedMinor: paid ? 0 : bill.amountMinor,
        instalment: { planId: plan.id, number: bill.number, of: plan.months, countMode: plan.countMode, categoryId: plan.categoryAccountId, noPurchase: true, paidSoFar: plan.paidSoFar },
        convertedTo: null,
        spending: true,
        originalCurrency: null,
        originalAmountMinor: null,
        paidBy: null,
        settles: 0,
        paidOff: paid,
        balancing: false,
      });
    }
    if (holder && holder.countedMinor > 0) holder.countedMinor -= Math.min(holder.countedMinor, owed);
  }
}

/** Each purchase's largest category line, by transaction: what an instalment row is named and drawn by. */
async function largestCategoryOf(db: Db, transactionIds: readonly string[]): Promise<Map<string, string>> {
  if (transactionIds.length === 0) return new Map();
  const rows = await db.values<[string, string]>(sql`
    SELECT e.transaction_id, e.account_id FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE a.kind = 'expense' AND e.transaction_id IN ${[...transactionIds]}
    ORDER BY ABS(e.amount_minor) DESC, e.rowid`);
  const out = new Map<string, string>();
  for (const [transactionId, accountId] of rows) if (!out.has(transactionId)) out.set(transactionId, accountId);
  return out;
}

/** Every line the card has ever had, as statements bill them, for searching across statements. */
export async function cardStatementLines(database: Database, ws: WorkspaceContext, cardAccountId: string): Promise<StatementLine[]> {
  return withFeeReversals(database, ws, (await billedLines(database.db, ws, cardAccountId)).filter((line) => !line.balancing));
}

/** Marks each annual fee reversal settled on its own (`feeSettled`), as the Fee waiver page reads them. Only how it shows. */
async function withFeeReversals(database: Database, ws: WorkspaceContext, lines: StatementLine[]): Promise<StatementLine[]> {
  const reversals = await feeReversalIds(database, ws);
  if (reversals.size === 0) return lines;
  return lines.map((line) => (reversals.has(line.transactionId) && !line.instalment && line.owedMinor < 0 ? { ...line, feeSettled: true as const } : line));
}

/** A payment onto a card, as the statement's paid ✓ names it: how much went onto the card, and where it came from. */
export interface CardPaymentSource {
  amountMinor: number;
  /** The account the money left, the largest when there were several; null for none (money back, an adjustment). */
  fromName: string | null;
}

/**
 * How much a payment put onto the card, and from which account, for the bubble a paid ✓ opens ("Rp 9.498.000 from BCA
 * Tahapan"). Null when the transaction put nothing onto this card, or is not posted.
 */
export async function cardPaymentSource(database: Database, ws: WorkspaceContext, cardAccountId: string, paymentTransactionId: string): Promise<CardPaymentSource | null> {
  const onCard = await database.db.values<[number | null]>(sql`
    SELECT SUM(e.amount_minor) FROM entries e JOIN transactions t ON t.id = e.transaction_id
    WHERE t.id = ${paymentTransactionId} AND t.workspace_id = ${ws.workspaceId} AND t.status = 'posted' AND e.account_id = ${cardAccountId}`);
  const amountMinor = Number(onCard[0]?.[0] ?? 0);
  if (amountMinor <= 0) return null;
  const from = await database.db.values<[string]>(sql`
    SELECT a.name FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE e.transaction_id = ${paymentTransactionId} AND e.account_id <> ${cardAccountId} AND e.amount_minor < 0 AND a.kind IN ('asset', 'liability')
    ORDER BY e.amount_minor, e.rowid LIMIT 1`);
  return { amountMinor, fromName: from[0]?.[0] ?? null };
}

/**
 * Whether a line is something charged to the card (owner, 1 Dec 2026, S1): a purchase or a refund, and a holding bought
 * on the card (a bond, gold, a fund). Such a buy is never spending — Cashflow, Budget and the split leave it out — but on
 * the statement it is a purchase like any other: under its card, ticked to pay, paid off. The one rule every statement
 * question reads (its sections, Assign card, Pay, Paid off, Bill next statement); `spending` itself stays as it is.
 */
export function isCardCharge(line: Pick<StatementLine, 'spending' | 'trade' | 'owedMinor'>): boolean {
  return line.spending || (line.trade === true && line.owedMinor > 0);
}

/**
 * Whether a line is money back that can be ticked beside purchases to pay them with (owner, 5 Dec 2026): cashback or a
 * refund on the card, not yet used by a payment, not marked settled, and not an annual fee's settled money back. Whether
 * its statement's cover has already spent it is the cover's question (`StatementCover.creditKeys`), asked beside this.
 */
export function tickableMoneyBack(line: StatementLine): boolean {
  return (
    line.owedMinor < 0 && line.countedMinor < 0 && isCardCharge(line) && !line.paidBy && !line.paidOff && !line.feeSettled && !line.balancing && !line.instalment && !line.convertedTo && !line.paysPartOf
  );
}

/**
 * Whether a line can carry the paid-off mark (`setSettledBeforeApp`), or already does: a purchase there is still
 * something to pay for, or money back (a refund) whose credit was used up — left standing, it would sit on the card as
 * a credit for ever. Never a payment, a purchase a recorded payment settled, an instalment row or a purchase converted
 * to a plan. One answer for the statement's swipe, its ⋯ and the receipt's switch.
 */
export function carriesPaidOffMark(line: StatementLine): boolean {
  // An annual fee's money back, and the fee row added beside one before the app, are settled on their own: a mark there
  // would post a settlement and change what the card owes.
  return isCardCharge(line) && line.owedMinor !== 0 && !line.paidBy && !line.instalment && !line.convertedTo && !line.feeSettled;
}

/** The receipt's question about one transaction: a refund rather than a purchase, and whether the mark stands. */
export interface PaidOffMark {
  refund: boolean;
  settled: boolean;
}

/**
 * What the receipt of one transaction can say about the paid-off mark: null unless it is a posted credit card purchase
 * or refund in this workspace that can carry the mark (`carriesPaidOffMark`), otherwise which word fits and whether
 * the mark stands.
 */
export async function paidOffMarkOf(database: Database, ws: WorkspaceContext, transactionId: string): Promise<PaidOffMark | null> {
  // The card the transaction touched: the one account its statement is read from.
  const [row] = await database.db.values<[string]>(sql`
    SELECT e.account_id FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE e.transaction_id = ${transactionId} AND e.workspace_id = ${ws.workspaceId}
      AND a.kind = 'liability' AND a.subtype = 'credit_card' AND e.amount_minor != 0
    LIMIT 1`);
  if (!row) return null;
  const line = (await cardStatementLines(database, ws, row[0])).find((candidate) => candidate.transactionId === transactionId && !candidate.instalment);
  if (!line || !carriesPaidOffMark(line)) return null;
  return { refund: line.owedMinor < 0, settled: line.paidOff };
}

/**
 * One statement of a card: what was owed before it, what it charged and credited, what it closed at,
 * and — once the statement date has passed — what has been paid since and what is left.
 */
export async function cardStatement(database: Database, ws: WorkspaceContext, cardAccountId: string, cycle: Cycle, today: string): Promise<CardStatement> {
  return (await cardStatements(database, ws, cardAccountId, [cycle], today))[0]!;
}

/**
 * Several statements of one card, its lines read once: what `cardStatement` gives each cycle, without reading the
 * card's whole history again per cycle (the Debt-free plan's months ask for a statement a month).
 */
export async function cardStatements(database: Database, ws: WorkspaceContext, cardAccountId: string, cycles: readonly Cycle[], today: string): Promise<CardStatement[]> {
  const [card] = await database.db
    .select({ currency: accounts.currency })
    .from(accounts)
    .where(and(eq(accounts.id, cardAccountId), eq(accounts.workspaceId, ws.workspaceId)));
  if (!card) throw new StatementError('NOT_FOUND', 'That card is not in this workspace');
  if (cycles.length === 0) return [];
  const all = await withFeeReversals(database, ws, await billedLines(database.db, ws, cardAccountId));
  const pool = poolLinesOf(all, await recordedTimesOf(database.db, ws, cardAccountId));
  return cycles.map((cycle) => statementOf(all, pool, cycle, today, card.currency ?? ws.baseCurrency));
}

function statementOf(all: StatementLine[], pool: CardPool, cycle: Cycle, today: string, currency: string): CardStatement {
  // Everything here is in billed terms: an instalment plan counts a month at a time, not its whole price at once.
  const sum = (lines: StatementLine[]) => lines.reduce((total, line) => total + line.countedMinor, 0);

  const openingMinor = sum(all.filter((line) => line.statementOn < cycle.start));
  const lines = all.filter((line) => line.statementOn >= cycle.start && line.statementOn <= cycle.end);
  const chargesMinor = sum(lines.filter((line) => line.countedMinor > 0));
  const creditsMinor = -sum(lines.filter((line) => line.countedMinor < 0));
  const closingMinor = openingMinor + chargesMinor - creditsMinor;
  const closed = cycle.end < today;
  const since = closed ? all.filter((line) => line.countedMinor < 0 && line.statementOn > cycle.end && line.statementOn <= today) : [];
  const paidSinceMinor = -sum(since);
  return {
    cycle,
    currency,
    openingMinor,
    chargesMinor,
    creditsMinor,
    closingMinor,
    // The balancing settlements stay in the totals above, so the card stays even, but are not drawn.
    lines: lines.filter((line) => !line.balancing),
    closed,
    paidSinceMinor,
    leftToPayMinor: closed ? Math.max(0, closingMinor - paidSinceMinor) : null,
    laterCredits: since.filter((line) => !line.balancing),
    cover: statementCoverOf(pool, cycle, today),
  };
}

/** What the payments that paid part of one purchase (0130) paid of it. */
interface PartsPaid {
  /** The purchase's line key and statement date. */
  key: string;
  statementOn: string;
  paidMinor: number;
  /** Those payments' line keys, in the order they paid. */
  payments: string[];
}

/** The card's lines as the cover pool counts them (`poolLinesOf`), and what payments for part of a purchase paid of each. */
interface CardPool {
  lines: PoolLine[];
  /** By the purchase's transaction id; only purchases not settled since. */
  parts: ReadonlyMap<string, PartsPaid>;
}

/**
 * The card's lines as the cover pool counts them. Whatever is settled on its own gives and takes nothing: a purchase
 * paid one by one, and of its payment as much as paid for the purchases it settled (a payment that settled purchases
 * only ever pays for those); a purchase or refund marked paid off before the app, and its balancing settlement, which
 * offsets only its own purchase whichever statement it falls on. What a payment paid beyond the purchases it settled is
 * an ordinary credit, as is any payment that settled none.
 *
 * A payment for part of one purchase (`paysPartOf`, 0130) pays that purchase first: as much of it as the purchase still
 * charges, after any such payments recorded before it, comes off both, and only the rest of the purchase is left to the
 * card's other payments. What it paid beyond that is an ordinary credit. One that also settled purchases (several
 * ticked, an amount typed, 7 Dec 2026) paid those first: of each purchase it paid part of, only the amount stored
 * (`paysParts`, 0152), and never more than it brings beside what it settled. A purchase paid off before the app, or turned
 * into a plan (it counts nothing), takes nothing from it. A purchase such payments paid part of and a payment then
 * settled is settled for what they had left of it.
 *
 * Each line carries when it was first recorded (`recordedTimesOf`), which decides what a payment pays first; an
 * instalment row, when its plan was recorded.
 */
function poolLinesOf(all: readonly StatementLine[], recorded: ReadonlyMap<string, number | null>): CardPool {
  const purchases = new Map(all.filter((line) => !line.instalment).map((line) => [line.transactionId, line]));
  const recordedOf = (line: StatementLine) => (line.instalment ? uuidv7Ms(line.instalment.planId) : (recorded.get(line.transactionId) ?? null));
  // Payments for part of a purchase, in the order they were recorded (unknown first), then by date.
  const partPayments = all
    .filter((line) => line.paysPartOf && !line.instalment && line.countedMinor < 0)
    .sort((a, b) => (recordedOf(a) ?? -1) - (recordedOf(b) ?? -1) || a.statementOn.localeCompare(b.statementOn) || a.key.localeCompare(b.key));
  const parts = new Map<string, PartsPaid>();
  const partOf = new Map<string, number>();
  const partsPaid = (line: StatementLine) => (line.instalment ? 0 : (parts.get(line.transactionId)?.paidMinor ?? 0));
  // What the settled purchases count, not their price: one converted to a plan since counts nothing, so its payment is
  // an ordinary credit again and covers the plan's instalments, which are what the card now bills. Of a purchase paid
  // in part first, only what those payments left of it. Money back ticked with them (owner, 5 Dec 2026) paid part of
  // them in the payment's place: it gives nothing to the pool itself, and the payment brought that much less.
  const settledMinor = (line: StatementLine) => (line.countedMinor < 0 ? line.countedMinor : Math.max(0, line.countedMinor - partsPaid(line)));
  const settledLines = new Map<string, StatementLine[]>();
  for (const line of all) {
    if (line.paidBy && !line.instalment) settledLines.set(line.paidBy.transactionId, [...(settledLines.get(line.paidBy.transactionId) ?? []), line]);
  }
  for (const payment of partPayments) {
    // Several ticked (0152): the payment settled some purchases and paid the amount stored of each of these — never
    // more, all told, than it brings beside what it settled, so an edit of the payment follows. A 0130 payment settled
    // nothing and gives its one purchase all it brings, as before. Its parts in the statement's order.
    let room = -payment.countedMinor - (settledLines.get(payment.transactionId) ?? []).reduce((sum, line) => sum + settledMinor(line), 0);
    const named = (payment.paysParts ?? [])
      .map((part) => ({ part, purchase: purchases.get(part.purchase) }))
      .sort((x, y) => (x.purchase?.statementOn ?? '').localeCompare(y.purchase?.statementOn ?? '') || (x.purchase?.key ?? '').localeCompare(y.purchase?.key ?? ''));
    for (const { part, purchase } of named) {
      if (!purchase || purchase.countedMinor <= 0 || purchase.balancing || purchase.paidOff) continue;
      const paid = parts.get(purchase.transactionId) ?? { key: purchase.key, statementOn: purchase.statementOn, paidMinor: 0, payments: [] };
      const take = Math.min(part.amountMinor ?? Number.POSITIVE_INFINITY, room, purchase.countedMinor - paid.paidMinor);
      if (take <= 0) continue;
      room -= take;
      paid.paidMinor += take;
      paid.payments.push(payment.key);
      parts.set(purchase.transactionId, paid);
      partOf.set(payment.transactionId, (partOf.get(payment.transactionId) ?? 0) + take);
    }
  }

  const settledBy = new Map<string, number>();
  for (const line of all) {
    if (line.paidBy && !line.instalment) settledBy.set(line.paidBy.transactionId, (settledBy.get(line.paidBy.transactionId) ?? 0) + settledMinor(line));
  }
  const lines = all.map((line) => {
    let poolMinor = line.countedMinor;
    if (line.balancing || line.paidOff || line.paidBy) poolMinor = 0;
    else if (line.countedMinor > 0) poolMinor = line.countedMinor - partsPaid(line);
    else if (line.countedMinor < 0 && (settledBy.has(line.transactionId) || partOf.has(line.transactionId))) {
      poolMinor = Math.min(0, line.countedMinor + (settledBy.get(line.transactionId) ?? 0) + (partOf.get(line.transactionId) ?? 0));
    }
    return { key: line.key, statementOn: line.statementOn, poolMinor, recordedMs: recordedOf(line) };
  });
  // A purchase a payment then settled shows paid by that payment, as any settled purchase does.
  return { lines, parts: new Map([...parts].filter(([id]) => !purchases.get(id)!.paidBy)) };
}

/**
 * When each of the card's transactions was first recorded, by transaction id, in milliseconds: the time in the id it
 * was first written under, the same on every device. Not `created_at`, which is the time a row was written on the
 * device holding it (household sync writes its own copy) and is a new time on every edit. An edit is a new row that
 * replaces the old one, so the time is read from the first row of its `replaces_transaction_id` chain. A purchase
 * synced across a household keeps one id on every phone, its lineage's (`sync_lineage`): that id is preferred, so a
 * copy written here under a local id (a remapped one) still reads the time it was first recorded at. Null when the id
 * carries no time (a v5 id the app named by what it is for): such a line counts as on the card all along.
 */
async function recordedTimesOf(db: Db, ws: WorkspaceContext, cardAccountId: string): Promise<Map<string, number | null>> {
  const onCard = sql`SELECT e.transaction_id FROM entries e WHERE e.account_id = ${cardAccountId}`;
  const chain = await db.values<[string, string, number]>(sql`
    WITH RECURSIVE chain(start, id, prev, depth) AS (
      SELECT t.id, t.id, t.replaces_transaction_id, 0 FROM transactions t
      WHERE t.workspace_id = ${ws.workspaceId} AND t.status = 'posted' AND t.id IN (${onCard})
      UNION ALL
      SELECT c.start, p.id, p.replaces_transaction_id, c.depth + 1 FROM chain c JOIN transactions p ON p.id = c.prev WHERE c.depth < 500
    )
    SELECT start, id, depth FROM chain`);
  const root = new Map<string, { id: string; depth: number }>();
  for (const [start, id, depth] of chain) if (!root.has(start) || Number(depth) > root.get(start)!.depth) root.set(start, { id, depth: Number(depth) });
  // A database stopped before household sharing (0056) has no lineages to read.
  const shared = (await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sync_lineage'`)).length > 0;
  const lineages = shared ? await db.values<[string, string]>(sql`SELECT head_transaction_id, lineage_id FROM sync_lineage WHERE head_transaction_id IN (${onCard})`) : [];
  const lineageOf = new Map(lineages.map(([head, lineageId]) => [head, lineageId]));
  const out = new Map<string, number | null>();
  for (const [id, first] of root) {
    const lineage = lineageOf.get(id);
    out.set(id, (lineage ? uuidv7Ms(lineage) : null) ?? uuidv7Ms(first.id));
  }
  return out;
}

/**
 * What the card's payments cover of one statement's charges, oldest first: one answer for the statement and
 * `payCardPurchases`. A purchase payments paid part of (0130) counts what they paid as covered, then what the card's
 * other payments cover of its rest; paid to the last rupiah by such payments alone, the latest of them completed it.
 */
function statementCoverOf(pool: CardPool, cycle: Cycle, today: string): Record<string, StatementCover> {
  const out: Record<string, StatementCover> = {};
  for (const [key, c] of coverStatement({ lines: pool.lines, cycle, today })) {
    out[key] = { coveredMinor: c.coveredMinor, leftMinor: c.leftMinor, whole: c.whole, creditKey: c.credit?.key ?? null, credits: c.credits, creditKeys: c.creditKeys };
  }
  const recordedOf = new Map(pool.lines.map((line) => [line.key, line.recordedMs ?? -1]));
  for (const part of pool.parts.values()) {
    if (part.statementOn < cycle.start || part.statementOn > cycle.end) continue;
    const rest = out[part.key];
    const last = part.payments[part.payments.length - 1]!;
    // Covered by both: the later recorded of the two completed it (a part paid after a lump covered the rest of it).
    const completer = rest?.creditKey && (recordedOf.get(rest.creditKey) ?? -1) > (recordedOf.get(last) ?? -1) ? rest.creditKey : last;
    out[part.key] = rest
      ? {
          coveredMinor: part.paidMinor + rest.coveredMinor,
          leftMinor: rest.leftMinor,
          whole: rest.whole,
          creditKey: rest.coveredMinor > 0 ? completer : last,
          credits: part.payments.length + rest.credits,
          creditKeys: [...part.payments, ...rest.creditKeys],
        }
      : { coveredMinor: part.paidMinor, leftMinor: 0, whole: true, creditKey: last, credits: part.payments.length, creditKeys: [...part.payments] };
  }
  return out;
}

/** One instalment of a plan and where it stands: billed on a statement that is paid, billed, or still to come. */
export interface PlanInstalmentStatus {
  number: number;
  of: number;
  statementOn: string;
  amountMinor: number;
  status: 'paid' | 'billed' | 'upcoming';
  /** Paid because the plan's list says so (a plan with no purchase), not because a payment covers it: it can be unticked. */
  ticked?: true;
}

/**
 * Each instalment of one plan and where it stands on a day — the one answer the plan's page, the card's Instalments
 * box, Debt-free and Recurring read: upcoming until its statement date, billed from then, and paid once ticked (a plan
 * with no purchase, `paidSoFar`) or once the card's payments cover it on that statement (`statementCoverOf`, oldest
 * first — what the statement's own ✓ says).
 */
export async function planInstalmentStatuses(database: Database, ws: WorkspaceContext, planId: string, today: string): Promise<PlanInstalmentStatus[]> {
  const [found] = await database.db.select({ cardAccountId: cardInstallments.cardAccountId }).from(cardInstallments).where(and(eq(cardInstallments.id, planId), eq(cardInstallments.workspaceId, ws.workspaceId)));
  if (!found) throw new StatementError('NOT_FOUND', 'That plan is not in this workspace');
  return (await cardPlanStatuses(database.db, ws, found.cardAccountId, today)).get(planId) ?? [];
}

/** `planInstalmentStatuses` for every plan in the workspace, by plan id: each card's lines read once. */
export async function allPlanInstalmentStatuses(database: Database, ws: WorkspaceContext, today: string): Promise<Record<string, PlanInstalmentStatus[]>> {
  const cards = [...new Set((await listInstallmentsTx(database.db, ws)).map((plan) => plan.cardAccountId))];
  const out: Record<string, PlanInstalmentStatus[]> = {};
  for (const cardAccountId of cards) for (const [planId, statuses] of await cardPlanStatuses(database.db, ws, cardAccountId, today)) out[planId] = statuses;
  return out;
}

async function cardPlanStatuses(db: Db, ws: WorkspaceContext, cardAccountId: string, today: string): Promise<Map<string, PlanInstalmentStatus[]>> {
  const plans = await listInstallmentsTx(db, ws, cardAccountId);
  const [terms] = await db
    .select({ statementDay: cardTerms.statementDay })
    .from(cardTerms)
    .where(and(eq(cardTerms.accountId, cardAccountId), eq(cardTerms.workspaceId, ws.workspaceId)));
  const statementDay = terms?.statementDay ?? 1;
  const all = await billedLines(db, ws, cardAccountId);
  const keys = new Set(all.map((line) => line.key));
  const pool = poolLinesOf(all, await recordedTimesOf(db, ws, cardAccountId));
  const covers = new Map<string, Record<string, StatementCover>>();
  const out = new Map<string, PlanInstalmentStatus[]>();
  for (const plan of plans) {
    out.set(
      plan.id,
      installmentSchedule(plan, statementDay).map((bill) => {
        const row = { number: bill.number, of: plan.months, statementOn: bill.statementOn, amountMinor: bill.amountMinor };
        if (!plan.transactionId && bill.number <= plan.paidSoFar) return { ...row, status: 'paid' as const, ticked: true as const };
        let status: PlanInstalmentStatus['status'] = bill.statementOn > today ? 'upcoming' : 'billed';
        const key = `${plan.id}#${bill.number}`;
        if (status === 'billed' && keys.has(key)) {
          const cycle = statementCycleFor(bill.statementOn, statementDay);
          if (!covers.has(cycle.start)) covers.set(cycle.start, statementCoverOf(pool, cycle, today));
          if (covers.get(cycle.start)![key]?.whole) status = 'paid';
        }
        return { ...row, status };
      }),
    );
  }
  return out;
}

/** Sets or clears the date the bank posted a card transaction. A purchase cannot be posted before it was made. */
export async function setPostedOn(database: Database, ws: WorkspaceContext, transactionId: string, postedOn: string | null): Promise<void> {
  const [tx] = await database.db
    .select({ occurredOn: transactions.occurredOn })
    .from(transactions)
    .where(and(eq(transactions.id, transactionId), eq(transactions.workspaceId, ws.workspaceId), eq(transactions.status, 'posted')));
  if (!tx) throw new StatementError('NOT_FOUND', 'That transaction is not in this workspace');
  if (postedOn === null || postedOn === tx.occurredOn) {
    await database.db.delete(cardPostings).where(and(eq(cardPostings.transactionId, transactionId), eq(cardPostings.workspaceId, ws.workspaceId)));
    return;
  }
  if (!ISO.test(postedOn)) throw new StatementError('INVALID_DATE', `A posting date is YYYY-MM-DD, got "${postedOn}"`);
  if (postedOn < tx.occurredOn) throw new StatementError('POSTED_BEFORE_PURCHASE', 'The bank cannot post a purchase before it was made');
  await database.db
    .insert(cardPostings)
    .values({ transactionId, workspaceId: ws.workspaceId, postedOn })
    .onConflictDoUpdate({ target: cardPostings.transactionId, set: { postedOn } });
}

/** Moves a card purchase onto the statement after the one its date puts it in, the way a late-posted purchase is billed. */
export async function billOnNextStatement(database: Database, ws: WorkspaceContext, cardAccountId: string, transactionId: string): Promise<string> {
  const [terms] = await database.db
    .select({ statementDay: cardTerms.statementDay })
    .from(cardTerms)
    .where(and(eq(cardTerms.accountId, cardAccountId), eq(cardTerms.workspaceId, ws.workspaceId)));
  if (terms?.statementDay == null) throw new StatementError('NO_STATEMENT_DAY', 'Add the card’s statement day first');
  const line = (await cardLines(database.db, ws, cardAccountId)).find((l) => l.transactionId === transactionId);
  if (!line) throw new StatementError('NOT_FOUND', 'That transaction is not on this card');
  const postedOn = nextStatementStart(line.statementOn, terms.statementDay);
  await setPostedOn(database, ws, transactionId, postedOn);
  return postedOn;
}

/** Posting dates for the given transactions, for surfaces that place purchases in cycles. */
export async function postingDates(database: Database, ws: WorkspaceContext, transactionIds: readonly string[]): Promise<Map<string, string>> {
  if (transactionIds.length === 0) return new Map();
  const rows = await database.db
    .select({ transactionId: cardPostings.transactionId, postedOn: cardPostings.postedOn })
    .from(cardPostings)
    .where(and(eq(cardPostings.workspaceId, ws.workspaceId), inArray(cardPostings.transactionId, [...transactionIds])));
  return new Map(rows.map((row) => [row.transactionId, row.postedOn]));
}

/**
 * Pays chosen card purchases now, before their statement: one transfer from a bank account to the card for
 * their total, remembered as paying exactly those purchases. A purchase a payment already partly covers (the
 * statement's oldest-first cover) is paid for what is left of it, given in `amountsMinor`; never more than it charged.
 *
 * The purchases may be paid with an amount of their own (`payMinor`; one purchase, owner, 25 Nov 2026; several, 7 Dec
 * 2026, option A). More than what is left of them pays them as the call would without the amount, and what is over is
 * an ordinary card payment, covering the card's other purchases (`poolLinesOf`). Less pays them in the order given —
 * the statement's, top down (`payTopDown`), any money back taken off first: those it pays all that is left of are
 * settled, the one where the money runs out is paid in part, which keeps the rest to pay, and the rest are not paid at
 * all. A purchase something else already covered part of is paid its share as a part, not settled, whatever the amount.
 * Parts are 0130 rows when the payment did nothing else, 0152 rows (each with its amount) otherwise.
 *
 * Money back still standing on its statement (cashback, a refund; owner, 5 Dec 2026) may be chosen with the purchases:
 * all of it pays part of them, so the payment is what is left of them less it, and the payment settles it too, so no
 * later payment or cover counts it again. Never money back alone, nor more than the purchases leave to pay.
 *
 * Paid back by a Business or Work workspace (`reimbursementBookId`, owner, 3 Dec 2026) in place of `fromAccountId`: the
 * money comes from that workspace's Reimbursement, as card › Pay › From › Reimbursement records it — a transfer, never
 * income, off every Cashflow, filed in that workspace — and marks the chosen purchases paid all the same. The card must
 * be in the base currency, the one a workspace pays back in.
 */
export async function payCardPurchases(
  database: Database,
  ws: WorkspaceContext,
  input: {
    cardAccountId: string;
    /** The owner's account paying the card; or, in its place, `reimbursementBookId`. */
    fromAccountId?: string;
    /** The Business or Work workspace paying the card back, in place of `fromAccountId`. */
    reimbursementBookId?: string;
    occurredOn: string;
    purchaseTransactionIds: readonly string[];
    /** What to pay of a purchase, by its id, when that is less than it charged. A purchase not named is paid whole. */
    amountsMinor?: Readonly<Record<string, number>>;
    /** The day the statement was read on, which decides the credits its cover counts. The payment's own date if not given. */
    today?: string;
    description?: string;
    /** Which goal the money came out of, when it took more than was free (spec §4.4). */
    setAside?: SetAsideChoice | null;
    /**
     * What the payment is, as typed: less than what is left of the purchases pays them top down, the one where it runs
     * out in part; more pays them all and the rest goes to the card's other purchases. Not given: what is left of them.
     */
    payMinor?: number;
  },
): Promise<string> {
  const ids = [...new Set(input.purchaseTransactionIds)];
  if (ids.length === 0) throw new StatementError('NOTHING_TO_PAY', 'Choose the purchases to pay');
  if (input.payMinor !== undefined && (!Number.isInteger(input.payMinor) || input.payMinor <= 0)) throw new StatementError('INVALID_AMOUNT', 'Pay more than nothing');
  const paidBackBy = input.reimbursementBookId ?? null;
  if (!paidBackBy === !input.fromAccountId) throw new StatementError('NOT_FOUND', 'Choose the card and the account paying it');
  return database.transaction(async (tx) => {
    const found = await tx
      .select({ id: accounts.id, currency: accounts.currency, name: accounts.name })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ws.workspaceId), inArray(accounts.id, [input.cardAccountId, input.fromAccountId ?? input.cardAccountId])));
    const card = found.find((a) => a.id === input.cardAccountId);
    if (!card?.currency) throw new StatementError('NOT_FOUND', 'Choose the card and the account paying it');
    let from: { id: string; currency: string | null } | undefined;
    if (paidBackBy) {
      // A workspace pays back in the base currency alone: no conversion yet.
      if (card.currency !== ws.baseCurrency) throw new ReimbursementError('NOT_BASE_CURRENCY', `Only a card in ${ws.baseCurrency} is paid back by a workspace.`);
      from = { id: await reimbursementSourceTx(tx, ws, paidBackBy), currency: ws.baseCurrency };
    } else {
      from = found.find((a) => a.id === input.fromAccountId);
    }
    if (!from?.currency) throw new StatementError('NOT_FOUND', 'Choose the card and the account paying it');
    if (card.currency !== from.currency) throw new StatementError('CURRENCY', `Pay a ${card.currency} card from a ${card.currency} account, or record the payment as a transfer`);

    const all = await billedLines(tx, ws, input.cardAccountId);
    const lines = new Map(all.filter((line) => !line.instalment).map((line) => [line.transactionId, line]));
    const [terms] = await tx
      .select({ statementDay: cardTerms.statementDay })
      .from(cardTerms)
      .where(and(eq(cardTerms.accountId, input.cardAccountId), eq(cardTerms.workspaceId, ws.workspaceId)));
    const today = input.today ?? input.occurredOn;
    // What the card's payments cover right now, statement by statement, the way the statement worked it out.
    const pool = poolLinesOf(all, await recordedTimesOf(tx, ws, input.cardAccountId));
    const covers = new Map<string, Record<string, StatementCover>>();
    const coverOf = (line: StatementLine) => {
      if (terms?.statementDay == null) return undefined;
      const cycle = statementCycleFor(line.statementOn, terms.statementDay);
      if (!covers.has(cycle.start)) covers.set(cycle.start, statementCoverOf(pool, cycle, today));
      return covers.get(cycle.start)![line.key];
    };
    // Whether money back is spent on its own statement's charges already: the cover names it as one of their credits.
    const creditUsed = (line: StatementLine) => {
      if (terms?.statementDay == null) return false;
      const cycle = statementCycleFor(line.statementOn, terms.statementDay);
      if (!covers.has(cycle.start)) covers.set(cycle.start, statementCoverOf(pool, cycle, today));
      return Object.values(covers.get(cycle.start)!).some((cover) => cover.creditKeys.includes(line.key));
    };
    let totalMinor = 0;
    // Only a purchase this payment pays all that is left of is settled by it. One partly covered by the card's other
    // payments, paid for what they left, is not settled — what covered it stays on it — but this payment pays it that
    // share first, as a part (review, 7 Dec 2026): never an ordinary credit some older purchase could take. Of a purchase
    // paid in part before, what is left is what those payments left of it: paying that settles it.
    const settles: string[] = [];
    // The ticked lines in the order given (the statement's), each with what this payment would pay of it whole.
    const ticked: { id: string; leftMinor: number; own: boolean }[] = [];
    let purchaseCount = 0;
    let moneyBack = false;
    // A purchase something already paid part of (a lump payment's cover, a payment for part of it): what is left of it is
    // not settled by this payment, so money back ticked beside it would leave it owed again (review, 5 Dec 2026).
    let partPaid = false;
    for (const id of ids) {
      const line = lines.get(id);
      if (line && line.owedMinor < 0) {
        // Money back ticked with the purchases (owner, 5 Dec 2026): all of it pays part of them, in the payment's place,
        // and the payment settles it so nothing counts it again. Only money back still standing on its statement.
        if (line.paidBy) throw new StatementError('ALREADY_PAID', `“${line.description}” was already used on ${line.paidBy.paidOn}`);
        if (!tickableMoneyBack(line)) throw new StatementError('NOT_A_CHARGE', 'Only purchases and money back on this card can be paid this way');
        if (creditUsed(line)) throw new StatementError('STALE_AMOUNT', 'Already used by a payment. Open the statement again.');
        settles.push(id);
        ticked.push({ id, leftMinor: line.owedMinor, own: true });
        totalMinor += line.owedMinor;
        moneyBack = true;
        continue;
      }
      if (!line || line.owedMinor <= 0) throw new StatementError('NOT_A_CHARGE', 'Only purchases on this card can be paid this way');
      if (line.paidBy) throw new StatementError('ALREADY_PAID', `“${line.description}” was already paid on ${line.paidBy.paidOn}`);
      const amountMinor = input.amountsMinor?.[id] ?? line.owedMinor;
      if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > line.owedMinor) {
        throw new StatementError('INVALID_AMOUNT', `Pay between nothing and the whole of “${line.description}”`);
      }
      const cover = coverOf(line);
      if (cover?.whole) throw new StatementError('STALE_AMOUNT', 'Already covered by a payment. Open the statement again.');
      if (cover && amountMinor > cover.leftMinor) throw new StatementError('STALE_AMOUNT', 'Already partly covered by a payment. Open the statement again.');
      const ownMinor = line.owedMinor - (pool.parts.get(id)?.paidMinor ?? 0);
      if (amountMinor > ownMinor) throw new StatementError('STALE_AMOUNT', 'Already partly paid. Open the statement again.');
      if (amountMinor === ownMinor) settles.push(id);
      ticked.push({ id, leftMinor: amountMinor, own: amountMinor === ownMinor });
      totalMinor += amountMinor;
      purchaseCount += 1;
      if (amountMinor !== line.owedMinor) partPaid = true;
    }
    if (moneyBack && partPaid) throw new StatementError('INVALID_AMOUNT', 'Money back pays only purchases nothing has paid part of');
    if (purchaseCount === 0) throw new StatementError('NOTHING_TO_PAY', 'Choose the purchases to pay');
    if (totalMinor <= 0) throw new StatementError('NOTHING_TO_PAY', 'The money back covers what the purchases left: nothing to pay');
    // An amount of its own (owner, 7 Dec 2026, option A, the one rule for one purchase or several): more is the call as
    // it was, the rest an ordinary payment. Less pays the ticked lines top down (`payTopDown`), the money back taken off
    // first: those it reaches the end of are settled — or, one something else already paid part of, left covered by
    // payments as above — the one where it runs out is paid in part, the rest not at all.
    const plan = payTopDown(ticked, input.payMinor !== undefined && input.payMinor < totalMinor ? input.payMinor : totalMinor);
    settles.length = 0;
    const partsPaid: { id: string; amountMinor: number }[] = [];
    for (const [i, share] of plan.shares.entries()) {
      if (share.outcome === 'used' || (share.outcome === 'paid' && ticked[i]!.own)) settles.push(share.id);
      else if (share.outcome === 'paid' || share.outcome === 'part') partsPaid.push({ id: share.id, amountMinor: share.paidMinor });
    }
    if (input.payMinor !== undefined) totalMinor = input.payMinor;

    const post = {
      occurredOn: input.occurredOn,
      // How many purchases it settled is kept in the settlements themselves, so the description stays plain.
      description: input.description?.trim() || `${card.name} payment`,
      lines: transferLines({ fromAccountId: from.id, toAccountId: card.id, amountMinor: totalMinor, currency: card.currency }),
    };
    const paymentId = paidBackBy
      ? await postTransactionTx(tx, inBook(ws, paidBackBy), post)
      : await postTransactionTx(tx, ws, {
          ...post,
          setAside: input.setAside,
          // Paid before the bank was added: the bank's balance stays, the card owes less (owner, 22 Nov 2026).
          beforeStart: true,
        });
    if (paidBackBy) {
      // Filed in the workspace that paid it back, as `recordReimbursement` files it.
      await fileTransferTx(tx, ws, paymentId, paidBackBy);
      await recordActivityTx(tx, ws, 'create', paymentId);
    }
    for (const id of settles) {
      // A settlement left behind by a payment since deleted is replaced, not kept beside this one.
      await tx
        .insert(cardSettlements)
        .values({ purchaseTransactionId: id, paymentTransactionId: paymentId, workspaceId: ws.workspaceId })
        .onConflictDoUpdate({ target: cardSettlements.purchaseTransactionId, set: { paymentTransactionId: paymentId } });
    }
    // A part of one purchase that is all the payment did is written as before 0152, its amount the payment's own;
    // anything more (other parts, settlements, an extra) names each part with what it paid (0152).
    const [only] = partsPaid;
    if (only && partsPaid.length === 1 && settles.length === 0 && only.amountMinor === totalMinor) {
      await tx.insert(cardPartPayments).values({ paymentTransactionId: paymentId, purchaseTransactionId: only.id, workspaceId: ws.workspaceId });
    } else if (partsPaid.length > 0) {
      await tx.insert(cardPaymentParts).values(partsPaid.map((part) => ({ paymentTransactionId: paymentId, purchaseTransactionId: part.id, workspaceId: ws.workspaceId, amountMinor: part.amountMinor })));
    }
    return paymentId;
  });
}
