import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { setSettledBeforeApp, startDayOfTx } from './ledger';
import { cardStatementLines, carriesPaidOffMark } from './statements';

/**
 * One card's purchases that were recorded from a draft before a draft took the start day mark (fix 4 Dec 2026): dated
 * before the card's start day, still owed, so each raised what the card owes. What a Mark paid off settles.
 */
export interface OldCardPurchasesOwed {
  cardAccountId: string;
  name: string;
  /** The plastic's last four digits (the primary card's), when the card has them. */
  last4: string | null;
  currency: string;
  count: number;
  /** What they add to what the card owes: purchases less money back, in the card's currency. */
  totalMinor: number;
  transactionIds: string[];
}

/**
 * The card purchases and money back recorded from a draft (the Cashflow table, Review, a capture) — the transaction a
 * confirmed draft became, or a later edit of it — dated before their card's start day (`startDayOfTx`), with no
 * settlement beside them, that the statement would let be marked Paid off (`carriesPaidOffMark`): nothing a recorded
 * payment paid, no instalment, no plan. By card, in name order; empty when there is nothing to put right.
 *
 * Transfers and card payments are left out: recorded from a draft they moved the card as the Add form's would (a card
 * always moves), and only a money account's side differs, which is that account's question, not the card's.
 */
export async function oldCardPurchasesOwed(database: Database, ws: WorkspaceContext): Promise<OldCardPurchasesOwed[]> {
  const db = database.db;
  const rows = await db.values<[string, string, string]>(sql`
    WITH RECURSIVE from_draft(id) AS (
      SELECT transaction_id FROM draft_transactions
      WHERE workspace_id = ${ws.workspaceId} AND status = 'confirmed' AND transaction_id IS NOT NULL
      UNION SELECT t.id FROM transactions t JOIN from_draft f ON t.replaces_transaction_id = f.id
    )
    SELECT DISTINCT t.id, e.account_id, t.occurred_on
    FROM transactions t
    JOIN entries e ON e.transaction_id = t.id AND e.amount_minor != 0
    JOIN accounts a ON a.id = e.account_id AND a.kind = 'liability' AND a.subtype = 'credit_card'
    WHERE t.workspace_id = ${ws.workspaceId} AND t.status = 'posted'
      AND t.id IN (SELECT id FROM from_draft)
      AND EXISTS (SELECT 1 FROM entries c JOIN accounts ca ON ca.id = c.account_id
                  WHERE c.transaction_id = t.id AND ca.kind IN ('expense', 'income'))
      AND NOT EXISTS (SELECT 1 FROM transactions s WHERE s.workspace_id = ${ws.workspaceId} AND s.status = 'posted'
                      AND s.external_ref = 'before-app:' || t.id)`);
  if (rows.length === 0) return [];
  const byCard = new Map<string, { id: string; on: string }[]>();
  for (const [id, cardAccountId, on] of rows) byCard.set(cardAccountId, [...(byCard.get(cardAccountId) ?? []), { id, on }]);

  const out: OldCardPurchasesOwed[] = [];
  for (const [cardAccountId, candidates] of byCard) {
    const start = await startDayOfTx(db, ws, cardAccountId);
    const before = new Set(candidates.filter((candidate) => !!start && candidate.on < start).map((candidate) => candidate.id));
    if (before.size === 0) continue;
    // The statement's own rule for what can carry the mark, read off the card's lines.
    const lines = (await cardStatementLines(database, ws, cardAccountId)).filter((line) => !line.instalment && before.has(line.transactionId) && carriesPaidOffMark(line) && !line.paidOff);
    if (lines.length === 0) continue;
    const [card] = await db.values<[string, string, string | null]>(sql`
      SELECT a.name, a.currency,
        (SELECT c.last4 FROM cards c WHERE c.account_id = a.id AND c.archived_at IS NULL AND c.last4 IS NOT NULL ORDER BY c.is_primary DESC, c.created_at LIMIT 1)
      FROM accounts a WHERE a.id = ${cardAccountId}`);
    out.push({
      cardAccountId,
      name: card?.[0] ?? '',
      currency: card?.[1] ?? '',
      last4: card?.[2] ?? null,
      count: lines.length,
      totalMinor: lines.reduce((sum, line) => sum + line.owedMinor, 0),
      transactionIds: lines.map((line) => line.transactionId),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Marks these cards' old purchases from `oldCardPurchasesOwed` Paid off, each as the statement's Select › Paid off
 * does (`setSettledBeforeApp`): a settlement beside it, so the card owes what it did before they were recorded, while
 * each purchase stays in Cashflow, Budget and the statement as it was. Read again here, so only what is still owed is
 * marked. How many were marked.
 */
export async function markOldCardPurchasesPaidOff(database: Database, ws: WorkspaceContext, cardAccountIds: readonly string[]): Promise<number> {
  const wanted = new Set(cardAccountIds);
  let marked = 0;
  for (const card of await oldCardPurchasesOwed(database, ws)) {
    if (!wanted.has(card.cardAccountId)) continue;
    for (const id of card.transactionIds) {
      await setSettledBeforeApp(database, ws, id, true);
      marked += 1;
    }
  }
  return marked;
}
