import { compareWithinDay, dayNet, formatMinor, isExchangeResultKey, isNotCountedKey, isReimbursementKey, isTaxedIncomeLine, isUncategorisedKey, isWithheldTaxLine, matchesSearch, parsePeriod, tradeRowName, transferName, transferSideOf } from '@expanses/core';
import type { AccountRow, CardRow, DraftRow, InstalmentRepayment, SharedTransferRow, SpreadLine, TransactionEntryView, TransactionView } from '@expanses/db';
import type { PurchasePoints } from '../../lib/purchase-points';
import { formatPoints } from '../cards/format-points';
import { classify, sellCashMinor } from './classify';

/**
 * The transactions list as data: recorded transactions and drafts not yet recorded, in one shape, so
 * search, filters, sorting, days and totals treat both the same way and can be tested without a page.
 */

/**
 * The category button's spoken name: the row, then what the marks on its icon say — its workspace, a refund, a
 * not-monthly bill a month leaves out, the event it is in. Only one mark is drawn on the corner; all of them are said,
 * since the button's name replaces what it holds.
 */
export function categoryButtonLabel(description: string, marks: { workspace?: string | null; refund?: boolean; notMonthly?: boolean; eventName?: string | null }): string {
  const words = [marks.workspace, marks.refund ? 'refund' : null, marks.notMonthly ? 'not monthly' : null, marks.eventName].filter(Boolean);
  return [`Category for ${description}`, ...words].join(', ');
}

/** A split part counted in no workspace ("Not counted"): a line on the Not counted equity account. */
export const isNotCountedLine = (entry: Pick<TransactionEntryView, 'accountKind' | 'accountSystemKey'>): boolean =>
  entry.accountKind === 'equity' && isNotCountedKey(entry.accountSystemKey);

/** Whether a purchase has a part counted in no workspace. */
export const hasNotCountedPart = (tx: Pick<TransactionView, 'entries'>): boolean => tx.entries.some(isNotCountedLine);

/**
 * Whether a row is out of the figures a list adds up: the whole purchase excluded, or — split across workspaces — the
 * open workspace's part excluded on its own (0090). Read owner-wide, a split is out only when every part is.
 */
export function excludedHere(tx: Pick<TransactionView, 'excluded' | 'splitBooks'>, openBookId?: string): boolean {
  if (tx.excluded) return true;
  const books = tx.splitBooks ?? [];
  if (books.length === 0) return false;
  return openBookId ? books.some((book) => book.id === openBookId && book.excluded) : books.every((book) => book.excluded);
}

export type RowType = 'expense' | 'income' | 'transfer' | 'opening' | 'correction' | 'debt';

/**
 * What a list's figures are: the report's (Cashflow, an event — an excluded row reads as left out, Rp 0 and ⊘) or an
 * account's balance moves (its Recent rows — an excluded purchase still took its whole amount, and reads so).
 */
export type AmountView = 'report' | 'balance';

export interface ListRow {
  kind: 'tx' | 'draft';
  id: string;
  /** YYYY-MM-DD, or '' for a draft whose date could not be read yet. */
  date: string;
  description: string;
  amountMinor: number;
  currency: string;
  /** The amount in the workspace's own currency, which is what a day or a filter adds up. */
  baseMinor: number;
  /**
   * What of this row is spending and what is income, in the workspace's currency — the figures every total reads.
   * For an expense or an income they are its `baseMinor`. A row of another kind can carry some of either: a loan put
   * on a card with a fee is not spending, but its fee is; a repayment is not income, but its interest is. Counting
   * those parts is what keeps the list's totals equal to the chart's.
   */
  spentMinor: number;
  earnedMinor: number;
  type: RowType;
  categoryId: string | null;
  categoryName: string | null;
  parentName: string | null;
  accountIds: string[];
  /**
   * "BCA Tahapan", or "BCA Tahapan → GoPay 5521" for money moving between two accounts: both names in the order the
   * money moved, each followed by its own digits when it has any (`sidesLast4`).
   */
  accountLabel: string;
  /** The money accounts' whole names, searched as well as the label (a pocket's label is its currency alone). */
  accountNames?: string[];
  /** The currency of the pocket a one-account row was paid from or into ("USD"), shown beside the bank's digits. */
  pocketCurrency?: string;
  cardId: string | null;
  /** The digits of the one account the row was paid from, when known; nothing on money moving between two. */
  last4: string | null;
  /** The digits named in a two-sided label, in its order: what a search by digits finds such a row by. Absent when none. */
  sidesLast4?: string[];
  /** What a transfer is called when its two accounts say so: "Cash withdrawal", "Credit card payment", "Bank transfer"… Absent otherwise. */
  transferName?: string;
  /**
   * What a trade's row is called (`tradeRowName`, owner 8 Dec 2026): "Coupon · Bond A 2029", "Dividend · …", "Sell · …" —
   * after its holding, never after the tax withheld beside it. Absent on a buy and on anything that is not a trade.
   */
  tradeName?: string;
  /**
   * Money a Business or Work workspace paid back (reimbursement, 0.5.16): a transfer named "Reimbursement", counted in no
   * total, listed on that workspace's Cashflow (`ListFilters.reimbursements`) and on the account it landed in.
   */
  reimbursement?: true;
  /** A transfer's fee in the row's currency, read under its amount ("+ Rp 10.000"); absent on anything else. */
  feeMinor?: number;
  /** The currency the fee was charged in, when it is not the row's (a transfer between two currencies). */
  feeCurrency?: string;
  holderName: string | null;
  deleted: boolean;
  /**
   * Marked "not my spending": still listed, but out of every figure the list adds up. It reads as a split with all of it
   * left out (`wholeLeftOut`): nothing counted on top, in grey, and the whole sum under it with ⊘.
   */
  excluded: boolean;
  /** What a draft still needs before it can be recorded. Always empty for a recorded row. */
  needs: string[];
  /** Money back on a purchase: an expense whose category took money back (a negative `amountMinor`). */
  refund?: boolean;
  /** A row with a person whose money came in: one paying back, or lending. Money in, but not income. */
  moneyIn?: boolean;
  /** Saved with its category left for later, so it is filed under Uncategorised until one is chosen. */
  needsCategory?: boolean;
  /**
   * A purchase split across workspaces, read in one of them: the lines that are this workspace's part — its category
   * lines, and the money lines that paid for the whole. The row's figure, category and totals are this part alone;
   * `tx` stays the whole purchase, which is what the receipt shows and an edit changes. Absent on anything else.
   */
  splitPart?: TransactionEntryView[];
  /**
   * A split purchase with a line left out of the report on its own (0096) and another still counted: the row is the
   * counted part, and this names what was left out (its categories' names, and the sum in the row's currency). The
   * row's category, figure and `spentMinor` are the counted lines'; the receipt and the card keep the whole purchase.
   */
  leftOut?: { names: string[]; amountMinor: number };
  /** With `leftOut`: how many other categories are still counted beside the one the row is named for ("+1"). */
  moreCounted?: number;
  tx?: TransactionView;
  draft?: DraftRow;
  /** The event a row not yet saved will go to (One line's preview); a saved row's is `tx.eventId`, a draft's `draft.eventId`. */
  eventId?: string | null;
  /** A transfer the other member recorded in this shared workspace: date, amount and label only, read only. */
  sharedTransfer?: true;
  /**
   * One month of a card's instalment plan (option C, 0120), worked out from the plan, never stored: under Each month it is
   * that month's spending, in the purchase's category; under At purchase a repayment of the card, which Cashflow leaves
   * to the card's statement (`countsInOrOut`). Tapping it opens the plan. Absent on anything else.
   */
  instalment?: {
    planId: string;
    cardAccountId: string;
    number: number;
    of: number;
    countMode: 'at_purchase' | 'each_month';
    purchaseId: string | null;
    /** Sent by the payer's phone in a shared workspace: no plan here to open. */
    received?: boolean;
    /** An investment's (TF 139): saving, never spending — read "Saving". */
    investment?: boolean;
  };
  /** A purchase its plan spreads each month: listed on its day, counting nothing there; the months it is spread over. */
  spreadOver?: number;
  /** A payment of a bill that is not monthly: yearly, or every 2 months or more (`TransactionView.notMonthlyBill`). */
  notMonthly?: true;
  /**
   * A not-monthly bill's payment on a month's Cashflow (`leaveOutNotMonthly`): still listed, its amount grey and a ↻ on
   * its circle, counting nothing in the month — its day, the list's totals and the ring. A year counts it like any spending.
   */
  notMonthlyOut?: true;
}

