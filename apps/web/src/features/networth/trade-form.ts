import { formatUnits, groupTypedAmount, type Position, parseMajor, parseUnits, priceMicroFrom, sellBasisMinor, type TradeKind } from '@expanses/core';
import type { RecordTradeInput, TradeRow } from '@expanses/db';
import { bareFigure } from './debt-rows';
import { type PartDraft, partsFromTyped, partsToTyped, SPLIT } from './goal-parts-form';

export interface TradeDraft {
  kind: TradeKind;
  accountId: string;
  occurredOn: string;
  units: string;
  /** Amount before fees and tax: what it cost, the proceeds, or the income. */
  gross: string;
  fee: string;
  tax: string;
  /** Empty means Opening Balances: something owned before the app. */
  cashAccountId: string;
  /** Goal this buy funds, or the goal a sell takes its units from. Empty means no goal; `SPLIT` means `parts`. */
  goalId: string;
  /** The trade split between goals, while `goalId` is `SPLIT`: each goal's units, or its amount for a fund by money. */
  parts: PartDraft[];
  /** A buy paid by credit card: the purchase's category (so points count) and its merchant code. */
  spendCategoryId: string;
  mcc: string;
  /** …and which of the card account's cards made it, when it has two or more. Empty: none said. */
  cardId: string;
}

export const emptyTradeDraft = (accountId: string, cashAccountId: string, today: string): TradeDraft => ({
  kind: 'buy',
  accountId,
  occurredOn: today,
  units: '',
  gross: '',
  fee: '0',
  tax: '0',
  cashAccountId,
  goalId: '',
  parts: [],
  spendCategoryId: '',
  mcc: '',
  cardId: '',
});

/**
 * A pre-filled amount, written the way the app writes money and the owner types it — `10.447.125`, `1.825,00` — never
 * the raw `10447125`. `parseMajor` reads it back to the same figure.
 */
export const typedAmount = (minor: number, currency: string): string => bareFigure(minor, currency);

/**
 * The units row as typed. A par value is money (a bond's face, in its currency), so it is grouped as typed —
 * "5.000.000" — as Add asset's Par value is (owner, 1 Dec 2026); grams and fund units keep their decimals as typed.
 * `parseUnits` reads either back to the same figure.
 */
export function typedUnits(text: string, previous: string, byPar: boolean, currency: string): string {
  return byPar ? groupTypedAmount(text, currency, previous) : text;
}

/** An edit opens with the trade's own figures, each in the app's number format. */
export function draftFromTrade(
  trade: Pick<TradeRow, 'kind' | 'accountId' | 'occurredOn' | 'unitsMicro' | 'grossMinor' | 'feeMinor' | 'taxMinor' | 'cashAccountId' | 'goalId' | 'goalParts'>,
  currency: string,
): Partial<TradeDraft> {
  return {
    kind: trade.kind,
    accountId: trade.accountId,
    occurredOn: trade.occurredOn,
    units: trade.unitsMicro === 0 ? '' : formatUnits(trade.unitsMicro),
    gross: typedAmount(trade.grossMinor, currency),
    fee: typedAmount(trade.feeMinor, currency),
    tax: typedAmount(trade.taxMinor, currency),
    cashAccountId: trade.cashAccountId ?? '',
    goalId: (trade.goalParts?.length ?? 0) > 0 ? SPLIT : (trade.goalId ?? ''),
    parts: trade.goalParts ? partsToTyped(trade.goalParts, currency) : [],
  };
}

const amount = (text: string, currency: string, label: string): number => {
  if (text.trim() === '') return 0;
  try {
    return parseMajor(text, currency);
  } catch {
    throw new Error(`${label} must be a number`);
  }
};

