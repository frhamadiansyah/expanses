import type { CardInstallmentRow, CardRow, StatementLine } from '@expanses/db';
import { plasticName } from './statement-groups';

/**
 * Which plastic of its account an instalment plan is on (owner, 7 Dec 2026, E1): the card its purchase was made with, as
 * the purchase records it (`transactions.card_id`, read off the card's statement lines). Said only where it tells
 * something apart — an account holding two or more cards — so a card with one plastic reads exactly as before.
 *
 * Null, and nothing is shown, when the account has one card, the plan has no purchase, the purchase names no card, or
 * the card it names is no longer on the account (removed): one plain rule, no guessing which card it was.
 */
export function planPlastic(
  plan: Pick<CardInstallmentRow, 'transactionId'>,
  lines: readonly Pick<StatementLine, 'transactionId' | 'cardId'>[],
  cards: readonly CardRow[],
): CardRow | null {
  if (cards.length < 2 || !plan.transactionId) return null;
  // The purchase's own line and its instalment rows all carry the purchase's card.
  const cardId = lines.find((line) => line.transactionId === plan.transactionId && line.cardId)?.cardId;
  return (cardId && cards.find((card) => card.id === cardId)) || null;
}

/**
 * The tail of a plan's row on the Instalments list (E1): "4 of 12 paid · ends Aug 2027 · ···· 8820". The digits, as every
 * other card row prints them; a card with none recorded goes by whose it is, then Primary or Supplementary.
 */
export function plasticRowTail(card: Pick<CardRow, 'isPrimary' | 'last4' | 'holderName'>): string {
  return card.last4 ? `···· ${card.last4}` : (card.holderName ?? plasticName(card).title);
}

/**
 * The plan page's Card row (E1): whose card it is when a name was recorded, then Primary or Supplementary as the
 * statement heads its sections, then the digits — "Rina · Supplementary ···· 8820", "Primary ···· 1467".
 */
export function plasticLabel(card: Pick<CardRow, 'isPrimary' | 'last4' | 'holderName'>): string {
  const { title } = plasticName(card);
  const named = card.holderName ? `${card.holderName} · ${title}` : title;
  return card.last4 ? `${named} ···· ${card.last4}` : named;
}
