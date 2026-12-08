import { isExchangeResultKey, isNotCountedKey, isReimbursementKey, isWithheldTaxLine } from '@expanses/core';
import type { TransactionView } from '@expanses/db';

export type TransactionType = 'expense' | 'income' | 'transfer' | 'opening' | 'correction';

export interface Classified {
  type: TransactionType;
  amountMinor: number;
  currency: string;
  categoryIds: string[];
  /**
   * The money accounts, in the order the money moved: what it left first, what it landed in second. A row
   * joining these with an arrow reads the way a statement does, and it is the signs that decide, never the
   * order the entries happen to be written in — a transfer posts [into, out of], a cross-currency one [out of,
   * into], and a buy [holding, cash], while the money only ever went one way.
   */
  moneyAccountNames: string[];
  /** A transfer's fee, filed as spending beside it (a top-up paid by card); absent on anything else. */
  feeMinor?: number;
  /** The currency the fee was charged in: the paying account's, which is not the landed figure's between two currencies. */
  feeCurrency?: string;
  /**
   * Tax withheld on income (`isWithheldTaxLine`): a coupon's or a dividend's final tax, already taken off `amountMinor`,
   * in the income's currency. Absent when none was withheld.
   */
  taxWithheldMinor?: number;
}

/** Where money is held: what a transfer moves between, never a holding, a loan or a person. */
const HOLDS_MONEY = new Set(['cash', 'bank', 'savings', 'ewallet', 'emoney', 'fund', 'other_cash', 'credit_card']);

/**
 * A sell's money line (owner, 8 Dec 2026): what reached the bank, or — when the fees and tax came to more than it sold
 * for — what left it, a negative line. Absent when they came to exactly what it sold for: no cash line is written then.
 * Undefined for anything that is not a sell.
 */
export function sellCashOf(tx: Pick<TransactionView, 'entries' | 'trade'>): TransactionView['entries'][number] | undefined {
  if (tx.trade?.kind !== 'sell') return undefined;
  const holding = tx.trade.holdingAccountId;
  return tx.entries
    .filter((e) => (e.accountKind === 'asset' || e.accountKind === 'liability') && e.accountId !== holding)
    .sort((a, b) => Math.abs(b.amountMinor) - Math.abs(a.amountMinor))[0];
}

/** A sell's money line as a signed figure: above 0 received, below 0 paid, 0 when nothing moved (`sellCashOf`). */
export const sellCashMinor = (tx: Pick<TransactionView, 'entries' | 'trade'>): number => sellCashOf(tx)?.amountMinor ?? 0;

export function classify(tx: TransactionView): Classified {
  const money = tx.entries.filter((e) => e.accountKind === 'asset' || e.accountKind === 'liability');
  // An exchange's gain or loss (withdrawal rate §5, R8) is booked on the transfer it came from; it never makes the
  // transfer read as spending or income, open in the wrong form, or show the wrong figure on its row.
  // Tax withheld on a coupon or a dividend (owner, 8 Dec 2026, option A) is no spending: it comes off the income beside it.
  const withheld = tx.entries.filter((e) => isWithheldTaxLine(e, tx.entries));
  const expenses = tx.entries.filter((e) => e.accountKind === 'expense' && !isExchangeResultKey(e.accountSystemKey) && !withheld.includes(e));
  const incomes = tx.entries.filter((e) => e.accountKind === 'income' && !isExchangeResultKey(e.accountSystemKey));
  const equity = tx.entries.filter((e) => e.accountKind === 'equity');
  // Sorted by sign: the credit (the account the money came out of) first, then the debit it reached.
  const names = [...new Set([...money].sort((a, b) => a.amountMinor - b.amountMinor).map((e) => e.accountName))];

  /*
   * A sell is a move, like a buy (owner, 8 Dec 2026, option A): money went from the holding to the bank. Its figure is
   * what reached the bank; its realized gain or loss and the tax withheld on it are no spending and no income, so they
   * name nothing here. The trade keeps them (`tx.trade`), for its receipt, its holding and the tax report.
   */
  if (tx.trade?.kind === 'sell') {
    const cash = sellCashOf(tx);
    const held = money.find((e) => e.accountId === tx.trade!.holdingAccountId);
    return {
      type: 'transfer',
      amountMinor: Math.abs(cash?.amountMinor ?? 0),
      currency: cash?.currency ?? held?.currency ?? tx.entries[0]!.currency,
      categoryIds: [],
      moneyAccountNames: names,
    };
  }

  /*
   * A transfer with a fee beside it — GoPay topped up from a card, Rp 1.000.000 landing and Rp 10.000 charged on top —
   * is a transfer: money moved from one place it is held to another, the fee its only spending. A purchase never
   * lands money anywhere; a holding bought, a loan repaid or a bill shared lands it on something that is not money.
   */
  const landed = money.find((e) => e.amountMinor > 0 && HOLDS_MONEY.has(e.accountSubtype ?? ''));
  const left = money.find((e) => e.amountMinor < 0 && e.accountId !== landed?.accountId);
  if (expenses.length > 0 && incomes.length === 0 && equity.every((e) => e.accountSystemKey === 'currency_exchange') && landed && left && money.length === 2) {
    return {
      type: 'transfer',
      amountMinor: landed.amountMinor,
      currency: landed.currency,
      categoryIds: expenses.map((e) => e.accountId),
      moneyAccountNames: names,
      feeMinor: expenses.reduce((s, e) => s + e.amountMinor, 0),
      feeCurrency: left.currency,
    };
  }
  if (expenses.length > 0) {
    // A split part counted in no workspace (Not counted) is part of what the purchase cost, though in no category: the
    // figure is the whole purchase, as the card was charged. A list narrowed to one workspace reads its part alone.
    const notCounted = equity.filter((e) => isNotCountedKey(e.accountSystemKey)).reduce((s, e) => s + e.amountMinor, 0);
    return {
      type: 'expense',
      amountMinor: expenses.reduce((s, e) => s + e.amountMinor, 0) + notCounted,
      currency: expenses[0]!.currency,
      categoryIds: expenses.map((e) => e.accountId),
      moneyAccountNames: names,
    };
  }
  if (incomes.length > 0) {
    const tax = withheld.reduce((s, e) => s + e.amountMinor, 0);
    return {
      type: 'income',
      amountMinor: -incomes.reduce((s, e) => s + e.amountMinor, 0) - tax,
      currency: incomes[0]!.currency,
      categoryIds: incomes.map((e) => e.accountId),
      moneyAccountNames: names,
      ...(tax !== 0 ? { taxWithheldMinor: tax } : {}),
    };
  }
  const into = money.find((e) => e.amountMinor > 0) ?? money[0] ?? tx.entries[0]!;
  // Money a Business or Work workspace paid back (reimbursement, 0.5.16) comes from its Reimbursement equity account: a
  // transfer from that workspace into the owner's money, never an opening balance, spending or income.
  const isReimbursement = equity.length > 0 && money.length === 1 && equity.every((e) => isReimbursementKey(e.accountSystemKey));
  const isOpening = equity.length > 0 && money.length === 1 && !isReimbursement;
  // A balance fixed to what was counted posts against equity too, but it is no opening balance: it says so.
  const isCorrection = isOpening && equity.some((e) => e.accountSystemKey === 'balance_correction');
  return { type: isCorrection ? 'correction' : isOpening ? 'opening' : 'transfer', amountMinor: Math.abs(into.amountMinor), currency: into.currency, categoryIds: [], moneyAccountNames: names };
}