/**
 * The counted part of a purchase split with a line left out of the report: the largest counted category (by its
 * line), how many other counted categories there are, the counted total and what was left out. Null for anything
 * else — nothing left out, everything left out, or not spending.
 */
export function countedPartOf(
  entries: readonly TransactionEntryView[],
  nameOf: (accountId: string) => string,
): { categoryId: string; more: number; amountMinor: number; currency: string; leftOut: { names: string[]; amountMinor: number } } | null {
  const lines = entries.filter((e) => e.accountKind === 'expense' && !isExchangeResultKey(e.accountSystemKey));
  const off = lines.filter((e) => e.excluded);
  const on = lines.filter((e) => !e.excluded);
  if (off.length === 0 || on.length === 0) return null;
  const largest = on.reduce((best, e) => (Math.abs(e.amountMinor) > Math.abs(best.amountMinor) ? e : best));
  return {
    categoryId: largest.accountId,
    more: new Set(on.map((e) => e.accountId)).size - 1,
    amountMinor: on.reduce((sum, e) => sum + e.amountMinor, 0),
    currency: largest.currency,
    leftOut: { names: [...new Set(off.map((e) => nameOf(e.accountId)))], amountMinor: off.reduce((sum, e) => sum + e.amountMinor, 0) },
  };
}

/**
 * A partner's transfer as a list row (0094): "Transfer · <label>", no accounts, no balance effect, neither spending
 * nor income. It counts as a row in Recent and in the day's list like any other.
 */
export function sharedTransferRow(transfer: SharedTransferRow): ListRow {
  return {
    kind: 'tx',
    id: `shared-transfer:${transfer.transferId}`,
    date: transfer.occurredOn,
    description: transfer.description,
    amountMinor: transfer.amountMinor,
    currency: transfer.currency,
    baseMinor: 0,
    spentMinor: 0,
    earnedMinor: 0,
    type: 'transfer',
    categoryId: null,
    categoryName: null,
    parentName: null,
    accountIds: [],
    // Only an account its owner shares with the household is named; a private side is never.
    accountLabel: transfer.fromName && transfer.toName ? `${transfer.fromName} → ${transfer.toName}` : transfer.fromName ? `From ${transfer.fromName}` : transfer.toName ? `To ${transfer.toName}` : '',
    cardId: null,
    last4: null,
    holderName: null,
    deleted: false,
    excluded: false,
    needs: [],
    sharedTransfer: true,
    // Named by its two accounts where both are ones the recorder shares (`partnerTransferNameTx`), as on the recorder's phone.
    ...(transfer.name ? { transferName: transfer.name } : {}),
  };
}

/**
 * The instalment rows of a period (option C): Each month's as spending in each of the purchase's categories (one row a
 * category, so a category's drill-in adds up to its ring), At purchase's as repayments of the card. Figures are in the
 * owner's currency, as plans are kept.
 */