/** Turns what was typed into a trade to record, with messages meant for the screen. */
/** `byMoney`: the holding is a fund tracked by money, whose buys and sells need no units (spec 2026-10-19-fund-by-amount). */
export function draftToInput(draft: TradeDraft, currency: string, today: string, byMoney = false, card = false): RecordTradeInput {
  if (!draft.accountId) throw new Error('Choose what was bought or sold');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.occurredOn)) throw new Error('Choose a date');
  if (draft.occurredOn > today) throw new Error('A trade cannot be dated after today');

  const fee = amount(draft.fee, currency, 'Fee');
  const tax = amount(draft.tax, currency, 'Tax withheld');
  if (fee < 0 || tax < 0) throw new Error('Fee and tax cannot be negative');

  if (draft.kind === 'income') {
    const gross = amount(draft.gross, currency, 'Amount');
    if (gross <= 0) throw new Error('Enter the amount before tax');
    return { accountId: draft.accountId, kind: 'income', occurredOn: draft.occurredOn, unitsMicro: 0, grossMinor: gross, feeMinor: 0, taxMinor: tax, cashAccountId: draft.cashAccountId || null, goalId: null };
  }

  const noUnits = byMoney && draft.kind !== 'unit_change' && draft.units.trim() === '';
  if (draft.units.trim() === '' && !noUnits) throw new Error('Enter how many units, shares or grams');
  let unitsMicro = 0;
  if (!noUnits) {
    try {
      unitsMicro = parseUnits(draft.units);
    } catch {
      throw new Error('Units must be a number');
    }
    if (unitsMicro <= 0) throw new Error('Enter more than zero units');
  }

  if (draft.kind === 'unit_change') {
    return { accountId: draft.accountId, kind: 'unit_change', occurredOn: draft.occurredOn, unitsMicro, grossMinor: 0, feeMinor: 0, taxMinor: 0, cashAccountId: null, goalId: null };
  }

  const gross = amount(draft.gross, currency, draft.kind === 'buy' ? 'Cost' : 'Proceeds');
  if (gross <= 0) throw new Error(draft.kind === 'buy' ? 'Enter what it cost, before fees' : 'Enter the proceeds, before fees');

  return {
    accountId: draft.accountId,
    kind: draft.kind,
    occurredOn: draft.occurredOn,
    unitsMicro,
    grossMinor: gross,
    feeMinor: fee,
    taxMinor: tax,
    cashAccountId: draft.cashAccountId || null,
    // What the points engine needs of a card purchase, as the full form sends it (buy-in-form).
    ...(card && draft.kind === 'buy' ? { spendCategoryId: draft.spendCategoryId || null, mcc: draft.mcc.trim() || null } : {}),
    // The card that made it: none said leaves a one-card account to name its card, and an edit the card it had.
    ...(card && draft.kind === 'buy' && draft.cardId ? { cardId: draft.cardId } : {}),
    ...(draft.goalId === SPLIT
      ? { goalId: null, goalParts: partsFromTyped(draft.parts, byMoney ? draft.gross : draft.units, byMoney, currency) }
      : { goalId: draft.goalId || null }),
  };
}

/** Price per unit implied by the amount typed, for the check under the form. */
export function pricePreview(draft: TradeDraft, currency: string): number | null {
  try {
    const unitsMicro = parseUnits(draft.units);
    const gross = parseMajor(draft.gross, currency);
    if (unitsMicro <= 0 || gross <= 0) return null;
    return priceMicroFrom(gross, unitsMicro);
  } catch {
    return null;
  }
}

/** What a sell would give up and gain, shown before saving. Null when it cannot be worked out. */
export function sellPreview(draft: TradeDraft, position: Position | undefined, currency: string): { basisMinor: number; realizedMinor: number } | null {
  if (draft.kind !== 'sell' || !position) return null;
  try {
    const unitsMicro = parseUnits(draft.units);
    if (unitsMicro <= 0 || unitsMicro > position.unitsMicro) return null;
    const basisMinor = sellBasisMinor(position, unitsMicro);
    const gross = draft.gross.trim() === '' ? 0 : parseMajor(draft.gross, currency);
    const fee = draft.fee.trim() === '' ? 0 : parseMajor(draft.fee, currency);
    return { basisMinor, realizedMinor: gross - fee - basisMinor };
  } catch {
    return null;
  }
}

/**
 * §m3's edit pre-fill, worked out once so the "same account" condition it turns on is something a test can call
 * directly rather than only ever seeing through a mount: an edit opens "Charged in" from what its own transaction
 * posted (`postedTradeMoney`), but only while the trade still pays from the account it was posted through — the
 * owner switching the account first must not fill in a figure that belonged to the old one.
 *
 * Null leaves the row exactly as it is: a row already typed into is never overwritten (the caller only calls this
 * once, guarded by its own ref), and a switched account waits for the owner's own figure.
 */
export function prefillCharged({
  editingCashAccountId,
  cashAccountId,
  postedCash,
  cashCurrency,
  typed,
}: {
  /** The trade being edited pays from this account (null is Opening Balances) — `TradeRow.cashAccountId`. */
  editingCashAccountId: string | null;
  /** The account chosen on the form right now. */
  cashAccountId: string;
  /** What the trade's own transaction moved through the account (`postedTradeMoney`); a trade that moved nothing has none to fill. */
  postedCash: number;
  cashCurrency: string;
  typed: string;
}): string | null {
  if ((editingCashAccountId ?? '') !== cashAccountId) return null;
  return typed === '' ? typedAmount(postedCash, cashCurrency) : null;
}

/** Whether editing a trade is still waiting on its posted money to come back, so Save has nothing to send yet. */
export function waitingForPostedMoney(editing: boolean, postedPending: boolean): boolean {
  return editing && postedPending;
}

/** Whether the form may submit right now: the set-aside question is answered, and no read it depends on is still pending. */
export function tradeFormReady(setAsideReady: boolean, waitingForPosted: boolean): boolean {
  return setAsideReady && !waitingForPosted;
}
