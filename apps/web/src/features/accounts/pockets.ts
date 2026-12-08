import { CASH_ITEMS, CURRENCIES, currencyInfo, evaluateExact, exchangeCost, type ExchangeCost, formatMinor, groupTypedAmount, impliedRate, isoDate, minorToMajorString, parseMajor, type RoundDirection, sumToBase } from '@expanses/core';
import { type AccountRow, type SetAsideChoice, SPENDABLE_SUBTYPES, pocketParentIds, spendingSwitchOn } from '@expanses/db';
import { typedNameOf } from '../../lib/account-name';
import { keptForSpending } from '../../lib/account-types';
import { transferRateParts } from '../../lib/withdrawal-rate';
import { amountFields, emptyForm, type FormDraft, type MoneyFieldSpec, receivedField } from '../transactions/tx-form';

type Rates = Readonly<Record<string, number>>;

/**
 * An account's open pockets, in the order they were added: sort_order, then id. Not id alone — pockets opened
 * together share a millisecond, and uuidv7 here has no counter to order them within it.
 */
export const pocketsOf = (parentId: string, accounts: readonly AccountRow[]): AccountRow[] =>
  accounts
    .filter((a) => a.parentId === parentId && a.kind === 'asset' && a.archivedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The parent's figure: its pockets added up in the base currency, or none, naming what is missing. */
export function parentTotal(pockets: readonly AccountRow[], balances: Readonly<Record<string, number>>, baseCurrency: string, ratesToBase: Rates) {
  return sumToBase({ amounts: pockets.map((p) => ({ minor: balances[p.id] ?? 0, currency: p.currency! })), baseCurrency, ratesToBase });
}

export interface PocketDraft {
  currency: string;
  balance: string;
  rate: string;
}

/**
 * Each opening balance read by `parseMajor` in its own pocket's currency — the reader the account forms use. How
 * many pockets and whether one repeats is the repository's rule (`openPocketedAccount`), not restated here.
 */
export function readPockets(rows: readonly PocketDraft[]): { currency: string; openingBalanceMinor: number; typedRate: string }[] {
  return rows.map((row) => ({ currency: row.currency, openingBalanceMinor: row.balance.trim() ? parseMajor(row.balance, row.currency) : 0, typedRate: row.rate }));
}

/**
 * Pocket `index` given `currency`. When another pocket already holds it the two rows swap places, each keeping its
 * own balance and rate, so a balance is never re-read at another currency's scale and no currency is listed twice.
 * Otherwise the row takes the currency and keeps its balance text, re-read in the new currency when saved (spec §5),
 * and loses its rate, which was per 1 unit of the old currency.
 */
export function choosePocketCurrency(rows: readonly PocketDraft[], index: number, currency: string): PocketDraft[] {
  const other = rows.findIndex((row, j) => j !== index && row.currency === currency);
  // A typed rate is per 1 unit of the old currency, so it is dropped; the balance text stays, re-read when saved.
  if (other === -1) return rows.map((row, j) => (j === index ? { ...row, currency, rate: '' } : row));
  return rows.map((row, j) => (j === index ? rows[other]! : j === other ? rows[index]! : row));
}

export const nextPocketCurrency = (rows: readonly PocketDraft[]): string => CURRENCIES.find((c) => !rows.some((row) => row.currency === c.code))?.code ?? CURRENCIES[0]!.code;

/** An ordinary transfer draft: the Move screen saves through `formToPost` like the Transfer tab. */
export const moveDraft = (bookId: string, from: AccountRow, to: AccountRow, today: string = isoDate()): FormDraft => ({
  ...emptyForm(bookId, today),
  mode: 'transfer',
  moneyId: from.id,
  toId: to.id,
});

/**
 * A new From or To. Both figures, and any rate typed for the old pair, were for the old pockets, so all are cleared; choosing the pocket
 * already on the other side swaps the two rather than moving money into itself.
 */
export function withPockets(draft: FormDraft, patch: { moneyId?: string; toId?: string }): FormDraft {
  let moneyId = patch.moneyId ?? draft.moneyId;
  let toId = patch.toId ?? draft.toId;
  if (moneyId === toId) {
    if (patch.moneyId !== undefined) toId = draft.moneyId;
    else moneyId = draft.toId;
  }
  return { ...draft, moneyId, toId, amount: '', toAmount: '', manualRate: '' };
}

/**
 * ⇅ between the boxes: the pocket money leaves and the one it arrives in change places. The figure typed on the From
 * side stays as typed; the arrives figure and a manual rate belonged to the old pair, so they are cleared.
 */
export function swapPockets(draft: FormDraft): FormDraft {
  return { ...draft, moneyId: draft.toId, toId: draft.moneyId, toAmount: '', manualRate: '' };
}

export interface MoveView {
  leaves: MoneyFieldSpec;
  arrives: MoneyFieldSpec | null;
  bankRate: number | null;
  cost: ExchangeCost | null;
  /** The Rate row's value: "Rp 20.700 per GBP" as the receipt writes it, or "1 USD = 1,276 SGD" with no base side. */
  rateText: string;
}

/**
 * Which way cents typed on a Move figure in a whole-unit currency (IDR, JPY, KRW: by exponent) are rounded to the whole
 * figure that posts (owner, 8 Dec 2026, option A): money leaving From rounds up, money arriving in To rounds down. A
 * currency with cents of its own takes them as it always did.
 */
export const MOVE_ROUNDING = { amount: 'up', toAmount: 'down' } as const satisfies Record<'amount' | 'toAmount', RoundDirection>;

/** A Move figure as the whole minor units it posts: cents on a whole-unit currency rounded `direction`; null unreadable. */
export const moveMinor = (value: string, currency: string, direction: RoundDirection): number | null => evaluateExact(value, currency, { fractional: direction })?.minor ?? null;

/**
 * The grey line under a Move figure typed with cents in a whole-unit currency: "Posts ₩86.956", the whole figure the
 * ledger keeps. Null when there are no cents to round (a whole figure, or a currency with cents of its own).
 */
export function movePostsNote(value: string, currency: string, direction: RoundDirection): string | null {
  const read = evaluateExact(value, currency, { fractional: direction });
  return read && read.exactHundredths !== null ? `Posts ${formatMinor(read.minor, currency)}` : null;
}

/**
 * The draft as it posts: each figure typed with cents in a whole-unit currency rounded to whole units (`MOVE_ROUNDING`),
 * so the Transfer tab's own reading (`formToPost`) takes it as a whole figure. Nothing else changes; a figure that
 * cannot be read is left as typed, for that reading to refuse in its own words.
 */
export function wholeMove(draft: FormDraft, accounts: readonly AccountRow[], baseCurrency: string): FormDraft {
  const leaves = amountFields(draft, accounts, baseCurrency).amount;
  const arrives = receivedField(draft, accounts);
  const whole = (value: string, currency: string, direction: RoundDirection) => {
    const minor = moveMinor(value, currency, direction);
    return minor === null ? value : minorToMajorString(minor, currency);
  };
  return {
    ...draft,
    amount: whole(draft.amount, leaves.currency, MOVE_ROUNDING.amount),
    ...(arrives ? { toAmount: whole(draft.toAmount, arrives.currency, MOVE_ROUNDING.toAmount) } : {}),
  };
}

/**
 * What the Move screen draws — every figure from the kit's own field records. The rate is read from the whole figures
 * that post (`MOVE_ROUNDING`), so the screen says what the ledger keeps.
 */
export function moveView(draft: FormDraft, accounts: readonly AccountRow[], baseCurrency: string, ratesToBase: Rates): MoveView {
  const leaves = amountFields(draft, accounts, baseCurrency).amount;
  const arrives = receivedField(draft, accounts);
  const out = moveMinor(leaves.value, leaves.currency, MOVE_ROUNDING.amount);
  const into = arrives ? moveMinor(arrives.value, arrives.currency, MOVE_ROUNDING.toAmount) : null;
  if (!arrives || out === null || into === null) return { leaves, arrives, bankRate: null, cost: null, rateText: '—' };
  const legs = { fromMinor: out, fromCurrency: leaves.currency, toMinor: into, toCurrency: arrives.currency };
  const bankRate = impliedRate(legs);
  // The receipt's own words when one side is the base (owner, 17 Nov 2026), so the screen and the receipt read alike.
  const rateText = transferRateParts({ ...legs, baseCurrency, ratesToBase })?.rate ?? bankRateText(bankRate, leaves.currency, arrives.currency);
  return { leaves, arrives, bankRate, cost: exchangeCost({ ...legs, baseCurrency, ratesToBase }), rateText };
}

/**
 * The bank's rate between two currencies, neither of them the base: "1 USD = 1,276 SGD". At most four decimals with
 * the trailing noughts dropped; under one, four significant figures instead, so a small rate is never written as 0.
 */
export const bankRateText = (rate: number | null, from: string, to: string, locale = 'id-ID') =>
  rate === null
    ? '—'
    : `1 ${from} = ${rate.toLocaleString(locale, rate >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 4 })} ${to}`;

/** The plain figure a Move field's draft holds: digits, and a dot for the decimal mark — "1000.5", "100.", "". */
const PLAIN_FIGURE = /^(\d*)(?:\.(\d*))?$/;

/**
 * A Move figure as its field shows it: the draft's plain "1000.50" grouped as the app writes money, "1.000,50". A
 * decimal mark typed with nothing after it yet stays on screen ("100,"). Anything else is shown as it is.
 */
export function figureFace(value: string, _currency: string): string {
  const plain = PLAIN_FIGURE.exec(value);
  if (!plain) return value;
  const [, whole = '', cents] = plain;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return cents === undefined ? grouped : `${grouped || '0'},${cents}`;
}

/** What an empty Move field shows in light grey: nothing typed yet, as the field would write it — "0,00", or "0" for a currency with no cents. */
export function figurePlaceholder(currency: string): string {
  const { exponent } = currencyInfo(currency);
  return exponent > 0 ? `0,${'0'.repeat(exponent)}` : '0';
}

/**
 * What a Move field's typing means, back in the draft's plain form, so the save reads it exactly as before. The field
 * keeps the one rule every amount field keeps (`groupTypedAmount`): its dots are its own, and a dot typed by hand is
 * the field's own where there are no cents and the decimal point where there are, a comma is the decimal mark, and a
 * paste (`pasted`, from the input event) is read whole by `parseMajor`; any other change is read in the field's marks.
 */
export function figureFromTyped(raw: string, currency: string, previous?: string, pasted = false): string {
  return groupTypedAmount(raw, currency, previous, undefined, pasted).replace(/\./g, '').replace(',', '.');
}

/** "1 pocket", "3 pockets". */
export const pocketCount = (n: number) => `${n} ${n === 1 ? 'pocket' : 'pockets'}`;

/**
 * What Move between pockets posts: the Transfer tab's posting as it is, with the start day rule the Transfer tab's save
 * asks for (`beforeStart`; owner, 8 Dec 2026) — a pocket dated before its own start day keeps its balance, in any pair of
 * currencies, and an edit through the Transfer form later decides it the same way.
 */
export function pocketMoveInput<T extends object>(input: T, extra: { ratesToBase: Record<string, number>; setAside?: SetAsideChoice | null }): T & { ratesToBase: Record<string, number>; setAside?: SetAsideChoice | null; beforeStart: true } {
  return { ...input, ...extra, beforeStart: true };
}

export const moveDescription = (parent: AccountRow, from: AccountRow, to: AccountRow) => `${typedNameOf(parent)}: ${from.currency} → ${to.currency}`;

export const currencyName = (code: string) => currencyInfo(code).name;

const MONEY_KINDS = new Set<string>(CASH_ITEMS.map((item) => item.id));

/**
 * The kinds of money that can be spent straight out of the account — what the ledger calls spendable, and the same
 * set the picker behind "Paid with" offers. A time deposit is deliberately not one: it holds money it cannot be
 * paid from, and the money leaves by a transfer when it matures. Nor is a broker's cash: an RDN cannot be spent
 * from, so a transaction paid with it would be a transaction the bank would refuse.
 */
export const SPENDABLE_KINDS = new Set<string>(SPENDABLE_SUBTYPES);

/**
 * The accounts Wallet reads: `accounts` less every account switched off "For spending" (0086), every pocket under one
 * that is, and every pocket switched off by itself (`spendingSwitchOn`: a pocket counts when it and its account both
 * do). An account with pockets whose open pockets are all switched off leaves too, as an account switched off does:
 * it holds nothing left to spend, so it is no card in Wallet. Everything that is not a money account passes through
 * untouched: a card, a loan, a category are not what the switch is about, and the callers that want them still find
 * them.
 */
export function spendingBook(accounts: readonly AccountRow[]): AccountRow[] {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const switchedOn = accounts.filter((a) => a.kind !== 'asset' || spendingSwitchOn(a, a.parentId === null ? null : byId.get(a.parentId)));
  const parents = pocketParentIds(accounts);
  return switchedOn.filter((a) => !parents.has(a.id) || pocketsOf(a.id, accounts).length === 0 || pocketsOf(a.id, switchedOn).length > 0);
}

/**
 * Whether money is for spending as Wallet reads it, to show on its "For spending" switch: `keptForSpending`, and for
 * an account with pockets, at least one open pocket kept for spending too. An account whose pockets are all switched
 * off has left Wallet as one switched off has (`spendingBook`), so its own switch reads off — and switching it on
 * puts every pocket back (`setAccountForSpending`).
 *
 * Read from the rows, never written: the account's own switch stays as stored, so a pocket can still tell an account
 * kept as savings (its switch cannot be changed) from one whose pockets are merely all off (each can be switched on).
 */
export function spendsFrom(account: AccountRow, accounts: readonly AccountRow[]): boolean {
  return keptForSpending(account) && spendingBook(accounts).some((row) => row.id === account.id);
}

/** An account's open pockets that are kept for spending: the ones its card in Wallet and the Balance box count. */
export const spendingPocketsOf = (parentId: string, accounts: readonly AccountRow[]): AccountRow[] => pocketsOf(parentId, spendingBook(accounts));

/** One side of the arithmetic below: a figure in the base currency, or the rate it is missing. */
interface BaseTotal {
  totalMinor: number | null;
  missing: readonly string[];
}

/** What is left to spend, and the three parts it is read from, so a screen can show its own arithmetic. */
export interface FreeToSpend {
  /** Money that can be moved, before anything is promised or due. */
  spendableMinor: number | null;
  /** What goals have claimed of it. */
  setAsideMinor: number | null;
  /** What the debts ask before the month is out: a card's billed bill, a loan's next instalment. */
  dueMinor: number | null;
  /** Spendable, less what is set aside, less what is due — null when a rate is missing, never a partial sum. */
  freeMinor: number | null;
  /** The currencies no rate could be found for, named once. */
  missing: string[];
}

/**
 * What is left to spend: the money that can be moved, less what is promised to goals, less what each debt asks for
 * before the month is out.
 *
 * Two things are deliberately not in it: money that cannot be moved — a deposit until it matures — and the long part
 * of a debt, which is a balance-sheet fact rather than a claim on this month. What `due` holds is what the debts ask
 * of you: each loan's instalment, each card's whole balance (billed or not, because that money is already spent), and
 * what you owe people.
 *
 * One rate short and there is no figure: the missing currency is named instead, as every other total in the app
 * does. Adding up the rest and calling it free to spend would be the one answer that is certainly wrong.
 */
export function freeToSpend(spendable: BaseTotal, setAside: BaseTotal, due: BaseTotal): FreeToSpend {
  const missing = [...new Set([...spendable.missing, ...setAside.missing, ...due.missing])].sort();
  const left = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
  return {
    spendableMinor: spendable.totalMinor,
    setAsideMinor: setAside.totalMinor,
    dueMinor: due.totalMinor,
    freeMinor: missing.length > 0 ? null : left(left(spendable.totalMinor, setAside.totalMinor), due.totalMinor),
    missing,
  };
}

/** What one account holds for spending, once the goals that claimed part of it have had their share. */
export interface AccountFree {
  /** Balance less what is promised of it. Null when a rate is missing — never a partial subtraction. */
  freeMinor: number | null;
  /** What it holds: the figure its row drew before. */
  balanceMinor: number | null;
  /** What goals have claimed of this account, and of the pockets under it. */
  setAsideMinor: number | null;
  /** The currency both figures are in: the account's own, or the base for a pocket parent. */
  currency: string;
}

/**
 * Free to spend on one account: what it holds, less what goals have claimed of it.
 *
 * A plain account is read in its own currency and needs no rate at all — its balance and its promises are already in
 * the same money. A pocket parent adds its pockets up, as its row already does, so it reads in the base currency and
 * needs one for every currency under it; a rate missing gives a null free figure rather than a partial one, and the
 * row goes on drawing the ≈ total it drew before.
 */
export function freeOn(
  account: AccountRow,
  pockets: readonly AccountRow[],
  balances: Readonly<Record<string, number>>,
  setAside: Readonly<Record<string, { setAsideMinor: number }>>,
  baseCurrency: string,
  ratesToBase: Rates,
): AccountFree {
  const promised = (id: string) => setAside[id]?.setAsideMinor ?? 0;
  if (pockets.length === 0) {
    const balanceMinor = balances[account.id] ?? 0;
    const setAsideMinor = promised(account.id);
    return { freeMinor: balanceMinor - setAsideMinor, balanceMinor, setAsideMinor, currency: account.currency ?? baseCurrency };
  }
  const holds = sumToBase({ amounts: pockets.map((pocket) => ({ minor: balances[pocket.id] ?? 0, currency: pocket.currency ?? baseCurrency })), baseCurrency, ratesToBase });
  const claimed = sumToBase({ amounts: [account, ...pockets].map((row) => ({ minor: promised(row.id), currency: row.currency ?? baseCurrency })), baseCurrency, ratesToBase });
  return {
    freeMinor: holds.totalMinor === null || claimed.totalMinor === null ? null : holds.totalMinor - claimed.totalMinor,
    balanceMinor: holds.totalMinor,
    setAsideMinor: claimed.totalMinor,
    currency: baseCurrency,
  };
}

/**
 * The Money tile: every money account and every pocket in the base currency, or no figure with the missing rate
 * named. An account with pockets is one account; its pockets are the amounts. Holdings and debts are not money here.
 *
 * `kinds` lets a caller ask the same question over a narrower set of money: the Accounts page reads its *spending*
 * money with `SPENDABLE_KINDS`, which leaves out the deposits it cannot spend from.
 */
export function moneySummary(accounts: readonly AccountRow[], balances: Readonly<Record<string, number>>, baseCurrency: string, ratesToBase: Rates, kinds: ReadonlySet<string> = MONEY_KINDS) {
  const parents = pocketParentIds(accounts);
  const tops = accounts.filter((a) => a.kind === 'asset' && a.archivedAt === null && a.parentId === null && kinds.has(a.subtype));
  const held = tops.flatMap((a) => (parents.has(a.id) ? pocketsOf(a.id, accounts) : [a]));
  const amounts = held.map((a) => ({ minor: balances[a.id] ?? 0, currency: a.currency! }));
  /* Whether any of it came from another currency: money held only in the base currency adds up exactly, and the
   * screen above should not question a figure that no rate touched. */
  const converted = amounts.some((amount) => amount.currency !== baseCurrency);
  return { ...sumToBase({ amounts, baseCurrency, ratesToBase }), accounts: tops.length, currencies: new Set(amounts.map((a) => a.currency)).size, converted };
}

/**
 * The round buttons on the page of an account with pockets, in order. Cash and a wallet lead with Record (the Add
 * screen; Expense, Income and Transfer are tabs in it); Move needs two pockets to move between; Withdraw is cash's and
 * Top up a wallet's; Adjust ends the row. A bank or saving account has no Withdraw or Top up, so it keeps the four
 * it had before pockets in place of Record: Spend and Receive, then Move, then Adjust. A broker's cash (`fund`) has
 * Top up, Withdraw, Adjust and Broker, as without pockets.
 */
export function parentActionKeys(subtype: string, pocketCount: number): ('record' | 'spend' | 'receive' | 'move' | 'withdraw' | 'top-up' | 'adjust' | 'broker')[] {
  // A broker's cash keeps a plain broker cash account's four, pockets or not (owner, 8 Dec 2026): money goes in and
  // out by Top up and Withdraw, Adjust asks which pocket, and Broker opens the broker's page. No Move: four buttons.
  if (subtype === 'fund') return ['top-up', 'withdraw', 'adjust', 'broker'];
  const move = pocketCount >= 2 ? (['move'] as const) : [];
  if (subtype === 'cash') return ['record', ...move, 'withdraw', 'adjust'];
  if (subtype === 'ewallet' || subtype === 'emoney') return ['record', ...move, 'top-up', 'adjust'];
  return ['spend', 'receive', ...move, 'adjust'];
}