export function instalmentRows(
  read: { lines: readonly SpreadLine[]; repayments: readonly InstalmentRepayment[] },
  accounts: readonly AccountRow[],
  currency: string,
): ListRow[] {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const base = (cardAccountId: string, description: string, statementOn: string, amountMinor: number) => ({
    kind: 'tx' as const,
    date: statementOn,
    description,
    amountMinor,
    currency,
    accountIds: [cardAccountId],
    accountLabel: byId.get(cardAccountId)?.name ?? '',
    cardId: null,
    last4: null,
    holderName: null,
    deleted: false,
    excluded: false,
    needs: [],
  });
  const spending = read.lines.map((line): ListRow => ({
    ...base(line.cardAccountId, line.description, line.statementOn, line.amountBaseMinor),
    id: `instalment:${line.planId}#${line.number}:${line.categoryId}`,
    baseMinor: line.amountBaseMinor,
    spentMinor: line.amountBaseMinor,
    earnedMinor: 0,
    type: 'expense',
    categoryId: line.categoryId,
    categoryName: byId.get(line.categoryId)?.name ?? null,
    parentName: parentNameOf(line.categoryId, byId),
    instalment: {
      planId: line.planId,
      cardAccountId: line.cardAccountId,
      number: line.number,
      of: line.of,
      countMode: 'each_month',
      purchaseId: line.transactionId,
      ...(line.received ? { received: true } : {}),
    },
  }));
  const repaying = read.repayments.map((line): ListRow => ({
    ...base(line.cardAccountId, line.description, line.statementOn, line.amountMinor),
    id: `instalment:${line.planId}#${line.number}`,
    baseMinor: 0,
    spentMinor: 0,
    earnedMinor: 0,
    type: 'transfer',
    categoryId: null,
    categoryName: null,
    parentName: null,
    // A bond's instalment too (owner, 28 Nov 2026): paying back the card, never money put away again.
    transferName: 'Repayment',
    instalment: {
      planId: line.planId,
      cardAccountId: line.cardAccountId,
      number: line.number,
      of: line.of,
      countMode: 'at_purchase',
      purchaseId: line.transactionId,
      ...(line.investment ? { investment: true } : {}),
    },
  }));
  return [...spending, ...repaying];
}

/**
 * Purchases spread each month by their plan: still listed on their day, but counting nothing there — their figure moves
 * to the plan's instalment rows. Whatever else they are (a split, an excluded row) is left as it was.
 */
export function markSpread(rows: readonly ListRow[], spreadOver: ReadonlyMap<string, number>): ListRow[] {
  if (spreadOver.size === 0) return [...rows];
  return rows.map((row) => (row.kind === 'tx' && row.tx && spreadOver.has(row.id) && row.type === 'expense' ? { ...row, baseMinor: 0, spentMinor: 0, spreadOver: spreadOver.get(row.id)! } : row));
}

/**
 * Cashflow over less than a year (owner, 2026-11-18): each not-monthly bill's payment (`not-monthly.ts`) stays on its
 * day, counting nothing there, so paying a year's insurance or a 6-monthly car service makes no spike in one month.
 * Listed with its amount grey and a small ↻ on its circle. A spread purchase already counts nothing on its day, and is
 * left as it is.
 */
export function leaveOutNotMonthly(rows: readonly ListRow[]): ListRow[] {
  return rows.map((row) => (row.kind === 'tx' && row.notMonthly && row.spreadOver === undefined ? { ...row, baseMinor: 0, spentMinor: 0, notMonthlyOut: true as const } : row));
}

/** How many not-monthly costs a list leaves out of the month: "1 not in the ring". Deleted ones count nothing anyway. */
export function notMonthlyOutCount(rows: readonly ListRow[]): number {
  return rows.filter((row) => row.notMonthlyOut && !row.deleted && !row.excluded).length;
}

export interface ListFilters {
  q: string;
  /** '' for any, `acct:<id>` for an account with all its cards, `card:<id>` for one card. */
  paid: string;
  /** '' for any; a category includes everything filed under it. */
  cat: string;
  type: 'all' | 'expense' | 'income';
  /** The period on show: 'all', YYYY-MM, or any other period. Recorded rows are already loaded for it; drafts are filtered here. */
  month: string;
  /** The day the workspace's months start on ("Month starts on"); absent, the 1st. */
  monthStart?: number;
  showDeleted: boolean;
  onlyDrafts: boolean;
  /** Only what was saved under Uncategorised and still waits for a category. */
  needsCategory?: boolean;
  /**
   * Opening balances and what was owned before the app (a past purchase) are how the books were started, not money that
   * moved: hidden unless asked for, so the month's spending is not buried under them.
   */
  showOpening?: boolean;
  /**
   * A Business or Work workspace's Cashflow (owner, 30 Nov 2026): what it paid back is listed there too, drawn as a
   * transfer and counted in no total. Never in Personal or Family, where none is filed anyway.
   */
  reimbursements?: boolean;
}

export const EMPTY_FILTERS: ListFilters = { q: '', paid: '', cat: '', type: 'all', month: 'all', showDeleted: false, onlyDrafts: false, needsCategory: false };

/**
 * Whether Cashflow lists a row (owner, 2026-11-16): only what counts money in or out, the same in every workspace, in
 * the list, the table and the sideways table. Spending and income (a refund, an excluded purchase in grey, a month of a
 * spending plan, a purchase its plan spreads); any other row that counts some (a transfer's or a loan's fee, a bill
 * shared with a person — its own share); and a draft waiting to be reviewed. Everything else — transfers, card
 * payments and top-ups of every reach, the partner's redacted ones, balance corrections, starting balances, lending
 * with no fee, At purchase repayments and saving instalments — is listed on its account, card or person page, never here.
 */
export function countsInOrOut(row: ListRow): boolean {
  if (row.kind === 'draft') return true;
  if (row.type === 'expense' || row.type === 'income') return true;
  // A not-monthly bill left out of a month counts nothing there, and is still listed (in grey) whatever kind of row it is.
  if (row.notMonthlyOut) return true;
  return row.spentMinor !== 0 || row.earnedMinor !== 0 || !!row.feeMinor;
}

