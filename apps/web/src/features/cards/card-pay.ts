import { type Cycle, evaluateAmount, formatMinor, minorToMajorString } from '@expanses/core';
import type { AccountRow, CardStatement, payCardPurchases, SetAsideChoice, TransactionView } from '@expanses/db';
import { MONEY_SUBTYPES } from '../../lib/account-types';
import { classify } from '../transactions/classify';
import { reimbursedFrom, reimbursementBookIn } from '../transactions/reimbursement-form';
import type { CardSeed, ExtraRow, FormDraft } from '../transactions/tx-form';
import { payableTogether, statementCover, tickableLine } from './statement-cover';

/*
 * A credit card's round Pay (owner, 17 Nov 2026): the ordinary Add screen in its Transfer layout, locked to paying the
 * card. No tabs, To fixed on the card, From left to be chosen, the bill filled in. It saves through the Add screen's
 * own transfer save, which posts the very lines the old "Pay <card>" sheet's Record payment posted (`card-pay.test.ts`).
 * A plain transfer still never names a card (`canTransferWith`): only this locked screen has one as its To.
 */

/** The note a card's payment opens with; editable. Never the card's name, which the screen does not show in words. */
export const CARD_PAY_NOTE = 'Credit card payment';

/** Not offered under Add more details: a card payment never counts in Cashflow, so there is nothing to exclude. */
export const CARD_PAY_OMITS: readonly ExtraRow[] = ['exclude'];

/**
 * Whether the form offers a transfer's Goal row: a new transfer, with goals to choose from — and never a card payment
 * (the card's Pay, Edit payment, the statement's Pay; owner, 17 Nov 2026). Paying a card is never saving toward a goal;
 * the set-aside question, which asks about money already promised to one, is a different thing and stays.
 */
export function offersTransferGoal(draft: Pick<FormDraft, 'mode'>, o: { editing: boolean; payCard: boolean; goals: number }): boolean {
  return draft.mode === 'transfer' && !o.editing && !o.payCard && o.goals > 0;
}

/** The address of a card's Pay: the Add screen locked to this card, with the figure the card page fills in. */
export function cardPayLink(cardId: string, amountMinor: number, currency: string) {
  return {
    to: '/transactions/new' as const,
    search: { pay: cardId, ...(amountMinor > 0 ? { amount: minorToMajorString(amountMinor, currency) } : {}) },
  };
}

/** What the Pay screen opens with: To is the card, the note says what it is, the amount is the bill. From is chosen. */
export function cardPaySeed(cardId: string, amount: string | undefined): CardSeed {
  return { toId: cardId, description: CARD_PAY_NOTE, ...(amount ? { amount } : {}) };
}

/**
 * What may pay the card: the Transfer From list, kept to the card's own currency as the old sheet kept it, so a
 * payment is always the one same-currency transfer it always was and never an exchange.
 */
export function cardPayFrom<T extends Pick<AccountRow, 'id' | 'currency'>>(money: readonly T[], card: Pick<AccountRow, 'id' | 'currency'> | undefined): T[] {
  if (!card) return [];
  return money.filter((account) => account.id !== card.id && account.currency === card.currency);
}

/**
 * Whether a card's Pay offers From › Reimbursement as well (owner, 30 Nov 2026: the business can pay the card itself):
 * only for a card in the base currency, the one a workspace pays back in.
 */
export function cardPayReimburses(card: Pick<AccountRow, 'currency'> | undefined, baseCurrency: string): boolean {
  return !!card && card.currency === baseCurrency;
}

/*
 * A saved card payment, edited (owner, 17 Nov 2026): the Edit screen opens as "Edit payment", in the Pay screen's
 * layout — no tabs, To the card and fixed — and saves through the one edit path every transaction saves through.
 */