export interface Sort {
  key: 'date' | 'amount';
  dir: 'asc' | 'desc';
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function parentNameOf(categoryId: string | null, byId: Map<string, AccountRow>): string | null {
  const category = categoryId ? byId.get(categoryId) : undefined;
  return category?.parentId ? (byId.get(category.parentId)?.name ?? null) : null;
}

/** What a draft still needs, in the order a person would fill the row in. */
export function draftNeeds(draft: DraftRow): string[] {
  const needs: string[] = [];
  if (!ISO.test(draft.occurredOn)) needs.push('date');
  if (!draft.description.trim()) needs.push('description');
  if (!(draft.amountMinor > 0)) needs.push('amount');
  if (!draft.accountId) needs.push('paid with');
  if (!draft.categoryAccountId) needs.push('category');
  return needs;
}

/** How a row names what paid: the fields `paidWithLook` and `PaidWith` read. */
export type PaidWithFields = Pick<ListRow, 'accountLabel' | 'accountIds' | 'last4' | 'pocketCurrency' | 'sidesLast4'>;

/**
 * How a list names the accounts its rows were paid with — Cashflow's rows, and the Review queue's, which name what paid
 * the same way (owner, 26 Nov 2026). `walletLast4` is `buildRows`'s: the digits an account shows when no card paid.
 */
export function paidWithReader(accounts: readonly AccountRow[], cards: readonly CardRow[], walletLast4: Readonly<Record<string, string>> = {}) {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  // Archived cards included (`listCards`'s `withArchived`): a row that named a card since put away still reads its digits.
  const cardById = new Map(cards.map((card) => [card.id, card]));
  /*
   * The digits a row names when it names no card: a credit card account's primary card (the account holder's own; the
   * first card in use when none is marked) — several cards share the account, and a plain purchase on it records none —
   * and a wallet's phone number or a bank account's own number. A bank is not its debit card, so it gets no card's.
   * A row paid from one account and nothing else shows those digits alone (`last4`); money moving between two shows
   * each side's digits alone ("4821 → 5521"), a side without any left as its name. A row that names a card is that
   * card's alone, even one this list does not know: never another card's digits — on a two-sided row the named card's
   * go to the account it belongs to, and the other side keeps only a number that is nobody's card.
   */
  const cardsOf = new Map<string, CardRow[]>();
  for (const card of cards) if (!card.archived) cardsOf.set(card.accountId, [...(cardsOf.get(card.accountId) ?? []), card]);
  const soleCard = (accountId: string) => {
    const own = cardsOf.get(accountId) ?? [];
    if (byId.get(accountId)?.subtype !== 'credit_card') return null;
    // Several cards and none named: the account holder's own (primary), else the first in use. Only reading: nothing is recorded.
    return (own.find((card) => card.isPrimary) ?? own[0])?.last4 ?? null;
  };
  // A bank's currency pocket reads the bank account's own number, kept on the account it belongs to.
  const parentOf = (accountId: string) => byId.get(byId.get(accountId)?.parentId ?? '');
  const ownDigits = (accountId: string) => soleCard(accountId) ?? walletLast4[accountId] ?? (parentOf(accountId) && parentOf(accountId)!.subtype !== 'cash' ? (walletLast4[parentOf(accountId)!.id] ?? null) : null);
  /*
   * A currency pocket is named by its currency: a cash pocket by the currency alone ("TRY", not "Cash · TRY"), a bank's
   * by its currency with the bank account's number after it ("USD 0917"), as a row names any account with digits;
   * a bank pocket whose account has no number on record keeps its whole name.
   */
  const pocketCode = (accountId: string) => {
    const parent = parentOf(accountId);
    if (!parent) return null;
    // a bank's pocket with no number on record keeps its whole name, which is all that tells it apart
    if (parent.subtype !== 'cash' && !walletLast4[parent.id]) return null;
    return byId.get(accountId)?.currency ?? null;
  };
  const label = (accountId: string | undefined, name: string) => (accountId ? (pocketCode(accountId) ?? name) : name);
  const digitsOf = (cardId: string | null, accountIds: readonly string[]) => {
    if (cardId) return cardById.get(cardId)?.last4 ?? null;
    return accountIds.length === 1 ? ownDigits(accountIds[0]!) : null;
  };
  const sideDigits = (accountId: string, cardId: string | null) => {
    if (!cardId) return ownDigits(accountId);
    const card = cardById.get(cardId);
    return card?.accountId === accountId ? card.last4 : (walletLast4[accountId] ?? null);
  };
  // A side with digits reads them alone (a bank pocket keeps its currency first: "USD 0917"); one without keeps its name.
  const sideOf = (accountId: string | undefined, name: string, last4: string | null) =>
    last4 ? (accountId && pocketCode(accountId) ? `${label(accountId, name)} ${last4}` : last4) : label(accountId, name);
  /** One side of money moving between two accounts, as a two-sided row names it ("4821" of "4821 → 5521"). */
  const sideText = (accountId: string, name: string, cardId: string | null) => sideOf(accountId, name, sideDigits(accountId, cardId));
  /**
   * The paid-with fields of a row whose money moved through `sides`, in the order it moved (`accountIds` the distinct
   * accounts among them): one account reads its digits apart from its name (`last4`); two read each side's in the label.
   */
  const fields = (sides: readonly { id: string | undefined; name: string }[], accountIds: readonly string[], cardId: string | null): PaidWithFields => {
    const between = accountIds.length > 1;
    const digits = sides.map((side) => (between ? sideDigits(side.id ?? '', cardId) : null));
    const sidesLast4 = digits.flatMap((last4) => (last4 ? [last4] : []));
    const pocketCurrency = !between && accountIds.length === 1 ? pocketCode(accountIds[0]!) : null;
    return {
      accountIds: [...accountIds],
      accountLabel: sides.map((side, i) => sideOf(side.id, side.name, digits[i] ?? null)).join(' → '),
      last4: between ? null : digitsOf(cardId, accountIds),
      // a pocket's row keeps its currency beside its digits, where another account shows its digits alone
      ...(pocketCurrency ? { pocketCurrency } : {}),
      ...(sidesLast4.length > 0 ? { sidesLast4 } : {}),
    };
  };
  /** What paid, for a row paid from one account (and the card named, if any), as `paidWithLook` reads it. */
  const one = (accountId: string, cardId: string | null) => fields([{ id: accountId, name: byId.get(accountId)?.name ?? '' }], [accountId], cardId);
  return { digitsOf, fields, one, sideText };
}

/** How one list names what its rows were paid with (`paidWithReader`). */
export type PaidWithReader = ReturnType<typeof paidWithReader>;

export function buildRows(
  txs: readonly TransactionView[],
  drafts: readonly DraftRow[],
  accounts: readonly AccountRow[],
  cards: readonly CardRow[],
  /**
   * The digits an account shows when no card paid, by account: a digital wallet's phone number (`listWalletLast4`),
   * a bank or fund account's number (`accountNumberLast4s`). Never a card's.
   */
  walletLast4: Readonly<Record<string, string>> = {},
  /**
   * The workspace the list is read in, when it is narrowed to one: a purchase split across workspaces counts only its
   * part there. Left out (an account's history, an event's), every row is read whole.
   */
  openBookId?: string,
): ListRow[] {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const cardById = new Map(cards.map((card) => [card.id, card]));
  const reader = paidWithReader(accounts, cards, walletLast4);
  const isPerson = (id: string) => ['receivable', 'payable'].includes(byId.get(id)?.subtype ?? '');

  // A statement check's "Payments not tracked" adjustment (statement-check spec §3.6) is the card's business alone: it
  // shows in the card's statement list, never here. Known by its description and its balance-correction equity side.
  const quiet = (tx: TransactionView) =>
    tx.description.startsWith('Payments not tracked (') &&
    tx.entries.some((e) => (e.accountSystemKey ?? byId.get(e.accountId)?.systemKey) === 'balance_correction');

  const recorded = txs.filter((tx) => !quiet(tx)).map((whole): ListRow => {
    // Split across workspaces: read here as this workspace's part, its other workspaces' category lines left out — and
    // a part counted in no workspace (Not counted) with them: it is no workspace's.
    const parted = !!whole.splitBooks || hasNotCountedPart(whole);
    const splitPart =
      openBookId && parted ? whole.entries.filter((e) => (e.bookId === undefined || e.bookId === openBookId) && !isNotCountedLine(e)) : undefined;
    const tx = splitPart ? { ...whole, entries: splitPart } : whole;
    const c = classify(tx);
    // A transfer reads as one even with a fee beside it: the fee's category is in its grey line, never its title.
    // A split with a line left out of the report reads as the line that counts, naming what was left out (design A).
    const part = c.type === 'expense' && !whole.excluded ? countedPartOf(tx.entries, (id) => byId.get(id)?.name ?? '') : null;
    const categoryId = c.type === 'transfer' ? null : (part?.categoryId ?? c.categoryIds[0] ?? null);
    const card = tx.cardId ? cardById.get(tx.cardId) : undefined;
    const money = tx.entries.filter((e) => e.accountKind === 'asset' || e.accountKind === 'liability');
    const accountIds = [...new Set(money.map((e) => e.accountId))];
    // Money moving between accounts: each name's own digits after it, the names in the order the money moved. A row
    // paid from one account keeps its digits out of the label (`last4`), where the row shows them alone.
    const idByName = new Map(money.map((e) => [e.accountName, e.accountId]));
    const paid = reader.fields(
      c.moneyAccountNames.map((name) => ({ id: idByName.get(name), name })),
      accountIds,
      tx.cardId,
    );
    const type: RowType = tx.entries.some((e) => isPerson(e.accountId)) ? 'debt' : c.type;
    // Named by the two accounts the money moved between; a fee or an exchange spread beside them is not a side.
    const moved = type === 'transfer' && money.length === 2 ? [...money].sort((a, b) => a.amountMinor - b.amountMinor) : [];
    // A household placeholder side is read as the partner's item it stands for, never as its own 'cash' (`transferSideOf`).
    const reimbursed = type === 'transfer' && tx.entries.some((e) => e.accountKind === 'equity' && isReimbursementKey(e.accountSystemKey));
    const named = reimbursed ? 'Reimbursement' : moved.length === 2 ? transferName(transferSideOf(moved[0]!), transferSideOf(moved[1]!)) : null;
    // Signed, so money back on a purchase (a refund credits its category) takes away from spending rather than adding to it.
    // `counted` leaves out the lines switched to Exclude from report on their own (0096), which the day's total must not add.
    // An exchange's gain or loss is never one of its lines: it counts nowhere (owner, 17 Nov 2026).
    // Tax withheld on a coupon or a dividend (owner, 8 Dec 2026, option A) is read on the income side, taken off it — and
    // left out with it: when every income line it was withheld from is excluded, so is the tax, never a lone minus.
    const withheld = (e: TransactionEntryView) => isWithheldTaxLine(e, tx.entries);
    const incomeOff = tx.entries.filter(isTaxedIncomeLine).every((e) => e.excluded);
    const sideOf = (e: TransactionEntryView) => (withheld(e) ? 'income' : e.accountKind);
    const lineOff = (e: TransactionEntryView) => e.excluded || (withheld(e) && incomeOff);
    const baseOf = (kind: 'expense' | 'income', counted = false) =>
      (kind === 'expense' ? 1 : -1) *
        tx.entries.filter((e) => sideOf(e) === kind && !isExchangeResultKey(e.accountSystemKey) && !(counted && lineOff(e))).reduce((sum, e) => sum + e.amountBaseMinor, 0) || 0;
    // A coupon or a dividend is named after its holding, and so is a sell ("Sell · Contoh Tbk"), never after its tax.
    const traded = whole.trade ? tradeRowName(whole.trade) : null;
    return {
      kind: 'tx',
      id: tx.id,
      date: tx.occurredOn,
      description: tx.description,
      amountMinor: part?.amountMinor ?? c.amountMinor,
      currency: part?.currency ?? c.currency,
      baseMinor: type === 'expense' || type === 'income' ? baseOf(type, !!part) : 0,
      // A transfer's fee is spending all the same: the day's total counts it, as Cashflow does.
      spentMinor: type === 'expense' || type === 'debt' || c.feeMinor ? baseOf('expense', true) : 0,
      earnedMinor: type === 'income' || type === 'debt' ? baseOf('income', true) : 0,
      type,
      categoryId,
      categoryName: categoryId ? (byId.get(categoryId)?.name ?? null) : null,
      parentName: parentNameOf(categoryId, byId),
      accountIds,
      accountLabel: paid.accountLabel,
      // The accounts' whole names, for search: a pocket's row reads "TRY" but is still found by "Cash".
      accountNames: c.moneyAccountNames,
      cardId: tx.cardId,
      last4: paid.last4,
      ...(paid.pocketCurrency ? { pocketCurrency: paid.pocketCurrency } : {}),
      ...(paid.sidesLast4 ? { sidesLast4: paid.sidesLast4 } : {}),
      ...(named ? { transferName: named } : {}),
      ...(traded ? { tradeName: traded } : {}),
      ...(reimbursed ? { reimbursement: true as const } : {}),
      ...(c.feeMinor ? { feeMinor: c.feeMinor, ...(c.feeCurrency ? { feeCurrency: c.feeCurrency } : {}) } : {}),
      holderName: card?.holderName ?? null,
      deleted: tx.status === 'void',
      excluded: excludedHere(whole, openBookId),
      needs: [],
      refund: c.type === 'expense' && (part?.amountMinor ?? c.amountMinor) < 0,
      ...(part ? { leftOut: part.leftOut, moreCounted: part.more } : {}),
      moneyIn: type === 'debt' && money.filter((e) => !isPerson(e.accountId)).reduce((sum, e) => sum + e.amountBaseMinor, 0) > 0,
      needsCategory: c.categoryIds.some((id) => isUncategorisedKey(byId.get(id)?.systemKey)),
      ...(splitPart ? { splitPart } : {}),
      ...(whole.notMonthlyBill ? { notMonthly: true as const } : {}),
      tx: whole,
    };
  });

  const pending = drafts.map((draft): ListRow => {
    const card = draft.cardId ? cardById.get(draft.cardId) : undefined;
    return {
      kind: 'draft',
      id: draft.id,
      date: ISO.test(draft.occurredOn) ? draft.occurredOn : '',
      description: draft.description,
      amountMinor: draft.amountMinor > 0 ? draft.amountMinor : 0,
      currency: draft.currency,
      baseMinor: 0,
      spentMinor: 0,
      earnedMinor: 0,
      type: 'expense',
      categoryId: draft.categoryAccountId,
      categoryName: draft.categoryAccountId ? (byId.get(draft.categoryAccountId)?.name ?? null) : null,
      parentName: parentNameOf(draft.categoryAccountId, byId),
      accountIds: draft.accountId ? [draft.accountId] : [],
      accountLabel: draft.accountId ? (byId.get(draft.accountId)?.name ?? '') : '',
      cardId: draft.cardId,
      last4: reader.digitsOf(draft.cardId, draft.accountId ? [draft.accountId] : []),
      holderName: card?.holderName ?? null,
      deleted: false,
      // Nothing is excluded until it is recorded: a draft counts nothing either way.
      excluded: false,
      needs: draftNeeds(draft),
      draft,
    };
  });

  return [...pending, ...recorded];
}

function withinCategory(categoryId: string | null, wanted: string, byId: Map<string, AccountRow>): boolean {
  const seen = new Set<string>();
  for (let current = categoryId ? byId.get(categoryId) : undefined; current && !seen.has(current.id); current = current.parentId ? byId.get(current.parentId) : undefined) {
    if (current.id === wanted) return true;
    seen.add(current.id);
  }
  return false;
}

/**
 * The rows a list shows. `cashflow` is Cashflow (and its table): only money in and out (`countsInOrOut`). Left out — an
 * account's, a card's or a person's own page — every row is listed, as its statement does.
 */
export function filterRows(rows: readonly ListRow[], f: ListFilters, accounts: readonly AccountRow[], cashflow = false): ListRow[] {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  return rows.filter((row) => {
    if (cashflow && !countsInOrOut(row) && !(f.reimbursements && row.reimbursement)) return false;
    if (f.onlyDrafts && row.kind !== 'draft') return false;
    if (row.deleted && !f.showDeleted) return false;
    if (row.type === 'opening' && !f.showOpening) return false;
    // A draft with no date yet is never hidden by the month it cannot be placed in, and asking for
    // what is not recorded shows all of it, whichever month it belongs to.
    if (f.month !== 'all' && !f.onlyDrafts && row.date) {
      const period = parsePeriod(f.month, f.monthStart);
      if (period?.from && (row.date < period.from || row.date > period.to!)) return false;
    }
    if (f.type === 'expense' && row.type !== 'expense') return false;
    if (f.type === 'income' && row.type !== 'income') return false;
    if (f.cat && !withinCategory(row.categoryId, f.cat, byId)) return false;
    if (f.needsCategory && !row.needsCategory) return false;
    if (f.paid.startsWith('card:') && row.cardId !== f.paid.slice(5)) return false;
    if (f.paid.startsWith('acct:') && !row.accountIds.includes(f.paid.slice(5))) return false;
    return matchesSearch(
      // Digits are matched against `last4` alone, so a two-sided row offers each side's.
      { text: [row.description, row.tradeName, row.categoryName, row.parentName, row.accountLabel, ...(row.accountNames ?? []), row.holderName], amountMinor: row.amountMinor, last4: row.last4 ?? row.sidesLast4?.join(' ') ?? null },
      f.q,
    );
  });
}

export function sortRows(rows: readonly ListRow[], sort: Sort): ListRow[] {
  const dir = sort.dir === 'asc' ? 1 : -1;
  // An undated draft sorts as the newest thing there is, so it sits at the top where it will be seen.
  const dateOf = (row: ListRow) => row.date || '9999-12-31';
  return [...rows].sort(
    (a, b) =>
      (sort.key === 'amount' ? a.amountMinor - b.amountMinor : dateOf(a).localeCompare(dateOf(b))) * dir ||
      (a.kind === b.kind ? 0 : a.kind === 'draft' ? -1 : 1) ||
      // By date, a day reads in the order its rows were moved to by hand, whichever way the days run (the db's rule).
      (sort.key === 'date' && a.tx && b.tx
        ? compareWithinDay(a.tx, b.tx)
        : (b.tx?.createdAt ?? '').localeCompare(a.tx?.createdAt ?? '')),
  );
}

/** Consecutive rows grouped by their date, keeping the order they arrive in. */
export function groupByDay(rows: readonly ListRow[]): { date: string; rows: ListRow[] }[] {
  const days: { date: string; rows: ListRow[] }[] = [];
  for (const row of rows) {
    const last = days[days.length - 1];
    if (last && last.date === row.date) last.rows.push(row);
    else days.push({ date: row.date, rows: [row] });
  }
  return days;
}

/** A category and everything filed under it in the list, largest first. */
export interface CategoryGroup {
  /** The category's account id, or null for rows that have none: transfers, and drafts not yet filed. */
  id: string | null;
  name: string;
  rows: ListRow[];
  /** What the category came to in the workspace's own currency. Transfers and deleted rows count nothing. */
  totalMinor: number;
}

/**
 * The same rows, gathered by what they were spent on rather than when.
 *
 * Only spending and income carry a category, so transfers and unfiled drafts gather under one heading of
 * their own rather than being dropped: a list that quietly loses rows cannot be trusted to add up.
 */
export function groupByCategory(rows: readonly ListRow[]): CategoryGroup[] {
  const groups = new Map<string, CategoryGroup>();
  for (const row of rows) {
    const id = row.categoryId;
    const spending = row.type === 'expense' || row.type === 'income' || row.spentMinor + row.earnedMinor > 0;
    // A transfer is not uncategorised spending: money moved without being spent, so it keeps its own heading.
    const key = id ?? (spending ? 'uncategorised' : 'other');
    const name = row.categoryName ?? (spending ? 'Uncategorised' : 'Transfers and other');
    const group = groups.get(key) ?? { id, name, rows: [], totalMinor: 0 };
    group.rows.push(row);
    // A transfer moves money without spending it, and a deleted row was never real.
    // …and a row marked "not my spending" keeps its place in the group while adding nothing to its figure.
    if (!row.deleted && !row.excluded) group.totalMinor += row.spentMinor + row.earnedMinor;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.totalMinor - a.totalMinor || a.name.localeCompare(b.name));
}

/** A day's net in the workspace currency: income less spending, never counting drafts, deleted rows or transfers. */
/**
 * How a row's figure reads: a sign for its colour (red out, green in), a plus, and muted. A row with a person reads by
 * what it holds: a purchase split with someone is spending (its own share, red), money a person paid back is money in
 * with a plus but muted, since it is not income and adds nothing to the day, and money lent out stays plain.
 */
export function amountLook(row: ListRow, view: AmountView = 'report'): { sign: -1 | 0 | 1; plus: boolean; muted: boolean } {
  // Wholly out of the report: what counts is nothing, in grey, with no colour for which way the money went.
  if (wholeLeftOut(row, view)) return { sign: 0, plus: false, muted: true };
  // A not-monthly bill on a month's Cashflow: its whole figure, in grey, since the month does not count it.
  if (row.notMonthlyOut && view === 'report') return { sign: 0, plus: false, muted: true };
  if (row.refund) return { sign: 1, plus: true, muted: false };
  if (row.type === 'expense') return { sign: -1, plus: false, muted: false };
  if (row.type === 'income') return { sign: 1, plus: false, muted: false };
  if (row.type === 'debt' && row.spentMinor > 0) return { sign: -1, plus: false, muted: false };
  if (row.type === 'debt' && row.earnedMinor > 0) return { sign: 1, plus: false, muted: false };
  if (row.moneyIn) return { sign: 0, plus: true, muted: true };
  // A sell is a move (owner, 8 Dec 2026), money that came back from a holding: a plus, in no colour, as no income — only
  // when some did come back; costs above what it sold for, or exactly it, leave it unsigned.
  if (row.type === 'transfer' && row.tx && sellCashMinor(row.tx) > 0) return { sign: 0, plus: true, muted: false };
  return { sign: 0, plus: false, muted: false };
}

/**
 * Whether a row names what paid (its accounts, or a card's digits). Not a purchase another member paid for, posted here
 * against their placeholder (`otherPaid`), which is never named; a transfer between partners is, both sides — its
 * placeholder reads as the partner ("BCA → Dewi"), as its edit form's To does. Nothing to name, nothing shown.
 */
export function showsPaidWith(row: Pick<ListRow, 'type' | 'accountLabel' | 'last4'>, otherPaid: boolean): boolean {
  return (!otherPaid || row.type === 'transfer') && !!(row.accountLabel || row.last4);
}

/**
 * A transfer's note on its grey line, or '' when it only repeats the row's title: the note "Credit card payment" under
 * the title Credit card payment, or the default note "Transfer" under any transfer's. A different note still shows.
 * Anything but a transfer keeps its note as it is.
 */
export function transferNote(row: Pick<ListRow, 'type' | 'transferName' | 'description'>): string {
  if (row.type !== 'transfer') return row.description;
  // in any case: "credit card payment" typed by hand repeats the title as much as the card's own note does
  const note = row.description.trim().toLowerCase();
  return note === (row.transferName ?? 'Transfer').toLowerCase() || note === 'transfer' ? '' : row.description;
}

/**
 * How a row names what paid, on its second line. A card whose last four digits are known is those digits alone —
 * "4417" says which card more surely than a long account name, and leaves the line room for the note. Money moving
 * between two accounts keeps both names, each side's digits already after it ("BCA Tahapan → GoPay 5521").
 */
export function paidWithLook(row: Pick<ListRow, 'accountLabel' | 'accountIds' | 'last4' | 'pocketCurrency'>): { name: string; last4: string | null } {
  if (row.last4 && row.accountIds.length <= 1) return { name: row.pocketCurrency ?? '', last4: row.last4 };
  return { name: row.accountLabel, last4: row.last4 };
}

/** One piece of the line under a row's amount: a transfer's fee, what it cost in the currency it was charged in, or the points it earned. */
export interface AmountExtraPart {
  text: string;
  /** Read aloud in place of the text, where the glyph alone says too little. */
  label?: string;
  /** `foreign` reads muted — the fee too; points read green when earned and red when taken back. */
  tone: 'foreign' | 'earned' | 'lost';
}

/**
 * A row wholly excluded from the report, read as a split whose every line is left out: what counts is nothing, and the
 * whole sum is what is left out. A deleted row keeps its own look (faded and struck through, its amount as it was).
 */
export function wholeLeftOut(row: { excluded?: boolean; deleted?: boolean; type?: RowType }, view: AmountView = 'report'): boolean {
  // Only what a report adds up can be left out of it: a transfer, a debt or an opening balance never is, and reads as a
  // plain row. A balance list shows what moved the account, which an exclusion never changes.
  return view === 'report' && !!row.excluded && !row.deleted && (row.type === 'expense' || row.type === 'income');
}

/** What a row leaves out of the report, read under its amount: a partly excluded split's lines, or the whole of an excluded row. */
function leftOutOf(row: {
  leftOut?: ListRow['leftOut'];
  excluded?: boolean;
  deleted?: boolean;
  type?: RowType;
  amountMinor?: number;
  view?: AmountView;
}): { amountMinor: number } | undefined {
  if (row.leftOut) return row.leftOut;
  return wholeLeftOut(row, row.view) && row.amountMinor !== undefined ? { amountMinor: row.amountMinor } : undefined;
}

/**
 * The one line under a row's amount: a transfer's fee first ("+ Rp 10.000", muted, the figure above it being what
 * landed), then the foreign amount, then the points ("¥1.850 · +38 pts"), each alone when only it applies, and
 * nothing when none does. The foreign amount and the points used to stack as lines of their own, which made a
 * foreign purchase on a card that earns three lines tall.
 */
export function amountExtraParts(
  tx: Pick<TransactionView, 'originalCurrency' | 'originalAmountMinor'>,
  points: PurchasePoints | undefined,
  fee?: Pick<ListRow, 'feeMinor' | 'currency'> & {
    feeCurrency?: string | undefined;
    leftOut?: ListRow['leftOut'];
    /** The row's own: a wholly excluded row reads its whole amount as left out (`wholeLeftOut`). */
    excluded?: boolean;
    deleted?: boolean;
    type?: RowType;
    amountMinor?: number;
    /** The list the row is in: a balance list never reads a row as left out. */
    view?: AmountView;
  },
): AmountExtraPart[] {
  const parts: AmountExtraPart[] = [];
  const off = fee ? leftOutOf(fee) : undefined;
  // A split with lines left out of the report — or a row with all of it left out: their sum, in the muted figure a
  // transfer's fee is, so the row stays as tall.
  if (off) {
    // Always the size of what was left out: money back excluded reads "⊘ Rp 64.000", never with a minus.
    const sum = formatMinor(Math.abs(off.amountMinor), fee!.currency);
    parts.push({ text: `⊘ ${sum}`, label: `Excluded from report, ${sum}`, tone: 'foreign' });
  }
  // A fee reads as ⊘ does: its mark, a space, the figure ("+ Rp 2.500"); the word is said aloud, never drawn.
  if (fee?.feeMinor) {
    const sum = formatMinor(fee.feeMinor, fee.feeCurrency ?? fee.currency);
    parts.push({ text: `+ ${sum}`, label: `Fee, ${sum}`, tone: 'foreign' });
  }
  // The foreign figure is the whole charge: beside a counted part alone it would disagree with the row.
  if (tx.originalCurrency && tx.originalAmountMinor !== null && !off) parts.push({ text: formatMinor(tx.originalAmountMinor, tx.originalCurrency), tone: 'foreign' });
  if (points) {
    const mark = points.points < 0 ? '−' : points.approximate ? '≈ ' : '+';
    parts.push({ text: `${mark}${formatPoints(Math.abs(points.points))} ${points.unit}`, tone: points.points < 0 ? 'lost' : 'earned' });
  }
  return parts;
}

export function dayTotal(rows: readonly ListRow[]): number {
  const counted = (row: ListRow) => row.kind === 'tx' && !row.deleted && !row.excluded;
  return dayNet(
    rows.flatMap((row) => [
      { kind: 'income' as const, amountMinor: row.earnedMinor, counted: counted(row) },
      { kind: 'expense' as const, amountMinor: row.spentMinor, counted: counted(row) },
    ]),
  );
}

export function totals(rows: readonly ListRow[]): { count: number; spentMinor: number; incomeMinor: number } {
  const counted = rows.filter((row) => row.kind === 'tx' && !row.deleted && !row.excluded);
  return {
    count: counted.length,
    spentMinor: counted.reduce((sum, row) => sum + row.spentMinor, 0),
    incomeMinor: counted.reduce((sum, row) => sum + row.earnedMinor, 0),
  };
}


/**
 * Cashflow's history leaves out what belongs to an event: event spending is reached from the Events page, and the ring
 * does not count it either. Unless the workspace counts events in its caps — then the ring does, and so the list does.
 */
export function outsideEvents<T extends { eventId?: string | null }>(txs: readonly T[], keepEvents: boolean): T[] {
  return keepEvents ? [...txs] : txs.filter((tx) => !tx.eventId);
}

/**
 * The accounts Paid with offers: those with a transaction somewhere (`used`), and the one the filter is on now, even
 * when it has none, so the filter that is on can always be seen and taken off.
 */
export function accountsWithTransactions<T extends { id: string }>(accounts: readonly T[], used: ReadonlySet<string>, keepId?: string): T[] {
  return accounts.filter((account) => used.has(account.id) || account.id === keepId);
}

/**
 * Whether a row leaves one of these accounts' balance as it was: its balancing pair keeps that account still (dated
 * before the account's start day — a past purchase, a coupon or a dividend, a side of a transfer). An account's own
 * list draws it with a small ✓ and a grey figure (owner, 8 Dec 2026). Never for a row seen from another account.
 */
export function keptHere(row: { tx?: { past?: boolean; pastAccountIds?: readonly string[] } | null }, accountIds: readonly string[] | undefined): boolean {
  if (!accountIds || accountIds.length === 0 || !row.tx?.past) return false;
  return (row.tx.pastAccountIds ?? []).some((id) => accountIds.includes(id));
}