/**
 * Whether a saved transaction is a payment into a credit card from one of the owner's own money accounts: a transfer
 * of two money lines in one currency, the card's the one the money landed on. That is what the card page's Pay, the old
 * Record payment and the statement's chosen purchases (`payCardPurchases`) all post, a fee beside it or not. A card's
 * own spending, a top-up paid by the card, and a statement check's payment from a correction are not.
 */
export function isCardPayment(tx: TransactionView): boolean {
  if (tx.goalId || classify(tx).type !== 'transfer') return false;
  const money = tx.entries.filter((e) => e.accountKind === 'asset' || e.accountKind === 'liability');
  if (money.length !== 2) return false;
  const to = money.find((e) => e.amountMinor > 0);
  const from = money.find((e) => e.amountMinor < 0);
  if (!to || !from || to.accountSubtype !== 'credit_card') return false;
  return (MONEY_SUBTYPES as readonly string[]).includes(from.accountSubtype ?? '') && from.currency === to.currency;
}

/**
 * Whether a saved reimbursement paid a credit card (card › Pay, or the statement's Pay for chosen purchases, from a
 * workspace's Reimbursement). It edits as a card payment does — To the card and fixed — so the purchases it may have
 * marked paid stay on the card it paid; the ledger refuses moving one that did (`PAYS_PURCHASES`).
 */
export function isCardReimbursement(tx: Pick<TransactionView, 'entries'>): boolean {
  if (reimbursedFrom(tx) === null) return false;
  return tx.entries.some((e) => e.amountMinor > 0 && e.accountKind === 'liability' && e.accountSubtype === 'credit_card');
}

/*
 * The statement's Pay for chosen purchases (owner, 17 Nov 2026): the same "Pay credit card" screen, the purchases
 * listed under it and the amount their total, fixed. It saves with `payCardPurchases`, which marks exactly those
 * purchases paid, called as the old "Pay N purchases" sheet called it, the note added (`card-pay.test.ts`).
 */

/**
 * One chosen purchase as the screen lists it: its words, and what is left of it to pay (all of it, unless covered in
 * part). Or money back ticked with them (owner, 5 Dec 2026): its whole amount, negative, which the payment does not bring.
 */
export interface StatementPayPurchase {
  transactionId: string;
  description: string;
  owedMinor: number;
  leftMinor: number;
  moneyBack?: true;
}

/** The statement's Pay: the Pay screen's address, naming the purchases ticked and the statement they were ticked on. */
export function statementPayLink(cardId: string, cycle: Cycle, today: string, ids: readonly string[]) {
  return {
    to: '/transactions/new' as const,
    search: { pay: cardId, purchases: ids.join(','), start: cycle.start, end: cycle.end, today },
  };
}

/**
 * The ticked purchases the statement still lets be paid, in its order, each with what is left of it: what the sheet
 * listed. Money back ticked with them, still standing, comes along at its whole amount, negative, unless a purchase
 * something already paid part of is among them (`payableTogether`).
 */
export function statementPayChoice(statement: CardStatement, ids: readonly string[]): StatementPayPurchase[] {
  const cover = statementCover(statement);
  return payableTogether(
    statement.lines.filter((line) => ids.includes(line.transactionId) && tickableLine(line, cover)),
    cover,
  ).map((line) => ({
    transactionId: line.transactionId,
    description: line.description,
    owedMinor: line.owedMinor,
    leftMinor: line.owedMinor < 0 ? line.owedMinor : (cover.get(line.key)?.leftMinor ?? line.owedMinor),
    ...(line.owedMinor < 0 ? { moneyBack: true as const } : {}),
  }));
}

/** What Pay pays for the ticked lines: what is left of the purchases, less the money back ticked with them. */
export const statementPayTotal = (purchases: readonly Pick<StatementPayPurchase, 'leftMinor'>[]) => purchases.reduce((sum, p) => sum + p.leftMinor, 0);

/** Whether Pay is offered for the ticked lines: a purchase among them, and something left to pay once the money back is taken off. */
export const statementPayOffered = (purchases: readonly Pick<StatementPayPurchase, 'leftMinor' | 'moneyBack'>[]) =>
  purchases.some((p) => !p.moneyBack) && statementPayTotal(purchases) > 0;

/** What the screen opens with: To the card, the note, the amount what is left of the purchases. From is chosen. */
export function statementPaySeed(cardId: string, purchases: readonly StatementPayPurchase[], currency: string): CardSeed {
  const totalMinor = statementPayTotal(purchases);
  return { toId: cardId, description: CARD_PAY_NOTE, amount: minorToMajorString(totalMinor, currency) };
}

/*
 * One purchase ticked, its own amount (owner, 25 Nov 2026): the Amount can be typed. Less than what is left of it pays
 * part of it, and it keeps the rest to pay; more pays it, and the extra is an ordinary card payment. Several ticked:
 * their total, fixed, as before.
 */

/**
 * Whether the Pay screen's amount is the ticked purchases' total and not a control: unless exactly one purchase is
 * ticked, with no money back beside it.
 */
export const statementPayFixed = (purchases: readonly StatementPayPurchase[]) => purchases.length !== 1 || purchases[0]!.moneyBack === true;

/** The amount as typed, in minor units, when the screen lets it be typed (one purchase) and it reads; otherwise null. */
export function statementPayTyped(purchases: readonly StatementPayPurchase[], amount: string, currency: string): number | null {
  if (statementPayFixed(purchases)) return null;
  try {
    const minor = evaluateAmount(amount, currency);
    return minor !== null && minor > 0 ? minor : null;
  } catch {
    return null;
  }
}

/**
 * The line under the purchase when its amount was typed: "Toko …: Rp 150.000 left to pay" for less, "Rp 50.000 extra
 * goes to the card’s other purchases" for more, nothing at what is left of it or with nothing typed.
 */
export function statementPayNote(purchases: readonly StatementPayPurchase[], amount: string, currency: string): string | null {
  const typed = statementPayTyped(purchases, amount, currency);
  const one = purchases[0];
  if (typed === null || !one || typed === one.leftMinor) return null;
  return typed < one.leftMinor
    ? `${one.description}: ${formatMinor(one.leftMinor - typed, currency)} left to pay`
    : `${formatMinor(typed - one.leftMinor, currency)} extra goes to the card’s other purchases`;
}

/**
 * The `payCardPurchases` call Save makes: the sheet's own (the card, From, the day, the purchases, what is left of any
 * covered in part, the day the statement was read, the set-aside answer), with the screen's note as the description.
 * One purchase with an amount typed other than what is left of it adds that amount (`payMinor`).
 */
export function statementPayInput(
  o: { cardAccountId: string; purchases: readonly StatementPayPurchase[]; today: string; currency: string },
  draft: Pick<FormDraft, 'moneyId' | 'occurredOn' | 'description' | 'amount'>,
  setAside: SetAsideChoice | null,
): Parameters<typeof payCardPurchases>[2] & { amountsMinor: Record<string, number>; description: string } {
  const typed = statementPayTyped(o.purchases, draft.amount, o.currency);
  return {
    cardAccountId: o.cardAccountId,
    // From › Reimbursement: the workspace paying the card back, in place of an account (owner, 3 Dec 2026).
    ...(reimbursementBookIn(draft.moneyId) ? { reimbursementBookId: reimbursementBookIn(draft.moneyId)! } : { fromAccountId: draft.moneyId }),
    occurredOn: draft.occurredOn,
    purchaseTransactionIds: o.purchases.map((p) => p.transactionId),
    // A purchase a payment partly covered pays only what is left of it.
    amountsMinor: Object.fromEntries(o.purchases.filter((p) => p.leftMinor !== p.owedMinor).map((p) => [p.transactionId, p.leftMinor])),
    // The ledger checks those amounts against its own cover as of the day the statement was read.
    today: o.today,
    setAside,
    description: draft.description,
    ...(typed !== null && typed !== o.purchases[0]!.leftMinor ? { payMinor: typed } : {}),
  };
}
