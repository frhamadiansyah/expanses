import {
  addMonths,
  reservedRefusal,
  AMOUNT_MONTH_GAPS,
  type AmountFrequency,
  amountAverageMinor,
  amountMonthMinor,
  amountOfLegacy,
  BILL_DAY_KEY,
  BUDGET_FREQUENCIES,
  type BudgetAmount,
  type BudgetFrequency,
  type BudgetPeriod,
  type BudgetRepeat,
  type BudgetShare,
  type EverySide,
  isCardCashbackKey,
  type LegacyBudget,
  legacyOf,
  sameLegacy,
  isCountedRepeat,
  isUncategorisedKey,
  isoDate,
  isWeeksEvery,
  monthPeriod,
  periodMonthOf,
  resolveCaps,
  shareOfMinor,
  uuidv7,
} from '@expanses/core';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db, Tx } from '../database';
import { accounts } from '../schema';
import { budgetAmounts, budgetOverrides, budgets, budgetShares } from '../schema-budget';
import { budgetFrequencies } from '../schema-health';
import { bookOfCategory, hasBooks } from './books';
import { listBudgetFundMoves, moveBudgetFundsBeforeRemoving, moveFundsBeforeRemoving } from './budget-fund-moves';
import { movedFundHistoryOn, movedFundMonths, movedUntilOf } from './moved-fund-history';
import { budgetRepeatColumnsExist, healthTablesExist } from './health-tables';
import { weeklyBillDatesIn, type WeeklyBillDates } from './expense-templates';
import { monthStartFor } from './month-start';
import { phonesBehindBudgetRepeat } from '../sync/weekly-bills';
import { budgetAmountsExist, budgetSharesExist } from './share-tables';
import { budgetTakeHome } from './budget-settings';
import { bookMoneyFor } from './book-currency';
import { withCapture } from '../sync/capture';
import { archiveSinkingFund, awaitingBudgetFunds, markAdopted, moveSinkingFund } from './sinking-funds';
import { billFundsInMoney, sinkingFundOf, sinkingFundViews } from './sinking-views';
import { phonesBehindBudgetFunds, phonesBehindOf } from '../sync/weekly-bills';
import { amountSidesOf, writeAmountSideTx } from './every-side';
import { EVERY_SIDE_MIN_APP_VERSION } from '../sync/events/version';
import { isPrivateFundAccount } from '../sync/private-fund';
import { budgetAmountCopiedFrom, type BudgetAmountFund, type BudgetFundRead, type FundPins, fundFactsOf, fundSpendingReader, pinsBefore, pinsText, readBudgetFund, type StoredFund, storedBudgetFunds, writeBudgetFundTx } from './budget-funds';

export class BudgetError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** The category the refusal is about, when several were being saved at once. */
    readonly categoryAccountId?: string,
  ) {
    super(message);
    this.name = 'BudgetError';
  }
}

export interface SaveBudgetInput {
  categoryAccountId: string;
  /** The amount as typed, in the unit `frequency` names. Monthly when no unit is given. */
  amountMinor: number;
  frequency?: BudgetFrequency;
  /** A week's gap in weeks, 1 to 8 (Budget C); none, or 1, is every week. Only a week takes one. */
  everyWeeks?: number | null;
  /** YYYY-MM-DD: the day every few weeks (2 or more) is counted from. Required then, and only then. */
  startsOn?: string | null;
  /** Set as a % of take-home or of its parent: `amountMinor` is then the share resolved now, which amount_minor keeps. */
  share?: BudgetShare | null;
}

/** One amount of a budget as the sheet saves it (0138): its figure and its own repeat. */
export interface BudgetAmountInput {
  /** The amount's id when an amount already stored is edited; a new one gets its own. */
  id?: string;
  /** As typed, in the unit `frequency` names; for a %, the share resolved now. */
  amountMinor: number;
  frequency: AmountFrequency;
  /** Weeks apart for a week (1 to 8; none is every week), months apart for every few months (2, 3, 6 or 12). */
  every?: number | null;
  /** YYYY-MM-DD: the day every 2 weeks or more is counted from. Required then, and only then. */
  startsOn?: string | null;
  /** YYYY-MM: the first month every few months is due in. Required for every few months. */
  startsIn?: string | null;
  /** Set as a % of take-home or of its parent: a month's figure. */
  share?: BudgetShare | null;
  /** The bill its amount and repeat were copied from, for the sheet's note; never a link. */
  copiedFromTemplateId?: string | null;
  /**
   * P4 (0151): every few months picked as "every N months" — the Monthly budget's — is 'monthly'; "N times a year" is
   * null. Absent: as stored (a new amount: null). Only every few months keeps one.
   */
  side?: EverySide | null;
  /**
   * Its sinking fund (0140): the account part of the money is marked in each month. Only an amount every few months with
   * a Starts in takes one. Null: none. Absent: as stored (a new amount has none). `openingMinor` is Already saved (owner,
   * 3 Dec 2026): money in the account reserved for it from the day it is saved, never counted in a month's budget, and
   * no more than the amount. Absent: as stored (a new fund: nothing, or what the bill it was copied from had saved).
   */
  fund?: { accountId: string; openingMinor?: number } | null;
}

/** A whole budget as a list of amounts, each with its own repeat (0138). */
export interface SaveBudgetAmountsInput {
  categoryAccountId: string;
  amounts: readonly BudgetAmountInput[];
}

/** One stored amount of a budget, in the order the sheet lists them. */
export interface BudgetAmountRow extends BudgetAmount {
  id: string;
  copiedFromTemplateId: string | null;
  /**
   * What it comes to in the month listed: due or not, counted by days or weeks, a % resolved. With a sinking fund that has
   * begun, the month's mark (the budget is monthly then).
   */
  monthMinor: number;
  /** Its running sinking fund as stored (0140), or null. */
  fund: BudgetAmountFund | null;
  /** The months its fund marked, kept as they were when the fund or the amount last changed (Way 2). */
  fundPins: FundPins;
  /** That fund as the month listed reads it; null with no fund. */
  fundRead: BudgetFundRead | null;
  /**
   * Copied from a bill saving up in its own sinking fund, or its own fund moved to one (4A): set aside with that bill, on
   * one page only (review, 4 Dec 2026).
   */
  billFund?: boolean;
  /** With `billFund`: the bill it follows. */
  fundBillId?: string;
}

export interface SetOverrideInput {
  categoryAccountId: string;
  month: string;
  amountMinor: number;
}

export interface BudgetRow {
  id: string;
  categoryAccountId: string;
  /**
   * What the plan says for this month — for a %, resolved against this month's take-home or parent; for a day or a week,
   * the amount as typed × the times it comes up in this month (Budget C).
   */
  planMinor: number;
  /** What this month asks for: the override when there is one, otherwise the plan. */
  amountMinor: number;
  overridden: boolean;
  /** The unit the plan was typed in, and the amount as typed. Monthly, and the plan itself, when set monthly. */
  frequency: BudgetFrequency;
  amountAsSetMinor: number;
  /** A week's gap in weeks: 1 for every week, null for any other unit. */
  everyWeeks: number | null;
  /** YYYY-MM-DD: the day every few weeks is counted from; null unless it is every 2 weeks or more. */
  startsOn: string | null;
  /** Set as a % of take-home or of its parent; null for an amount. */
  share: BudgetShare | null;
  /**
   * Its amounts, each with its own repeat (0138), in the sheet's order. A budget of one amount reads exactly as before:
   * `frequency`, `amountAsSetMinor`, `everyWeeks`, `startsOn` and `share` above are what the columns before hold for it
   * (core `legacyOf`) — for several amounts, one monthly figure, their average month.
   */
  amounts: BudgetAmountRow[];
  /**
   * Its average month, the Plan tab's figure: each amount's own average, a % as resolved this month. An amount with a
   * sinking fund adds its month's mark (or its first one, before it begins): exact, not an average.
   */
  averageMinor: number;
  /** What its sinking funds marked in the month listed: the part of `amountMinor` that is set aside, used. */
  setAsideMinor: number;
  /** What its sinking funds paid in the month listed: spending in the category that is not counted against it again. */
  fundPaidMinor: number;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function assertMonth(month: string): void {
  if (!MONTH.test(month)) throw new BudgetError('BAD_MONTH', `"${month}" is not a month; write it as YYYY-MM`);
}

function assertWholeMinor(amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor)) throw new BudgetError('NOT_WHOLE', 'An amount must be a whole number of minor units');
}

/**
 * Why a category cannot carry a budget or a need mark, or null when it can: a spending category of this workspace,
 * filed in the open book. One reader for both entry points (`saveBudget`, `saveCategoryNeed`).
 */
export async function spendingCategoryRefusal(db: Db, ws: WorkspaceContext, categoryAccountId: string): Promise<'NOT_FOUND' | 'NOT_A_CATEGORY' | 'OTHER_BOOK' | null> {
  const [account] = await db
    .select({ kind: accounts.kind, subtype: accounts.subtype, systemKey: accounts.systemKey })
    .from(accounts)
    .where(and(eq(accounts.id, categoryAccountId), eq(accounts.workspaceId, ws.workspaceId)));
  if (!account) return 'NOT_FOUND';
  if (account.subtype !== 'category' || account.kind !== 'expense') return 'NOT_A_CATEGORY';
  // Uncategorised only holds what waits for a category: a cap on it would budget for not choosing one.
  if (isUncategorisedKey(account.systemKey)) return 'NOT_A_CATEGORY';
  // Cashback & rewards into a credit card is money back, never spending to cap or to call essential or lifestyle.
  if (isCardCashbackKey(account.systemKey)) return 'NOT_A_CATEGORY';
  return (await otherBook(db, ws, categoryAccountId)) ? 'OTHER_BOOK' : null;
}

/**
 * A cap is read back by the workspace that set it, so it may only be set on a category that workspace holds:
 * one filed elsewhere would be saved and then never shown again. False when no workspace is open (the whole
 * workspace is being read) and on a database from before books existed.
 */
async function otherBook(db: Db, ws: WorkspaceContext, categoryAccountId: string): Promise<boolean> {
  if (!ws.bookId || !(await hasBooks(db))) return false;
  const owner = await bookOfCategory(db, categoryAccountId);
  return owner !== null && owner !== ws.bookId;
}

const OTHER_BOOK_MESSAGE = 'That category belongs to another workspace';

async function assertInOpenBook(database: Database, ws: WorkspaceContext, categoryAccountId: string): Promise<void> {
  if (await otherBook(database.db, ws, categoryAccountId)) throw new BudgetError('OTHER_BOOK', OTHER_BOOK_MESSAGE);
}

const REFUSED: Record<'NOT_FOUND' | 'NOT_A_CATEGORY' | 'OTHER_BOOK', string> = {
  NOT_FOUND: 'That category does not exist in this workspace',
  NOT_A_CATEGORY: 'A budget belongs on a spending category',
  OTHER_BOOK: OTHER_BOOK_MESSAGE,
};

/** A budget belongs on a spending category, never on an account money sits in. */
async function assertCategory(database: Database, ws: WorkspaceContext, accountId: string): Promise<void> {
  const refusal = await spendingCategoryRefusal(database.db, ws, accountId);
  if (refusal) throw new BudgetError(refusal, REFUSED[refusal]);
}

/** One amount as it is written: its figure and repeat, checked, and the id it keeps when it is stored already. */
interface CheckedAmount extends Omit<BudgetAmount, 'side'> {
  id: string | null;
  copiedFromTemplateId: string | null;
  /** P4: 'monthly', null, or as stored (undefined). */
  side: EverySide | null | undefined;
  /** Its fund: an account (with what it carries over, when it takes over a bill's), none (null), or as stored (undefined). */
  fund: { accountId: string; openingMinor?: number } | null | undefined;
}

/** A budget as it is written: its amounts, and what the columns before hold for them (core `legacyOf`). */
interface Checked {
  categoryAccountId: string;
  amounts: CheckedAmount[];
  legacy: LegacyBudget;
  /** Saved the way it was before amounts (`saveBudget`): its one amount takes the place of the budget's first. */
  fromLegacy?: true;
  /** YYYY-MM: the workspace's month today, which a fund set up now starts from. */
  fundMonth?: string;
  /** Each stored amount's fund months kept as they were (Way 2), when the save changes its fund or its plan. */
  fundPins?: ReadonlyMap<string, FundPins>;
}

const realDay = (date: string) => BILL_DAY_KEY.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
const REAL_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const AMOUNT_FREQUENCIES: readonly AmountFrequency[] = ['daily', 'weekly', 'monthly', 'months'];

/**
 * One amount, checked; the refusals every way of saving a budget shares. Every 3 or 12 months with no Starts in is a
 * Quarter or a Year kept from before amounts, spread over every month: it may be saved again as it is, never made new
 * by the sheet.
 */
function checkedAmount(input: BudgetAmountInput): CheckedAmount {
  assertWholeMinor(input.amountMinor);
  const frequency = input.frequency;
  if (input.share) {
    const { basis, bp } = input.share;
    if (!Number.isInteger(bp) || bp < 1 || bp > 10000) throw new BudgetError('BAD_SHARE', 'A share is more than 0% and at most 100%');
    if (frequency !== 'monthly') throw new BudgetError('BAD_FREQUENCY', "A share is a month's figure");
    // A share that comes to nothing has nothing to be a share of.
    if (input.amountMinor <= 0 && basis === 'take-home') throw new BudgetError('NO_TAKE_HOME', 'Set a take-home first');
    if (input.amountMinor <= 0) throw new BudgetError('NO_PARENT_CAP', 'Its parent has no budget to take a share of');
  }
  if (input.amountMinor <= 0) throw new BudgetError('AMOUNT_RANGE', 'A budget must be above zero; remove it instead');
  if (!AMOUNT_FREQUENCIES.includes(frequency)) throw new BudgetError('BAD_FREQUENCY', `${String(frequency)} is not a unit a budget can be set in`);
  const side = input.side === undefined ? undefined : frequency === 'months' && input.side === 'monthly' && !input.share ? ('monthly' as const) : null;
  const base = { id: input.id ?? null, amountMinor: input.amountMinor, share: input.share ?? null, frequency, copiedFromTemplateId: input.copiedFromTemplateId ?? null, fund: input.fund, side };
  let amount: CheckedAmount;
  if (frequency === 'weekly') {
    const every = input.every ?? 1;
    if (!isWeeksEvery(every)) throw new BudgetError('BAD_REPEAT', 'A budget repeats every 1 to 8 weeks');
    if (every > 1 && !(input.startsOn && realDay(input.startsOn))) throw new BudgetError('NO_START', 'Choose the day it starts');
    amount = { ...base, every, startsOn: every > 1 ? input.startsOn! : null, startsIn: null };
  } else if (frequency === 'months') {
    const every = input.every ?? 0;
    if (!AMOUNT_MONTH_GAPS.includes(every)) throw new BudgetError('BAD_REPEAT', 'A budget repeats every 2, 3 or 6 months, or 1 to 4 times a year');
    const startsIn = input.startsIn ?? null;
    if (startsIn === null && !(every === 3 || every === 12)) throw new BudgetError('NO_START', 'Choose the month it starts in');
    if (startsIn !== null && !REAL_MONTH.test(startsIn)) throw new BudgetError('NO_START', 'Choose the month it starts in');
    amount = { ...base, every, startsOn: null, startsIn };
  } else {
    if ((input.every ?? 1) !== 1) throw new BudgetError('BAD_REPEAT', 'Only a week repeats every few weeks');
    amount = { ...base, every: null, startsOn: null, startsIn: null };
  }
  // A sinking fund saves for an amount due every few months: a month, a day or a week is spent every month anyway.
  if (amount.fund && (amount.frequency !== 'months' || amount.startsIn === null || amount.share)) {
    throw new BudgetError('FUND_REPEAT', 'A sinking fund is for an amount every few months');
  }
  // Already saved is part of the amount: never below nothing, never more than the amount itself.
  const opening = amount.fund?.openingMinor;
  const refusal = opening === undefined ? null : reservedRefusal(opening, amount.amountMinor);
  if (refusal) throw new BudgetError('FUND_OPENING', refusal);
  // Every reader of budgets.amount_minor that does not count a month's days (an older build, a book changing its money)
  // goes on reading the average month, so it must come to something.
  if (amountAverageMinor(amount) <= 0) throw new BudgetError('AMOUNT_RANGE', 'That comes to nothing a month; set it higher or choose a shorter period');
  return amount;
}

/** A whole budget of amounts, checked. */
function checkedAmounts(input: SaveBudgetAmountsInput): Checked {
  if (input.amounts.length === 0) throw new BudgetError('AMOUNT_RANGE', 'A budget needs an amount; remove it instead');
  const amounts = input.amounts.map((amount) => checkedAmount(amount));
  return { categoryAccountId: input.categoryAccountId, amounts, legacy: legacyOf(amounts) };
}

/**
 * The one amount a budget saved the way it was before amounts is: a Quarter and a Year spread over every month as they
 * always were, every few weeks with its start, a % a month. The refusals are the ones `saveBudget` always gave.
 */
export function amountOfInput(input: Omit<SaveBudgetInput, 'categoryAccountId'>): BudgetAmountInput {
  const frequency = input.frequency ?? 'monthly';
  if (!BUDGET_FREQUENCIES.includes(frequency)) throw new BudgetError('BAD_FREQUENCY', `${String(frequency)} is not a unit a budget can be set in`);
  if (input.share && frequency !== 'monthly') throw new BudgetError('BAD_FREQUENCY', "A share is a month's figure");
  const every = input.everyWeeks ?? 1;
  if (frequency !== 'weekly' && every !== 1) throw new BudgetError('BAD_REPEAT', 'Only a week repeats every few weeks');
  const share = input.share ?? null;
  if (frequency === 'weekly') return { amountMinor: input.amountMinor, frequency: 'weekly', every, startsOn: every > 1 ? (input.startsOn ?? null) : null, share };
  if (frequency === 'quarterly' || frequency === 'yearly') return { amountMinor: input.amountMinor, frequency: 'months', every: frequency === 'quarterly' ? 3 : 12, startsIn: null, share };
  return { amountMinor: input.amountMinor, frequency, share };
}

/** A budget saved the way it was before amounts, checked: its one amount. */
function checkedMonthly(input: SaveBudgetInput): Checked {
  assertWholeMinor(input.amountMinor);
  return { ...checkedAmounts({ categoryAccountId: input.categoryAccountId, amounts: [amountOfInput(input)] }), fromLegacy: true };
}

/**
 * A budget by days or weeks is read by Budget C's count (BUDGET_REPEAT_MIN_APP_VERSION): one becomes so, or changes how
 * it repeats, only while no other phone sharing its workspace is on an older build. An amount changed on a budget
 * that already repeats this way is saved as ever. Judged on the columns an older build reads (`legacyOf`).
 */
async function assertPhonesCount(tx: Tx, ws: WorkspaceContext, checked: Checked): Promise<void> {
  const unit = checked.legacy.unit;
  if (!unit || !isCountedRepeat(unit) || !(await healthTablesExist(tx))) return;
  const repeat = await budgetRepeatColumnsExist(tx);
  const [before] = await tx.values<[string, number | null, string | null]>(
    repeat
      ? sql`SELECT f.frequency, f.every_weeks, f.starts_on FROM budget_frequencies f JOIN budgets b ON b.id = f.budget_id
            WHERE b.workspace_id = ${ws.workspaceId} AND b.category_account_id = ${checked.categoryAccountId}`
      : sql`SELECT f.frequency, NULL, NULL FROM budget_frequencies f JOIN budgets b ON b.id = f.budget_id
            WHERE b.workspace_id = ${ws.workspaceId} AND b.category_account_id = ${checked.categoryAccountId}`,
  );
  if (before && before[0] === unit.frequency && (before[1] ?? null) === unit.everyWeeks && (before[2] ?? null) === unit.startsOn) return;
  const owner = (await hasBooks(tx)) ? await bookOfCategory(tx, checked.categoryAccountId) : null;
  const behind = owner ? await phonesBehindBudgetRepeat(tx, owner) : [];
  if (behind.length > 0) {
    throw new BudgetError('REPEAT_PHONES_BEHIND', `Update cicis on ${behind.join(' and ')} first: an older version cannot read a budget by days or weeks.`, checked.categoryAccountId);
  }
}

/** The ids of a budget's stored amounts, in their order. Empty before 0138, or for a budget read from the columns before. */
async function storedAmountIds(tx: Db, budgetId: string): Promise<string[]> {
  if (!(await budgetAmountsExist(tx))) return [];
  const rows = await tx.select({ id: budgetAmounts.id }).from(budgetAmounts).where(eq(budgetAmounts.budgetId, budgetId)).orderBy(budgetAmounts.sortOrder, budgetAmounts.id);
  return rows.map((row) => row.id);
}

/**
 * Writes the columns from before amounts for a budget, as `legacyOf` says, inside the caller's capture: budgets.amount_minor,
 * its budget_frequencies row (none for a month) and its budget_shares row (none for an amount).
 */
async function writeLegacyTx(tx: Tx, ws: WorkspaceContext, id: string, legacy: LegacyBudget): Promise<void> {
  // Monthly is the absence of a row. Without 0053 the monthly figure is all that is kept, which is still the right money.
  if (await healthTablesExist(tx)) {
    await tx.delete(budgetFrequencies).where(eq(budgetFrequencies.budgetId, id));
    const unit = legacy.unit;
    if (unit && (await budgetRepeatColumnsExist(tx))) {
      await tx.run(sql`INSERT INTO budget_frequencies (budget_id, workspace_id, frequency, amount_as_set_minor, every_weeks, starts_on)
        VALUES (${id}, ${ws.workspaceId}, ${unit.frequency}, ${unit.amountAsSetMinor}, ${unit.everyWeeks}, ${unit.startsOn})`);
    } else if (unit) {
      if (unit.everyWeeks !== null) throw new BudgetError('NO_REPEAT', 'This database cannot repeat a budget every few weeks yet');
      await tx.run(sql`INSERT INTO budget_frequencies (budget_id, workspace_id, frequency, amount_as_set_minor) VALUES (${id}, ${ws.workspaceId}, ${unit.frequency}, ${unit.amountAsSetMinor})`);
    }
  }
  // An amount is the absence of a row, so saving an amount over a share clears it.
  if (await budgetSharesExist(tx)) {
    await tx.delete(budgetShares).where(eq(budgetShares.budgetId, id));
    if (legacy.share) await tx.insert(budgetShares).values({ budgetId: id, workspaceId: ws.workspaceId, basis: legacy.share.basis, shareBp: legacy.share.bp });
  }
}

/** Whether this phone ended an amount under `id` in a shared book: an id that can never be made again there. */
async function amountTombstonedTx(tx: Db, id: string): Promise<boolean> {
  const rows = await tx.values(sql`SELECT 1 FROM sync_tombstones WHERE entity = 'budget_amount' AND id = ${id}`).catch(() => [] as unknown[][]);
  return rows.length > 0;
}

/**
 * Writes one checked budget inside a transaction already open; its id back.
 *
 * Accepted by design: two phones of a shared workspace editing the same budget's amounts at once each send their own
 * rows, and the result is both phones' edits merged row by row (each field's later word wins; an amount one removed
 * stays removed). Nothing is lost silently, but the budget may hold an amount from each until one of them tidies it.
 */
async function writeBudget(tx: Tx, ws: WorkspaceContext, checked: Checked, now: string): Promise<string> {
  const { legacy } = checked;
  await assertPhonesCount(tx, ws, checked);
  const [existing] = await tx
    .select({ id: budgets.id })
    .from(budgets)
    .where(and(eq(budgets.workspaceId, ws.workspaceId), eq(budgets.categoryAccountId, checked.categoryAccountId)));
  const id = existing?.id ?? uuidv7();
  const amountsTable = await budgetAmountsExist(tx);
  if (!amountsTable && checked.amounts.length > 1) throw new BudgetError('NO_AMOUNTS', 'This database cannot keep several amounts yet');
  const stored = existing ? await storedAmountIds(tx, id) : [];
  // Only an id already stored for this budget is kept; any other (a budget read from the columns before) is a new row.
  const kept = new Set<string>();
  // A budget with no amount stored here (a new one, or one read from the columns before) takes its own id for its
  // first amount: the id listBudgets shows for it, and the one 0138 backfills on every other phone, so the two meet as
  // one row rather than sitting side by side. Never an id a removal here has ended for good (a tombstone wins for ever).
  const ownFree = stored.length === 0 && amountsTable && !(await amountTombstonedTx(tx, id));
  const ids = checked.amounts.map((amount, index) => {
    if (checked.fromLegacy && index === 0 && stored[0] !== undefined) return stored[0];
    if (index === 0 && ownFree) {
      kept.add(id);
      return id;
    }
    if (amount.id === null || !stored.includes(amount.id) || kept.has(amount.id)) return uuidv7();
    kept.add(amount.id);
    return amount.id;
  });
  const targets = [
    { entity: 'budget', id },
    { entity: 'budget_frequency', id },
    { entity: 'budget_share', id },
    ...(amountsTable ? [...new Set([...stored, ...ids])].map((amountId) => ({ entity: 'budget_amount', id: amountId })) : []),
  ];
  // Each amount's sinking fund after the save: as stored when not given, moved to another account with its start kept,
  // set up from this month, or ended. Only an amount every few months keeps one; the months it marked are kept.
  const storedFunds = amountsTable ? await storedBudgetFunds(tx, ws) : new Map<string, StoredFund>();
  const fundMonth = checked.fundMonth ?? now.slice(0, 7);
  const wasOf = (index: number): StoredFund | null => (stored.includes(ids[index]!) ? (storedFunds.get(ids[index]!) ?? null) : null);
  const funds = checked.amounts.map((amount, index): StoredFund => {
    const was = wasOf(index);
    const pins = checked.fundPins?.get(ids[index]!) ?? was?.pins ?? {};
    const running = (): BudgetAmountFund | null => {
      if (amount.frequency !== 'months' || amount.startsIn === null || amount.share) return null;
      if (amount.fund === undefined) return was?.fund ?? null;
      if (amount.fund === null) return null;
      // Moved, or Already saved changed: the month it was set up in is kept (the months before stay as they were, Way 2).
      if (was?.fund) return { ...was.fund, accountId: amount.fund.accountId, openingMinor: amount.fund.openingMinor ?? was.fund.openingMinor };
      return { accountId: amount.fund.accountId, startedMonth: fundMonth, openingMinor: Math.max(0, amount.fund.openingMinor ?? 0) };
    };
    return { fund: running(), pins };
  });
  const sameFund = (a: StoredFund | null, b: StoredFund) =>
    (a?.fund?.accountId ?? null) === (b.fund?.accountId ?? null) &&
    (a?.fund?.startedMonth ?? null) === (b.fund?.startedMonth ?? null) &&
    (a?.fund?.openingMinor ?? 0) === (b.fund?.openingMinor ?? 0) &&
    pinsText(a?.pins ?? {}) === pinsText(b.pins);
  const fundChanged = checked.amounts.some((_, index) => !sameFund(wasOf(index), funds[index]!));
  // A fund kept in a partner's own account (Q2 option a): only its owner moves or ends it, so neither is done from here.
  // (This phone's own marker reads as no account — `fundAccountRead` — so its owner can always pick the account again.)
  const fromPrivate = checked.amounts.some((_, index) => {
    const was = wasOf(index)?.fund?.accountId ?? null;
    return isPrivateFundAccount(was) && (funds[index]!.fund?.accountId ?? null) !== was;
  });
  if (fromPrivate) {
    throw new BudgetError('FUND_ACCOUNT_PRIVATE', 'This sinking fund is kept in a private account: only its owner can move or end it', checked.categoryAccountId);
  }
  // A fund is read by every phone sharing the workspace (BUDGET_FUNDS_MIN_APP_VERSION): set, moved or ended there only
  // while none of them is on an older build.
  if (fundChanged) {
    const owner = (await hasBooks(tx)) ? await bookOfCategory(tx, checked.categoryAccountId) : null;
    const behind = owner ? await phonesBehindBudgetFunds(tx, owner) : [];
    if (behind.length > 0) {
      throw new BudgetError('FUND_PHONES_BEHIND', `Update cicis on ${behind.join(' and ')} first: an older version cannot read a sinking fund on a budget.`, checked.categoryAccountId);
    }
  }
  // P4: "every N months" on the Monthly budget, and "3 times a year", are read only by 0.5.22 (EVERY_SIDE_MIN_APP_VERSION):
  // set in a shared workspace only while every phone there reads them.
  const storedSides = amountsTable ? await amountSidesOf(tx, ws) : new Map<string, EverySide>();
  const storedEvery = new Map(
    amountsTable && stored.length > 0
      ? (await tx.select({ id: budgetAmounts.id, every: budgetAmounts.everyN }).from(budgetAmounts).where(inArray(budgetAmounts.id, stored))).map((row) => [row.id, row.every] as const)
      : [],
  );
  const newWords = checked.amounts.some((amount, index) => {
    const amountId = ids[index]!;
    const monthly = amount.side === 'monthly' && storedSides.get(amountId) !== 'monthly';
    const thrice = amount.frequency === 'months' && amount.every === 4 && storedEvery.get(amountId) !== 4;
    return monthly || thrice;
  });
  if (newWords) {
    const owner = (await hasBooks(tx)) ? await bookOfCategory(tx, checked.categoryAccountId) : null;
    const behind = owner ? await phonesBehindOf(tx, owner, EVERY_SIDE_MIN_APP_VERSION) : [];
    if (behind.length > 0) {
      throw new BudgetError('EVERY_PHONES_BEHIND', `Update cicis on ${behind.join(' and ')} first: an older version cannot read this Every.`, checked.categoryAccountId);
    }
  }
  await withCapture(tx, targets, async () => {
    if (existing) {
      await tx.update(budgets).set({ amountMinor: legacy.amountMinor, updatedAt: now }).where(eq(budgets.id, id));
    } else {
      await tx.insert(budgets).values({
        id,
        workspaceId: ws.workspaceId,
        categoryAccountId: checked.categoryAccountId,
        amountMinor: legacy.amountMinor,
        createdAt: now,
        updatedAt: now,
      });
    }
    await writeLegacyTx(tx, ws, id, legacy);
    if (!amountsTable) return;
    const gone = stored.filter((amountId) => !ids.includes(amountId));
    if (gone.length > 0) await tx.delete(budgetAmounts).where(inArray(budgetAmounts.id, gone));
    for (const [index, amount] of checked.amounts.entries()) {
      const values = {
        sortOrder: index,
        amountMinor: amount.amountMinor,
        shareBasis: amount.share?.basis ?? null,
        shareBp: amount.share?.bp ?? null,
        frequency: amount.frequency,
        everyN: amount.every,
        startsOn: amount.startsOn,
        startsIn: amount.startsIn,
        copiedFromTemplateId: amount.copiedFromTemplateId,
        updatedAt: now,
      };
      const amountId = ids[index]!;
      if (stored.includes(amountId)) await tx.update(budgetAmounts).set(values).where(eq(budgetAmounts.id, amountId));
      else await tx.insert(budgetAmounts).values({ id: amountId, workspaceId: ws.workspaceId, budgetId: id, createdAt: now, ...values });
      // As stored when not given; never kept on a repeat it means nothing for.
      const side = amount.frequency !== 'months' ? null : amount.side === undefined ? (storedSides.get(amountId) ?? null) : amount.side;
      if (side !== (storedSides.get(amountId) ?? null)) await writeAmountSideTx(tx, amountId, side);
      const fund = funds[index]!;
      if (!sameFund(wasOf(index), fund)) await writeBudgetFundTx(tx, amountId, fund);
    }
  });
  return id;
}

/** Whether a budget takes a share of its parent's budget, in any of its amounts. */
const sharesParent = (amounts: readonly Pick<BudgetAmount, 'share'>[]) => amounts.some((amount) => amount.share?.basis === 'parent');

/** A % of a parent needs a parent with a budget: checked once every row of a call is written, so a parent saved in the same go counts. */
async function assertParentsCapped(tx: Tx, ws: WorkspaceContext, checked: readonly Checked[]): Promise<void> {
  for (const budget of checked) {
    if (!sharesParent(budget.amounts)) continue;
    const [category] = await tx.select({ parentId: accounts.parentId }).from(accounts).where(eq(accounts.id, budget.categoryAccountId));
    const parentId = category?.parentId ?? null;
    const [parent] = parentId
      ? await tx.select({ id: budgets.id }).from(budgets).where(and(eq(budgets.workspaceId, ws.workspaceId), eq(budgets.categoryAccountId, parentId)))
      : [];
    if (!parent) throw new BudgetError('NO_PARENT_CAP', 'Its parent has no budget to take a share of', budget.categoryAccountId);
  }
}

/**
 * Each category's budget in `month`, resolved: what a %-child keeps when the parent it was a share of goes. The month is
 * the one on screen, so the figure kept is the one the warning named; a month's own figure (an override) never is.
 */
async function planFiguresOf(database: Database, ws: WorkspaceContext, month: string): Promise<Map<string, BudgetRow>> {
  return new Map((await listBudgets(database, ws, month)).map((row) => [row.categoryAccountId, row]));
}

/** An amount stored, as it is saved again: the same id, figure and repeat. */
const inputOf = (amount: BudgetAmountRow): BudgetAmountInput => ({
  id: amount.id,
  amountMinor: amount.amountMinor,
  frequency: amount.frequency,
  every: amount.every,
  startsOn: amount.startsOn,
  startsIn: amount.startsIn,
  share: amount.share,
  copiedFromTemplateId: amount.copiedFromTemplateId,
  fund: amount.fund ? { accountId: amount.fund.accountId } : null,
  side: amount.side ?? null,
});

/**
 * Deletes one category's budget and every override that only made sense against it, inside an open transaction. Its
 * children that took a % of it keep each such amount as a plain amount at its figure now (`figures`), in the same go.
 */
async function deleteBudget(tx: Tx, ws: WorkspaceContext, categoryAccountId: string, figures: ReadonlyMap<string, BudgetRow>): Promise<void> {
  const [existing] = await tx
    .select({ id: budgets.id })
    .from(budgets)
    .where(and(eq(budgets.workspaceId, ws.workspaceId), eq(budgets.categoryAccountId, categoryAccountId)));
  if (!existing) return;
  const childIds = new Set(
    (await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.workspaceId, ws.workspaceId), eq(accounts.parentId, categoryAccountId)))).map((row) => row.id),
  );
  const children = [...figures.values()].filter((row) => childIds.has(row.categoryAccountId) && sharesParent(row.amounts));
  const now = new Date().toISOString();
  for (const child of children) {
    // A share of a parent that goes becomes the amount it comes to now; one that comes to nothing keeps its saved figure.
    const amounts = child.amounts.map((amount): BudgetAmountInput => {
      if (amount.share?.basis !== 'parent') return inputOf(amount);
      const figure = amount.monthMinor > 0 ? amount.monthMinor : amount.amountMinor;
      return { ...inputOf(amount), amountMinor: figure, share: null };
    });
    await writeBudget(tx, ws, checkedAmounts({ categoryAccountId: child.categoryAccountId, amounts }), now);
  }
  const amountIds = await storedAmountIds(tx, existing.id);
  const targets = [
    { entity: 'budget', id: existing.id },
    { entity: 'budget_frequency', id: existing.id },
    { entity: 'budget_share', id: existing.id },
    { entity: 'budget_override' },
    ...amountIds.map((id) => ({ entity: 'budget_amount', id })),
  ];
  await withCapture(tx, targets, async () => {
    if (await budgetSharesExist(tx)) await tx.delete(budgetShares).where(eq(budgetShares.budgetId, existing.id));
    if (await healthTablesExist(tx)) await tx.delete(budgetFrequencies).where(eq(budgetFrequencies.budgetId, existing.id));
    if (await budgetAmountsExist(tx)) await tx.delete(budgetAmounts).where(eq(budgetAmounts.budgetId, existing.id));
    await tx.delete(budgetOverrides).where(eq(budgetOverrides.budgetId, existing.id));
    await tx.delete(budgets).where(eq(budgets.id, existing.id));
  });
}

/**
 * Removes a category's budget with its amounts, frequency, share and overrides, captured as `removeBudget` does, for a
 * category that is about to go for good (an old flat Business starter, `ensureBusinessGroups`). Its subcategories'
 * own budgets are left as saved. Inside the caller's transaction; nothing when it has no budget.
 */
export async function removeBudgetOfCategoryTx(tx: Tx, ws: WorkspaceContext, categoryAccountId: string): Promise<void> {
  await deleteBudget(tx, ws, categoryAccountId, new Map());
}

/** One past month's figure, kept as that month's own (an override) before a change would move it. */
export interface KeptMonth {
  budgetId: string;
  month: string;
  amountMinor: number;
}

/** The most months looked back over: twenty years of a budget is more than anyone keeps. */
const MAX_MONTHS_BACK = 240;

/** An amount reduced to what decides a month's figure: two budgets with the same keys plan every month alike. */
const amountKey = (amount: BudgetAmount) =>
  [amount.amountMinor, amount.share ? `${amount.share.basis}:${amount.share.bp}` : '', amount.frequency, amount.every ?? '', amount.startsOn ?? '', amount.startsIn ?? ''].join('|');

/** Whether two lists of amounts plan the same: the same amounts, in any order. A % is judged by its share alone. */
function samePlan(a: readonly BudgetAmount[], b: readonly BudgetAmount[]): boolean {
  const keys = (list: readonly BudgetAmount[]) =>
    list
      .map((amount) => amountKey(amount.share ? { ...amount, amountMinor: 0 } : amount))
      .sort()
      .join('/');
  return keys(a) === keys(b);
}

/**
 * The categories among `inputs` whose plan a save would change: an existing budget given other amounts, or another
 * figure, repeat, start or share on one. A new budget has no past to keep, and one saved as it was changes nothing.
 */
async function changedPlans(database: Database, ws: WorkspaceContext, inputs: readonly Checked[], today: string): Promise<string[]> {
  if (inputs.length === 0) return [];
  const current = periodMonthOf(today, await monthStartFor(database, ws));
  const stored = new Map((await listBudgets(database, ws, current)).map((row) => [row.categoryAccountId, row]));
  return inputs.flatMap((input) => {
    const row = stored.get(input.categoryAccountId);
    if (!row) return [];
    return samePlan(row.amounts, input.amounts) ? [] : [input.categoryAccountId];
  });
}

/** The budgets that take a % of one of these categories' budgets: removing the parent turns each such amount into an amount. */
async function shareChildrenOf(database: Database, ws: WorkspaceContext, parents: readonly string[], month: string): Promise<string[]> {
  if (parents.length === 0) return [];
  const rows = await database.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ws.workspaceId), inArray(accounts.parentId, [...parents])));
  const children = new Set(rows.map((row) => row.id));
  return (await listBudgets(database, ws, month)).filter((row) => children.has(row.categoryAccountId) && sharesParent(row.amounts)).map((row) => row.categoryAccountId);
}

/**
 * Way 2 (owner, 26 Nov 2026): a budget change counts from this month on. For each of these categories' budgets, every
 * month from the one it was made in up to last month that has no figure of its own yet, with the figure the budget
 * gives it now — read before anything is written, so it is the figure the month had. This month and later are left
 * to the new plan.
 */
export async function pastMonthsKept(database: Database, ws: WorkspaceContext, categoryIds: readonly string[], today: string = isoDate()): Promise<KeptMonth[]> {
  if (categoryIds.length === 0) return [];
  const monthStart = await monthStartFor(database, ws);
  const current = periodMonthOf(today, monthStart);
  const rows = await database.db
    .select({ id: budgets.id, categoryAccountId: budgets.categoryAccountId, createdAt: budgets.createdAt })
    .from(budgets)
    .where(and(eq(budgets.workspaceId, ws.workspaceId), inArray(budgets.categoryAccountId, [...new Set(categoryIds)])));
  // The day it was made on this phone's calendar, as `today` is: the UTC day of a budget made just after midnight on
  // the 1st (WIB is UTC+7) is still last month, and would keep a month the budget never had.
  const made = new Map(rows.map((row) => [row.id, periodMonthOf(isoDate(new Date(row.createdAt)), monthStart)]));
  const first = [...made.values()].reduce((a, b) => (a < b ? a : b), current);
  const kept: KeptMonth[] = [];
  let month = first < addMonths(current, -MAX_MONTHS_BACK) ? addMonths(current, -MAX_MONTHS_BACK) : first;
  for (; month < current; month = addMonths(month, 1)) {
    const listed = new Map((await listBudgets(database, ws, month)).map((row) => [row.id, row]));
    for (const row of rows) {
      if (made.get(row.id)! > month) continue;
      const figure = listed.get(row.id);
      if (!figure || figure.overridden) continue;
      kept.push({ budgetId: row.id, month, amountMinor: figure.amountMinor });
    }
  }
  return kept;
}

/** Writes each kept month as that month's own figure, inside the change's transaction; a month that has one keeps it. */
async function keepPastMonths(tx: Tx, ws: WorkspaceContext, kept: readonly KeptMonth[]): Promise<void> {
  if (kept.length === 0) return;
  await withCapture(tx, { entity: 'budget_override' }, async () => {
    for (const row of kept) {
      const [existing] = await tx
        .select({ id: budgetOverrides.id })
        .from(budgetOverrides)
        .where(and(eq(budgetOverrides.budgetId, row.budgetId), eq(budgetOverrides.month, row.month)));
      if (existing) continue;
      await tx.insert(budgetOverrides).values({ id: uuidv7(), workspaceId: ws.workspaceId, budgetId: row.budgetId, month: row.month, amountMinor: row.amountMinor });
    }
  });
}

/**
 * A sinking fund marks money in an account that holds it: one of this workspace's own accounts with money in it (not a
 * card or a loan), in the budget's money. An account the amount's fund is already in (a partner's, read from a shared
 * workspace) is kept as it is.
 */
async function assertFundAccounts(database: Database, ws: WorkspaceContext, categoryAccountId: string, asked: readonly string[]): Promise<void> {
  if (asked.length === 0) return;
  const stored = new Set([...(await storedBudgetFunds(database.db, ws)).values()].flatMap((each) => (each.fund ? [each.fund.accountId] : [])));
  const money = await bookMoneyFor(database, ws);
  for (const accountId of new Set(asked)) {
    if (stored.has(accountId)) continue;
    const [account] = await database.db
      .select({ kind: accounts.kind, currency: accounts.currency })
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.workspaceId, ws.workspaceId)));
    if (!account || account.kind !== 'asset') throw new BudgetError('FUND_ACCOUNT', 'Choose an account to reserve the money in', categoryAccountId);
    if ((account.currency ?? ws.baseCurrency) !== money.currency) throw new BudgetError('FUND_CURRENCY', `Reserve the money in an account in ${money.currency}`, categoryAccountId);
  }
}

/** An amount reduced to what decides its fund's marks: the same key, the same marks. */
const fundPlanKey = (amount: Pick<BudgetAmount, 'amountMinor' | 'frequency' | 'every' | 'startsIn' | 'share'>) =>
  [amount.amountMinor, amount.frequency, amount.every ?? '', amount.startsIn ?? '', amount.share ? 'share' : ''].join('|');

/**
 * Way 2 for a fund (owner, 27 Nov 2026): when a save ends a stored amount's fund or changes what its marks are worked out
 * from (its figure, repeat or Starts in, or Already saved), the months already over are kept as the fund read them —
 * their marks, and whether each was a month it paid in — so a change counts from this month on and never rewrites a
 * month already read.
 */
async function fundPinsFor(database: Database, ws: WorkspaceContext, checked: Checked, current: string): Promise<Map<string, FundPins>> {
  const out = new Map<string, FundPins>();
  const storedFunds = await storedBudgetFunds(database.db, ws);
  if (storedFunds.size === 0) return out;
  const row = (await listBudgets(database, ws, current)).find((each) => each.categoryAccountId === checked.categoryAccountId);
  if (!row) return out;
  const money = await bookMoneyFor(database, ws);
  const spent = fundSpendingReader(database, ws);
  for (const amount of row.amounts) {
    const was = storedFunds.get(amount.id);
    if (!was?.fund) continue;
    const index = checked.amounts.findIndex((each, i) => each.id === amount.id || (checked.fromLegacy && i === 0 && row.amounts[0]?.id === amount.id));
    if (index < 0) continue;
    const next = checked.amounts[index]!;
    const sameOpening = next.fund?.openingMinor === undefined || next.fund.openingMinor === was.fund.openingMinor;
    if (next.fund !== null && fundPlanKey(next) === fundPlanKey(amount) && sameOpening) continue;
    const facts = fundFactsOf(amount, was, money.currency);
    if (facts) out.set(amount.id, await pinsBefore(facts, row.categoryAccountId, current, spent));
  }
  return out;
}

/** Budgets no longer take bills' funds over (owner, 4 Dec 2026, 1A); the code is kept for reading what it did. */
const ADOPTION_RETIRED = true;

/** What taking bills' funds over does on a save, written inside its transaction. */
interface Adoption {
  checked: Checked;
  /** Bills whose running fund the budget takes over (or, set to None, ends): put aside, never deleted. */
  adopt: { billId: string; reason: 'adopted' | 'ended' }[];
  /** Funds put aside while their budget waited (the bill was paid): now taken over, from nothing. */
  pending: { key: string; billId: string }[];
  /** A bill whose round is due now keeps its own fund: the sheet's choice goes to it (moved, or ended). */
  billChoices: { billId: string; accountId: string | null }[];
}

/**
 * Whether a bill's own fund is in the round it pays now: due this month or before, and not paid yet (a paid bill's fund
 * is no longer running). Its budget does not take it over until it has paid — the payment releases it as it always
 * did — and then starts from nothing (owner, 27 Nov 2026).
 */
export const billFundDueNow = (fund: { dueMonth: string }, today: string): boolean => fund.dueMonth <= today.slice(0, 7);

/**
 * One fund per cost (owner, 27 Nov 2026): a budget amount copied from a bill owns that bill's fund — a budget's fund is
 * read by both phones of a shared workspace, a bill's stays on one. Setting the amount's Sinking fund to an account takes
 * the bill's own fund over, from what it saved, and puts the bill's aside (never deleted); None ends both. While the
 * bill's round is due and unpaid, the bill's own fund stays and the choice goes to it.
 */
async function adoptBillFunds(database: Database, ws: WorkspaceContext, checked: Checked, today: string): Promise<Adoption> {
  const out: Adoption = { checked, adopt: [], pending: [], billChoices: [] };
  // A fund is set on a bill only now (owner, 4 Dec 2026, 1A): a budget's save never takes a bill's fund over nor ends it.
  // (Ending a budget's fund from before — None, or its move to the bill — must leave the bill's own fund running.)
  if (ADOPTION_RETIRED) return out;
  if (!checked.amounts.some((amount) => amount.copiedFromTemplateId && amount.fund !== undefined)) return out;
  const storedFunds = await storedBudgetFunds(database.db, ws);
  const waiting = await awaitingBudgetFunds(database.db, ws);
  const amounts = [];
  for (const amount of checked.amounts) {
    const billId = amount.copiedFromTemplateId;
    if (!billId || amount.fund === undefined || amount.frequency !== 'months' || amount.startsIn === null) {
      amounts.push(amount);
      continue;
    }
    const running = amount.id ? storedFunds.get(amount.id)?.fund : null;
    const bill = await sinkingFundOf(database, ws, billId, today);
    if (bill && billFundDueNow(bill, today)) {
      out.billChoices.push({ billId, accountId: amount.fund?.accountId ?? null });
      amounts.push({ ...amount, fund: undefined });
      continue;
    }
    if (bill) {
      out.adopt.push({ billId, reason: amount.fund ? 'adopted' : 'ended' });
      // From what the bill's fund saved: the sheet shows it as Already saved, and a figure typed over it is kept.
      amounts.push(!amount.fund || running ? amount : { ...amount, fund: { accountId: amount.fund.accountId, openingMinor: amount.fund.openingMinor ?? bill.savedMinor } });
      continue;
    }
    const pending = waiting.find((each) => each.billId === billId);
    if (pending && amount.fund && !running) out.pending.push({ key: pending.key, billId });
    amounts.push(amount);
  }
  return { ...out, checked: { ...checked, amounts } };
}

/** The stored amount of a budget copied from `billId`, after a save: the one that took its fund over. */
async function amountCopiedFromTx(tx: Db, budgetId: string, billId: string): Promise<string | null> {
  const [row] = await tx.values<[string]>(sql`SELECT id FROM budget_amounts WHERE budget_id = ${budgetId} AND copied_from_template_id = ${billId} ORDER BY sort_order, id LIMIT 1`);
  return row?.[0] ?? null;
}

/**
 * Whether one stored amount's Sinking fund can be set to `accountId` (or None) — the account holds money in the budget's
 * money, and no phone sharing its workspace is on a build before BUDGET_FUNDS_MIN_APP_VERSION — refused in words when not.
 * For a bill's settings, which ask before the bill is written.
 */
export async function assertBudgetAmountFund(database: Database, ws: WorkspaceContext, amountId: string, accountId: string | null): Promise<void> {
  const [found] = await database.db.values<[string]>(sql`
    SELECT b.category_account_id FROM budget_amounts a JOIN budgets b ON b.id = a.budget_id WHERE a.id = ${amountId} AND a.workspace_id = ${ws.workspaceId}`);
  if (!found) throw new BudgetError('NO_BUDGET', 'That budget is not here');
  const categoryAccountId = found[0];
  const book = (await hasBooks(database.db)) ? await bookOfCategory(database.db, categoryAccountId) : null;
  const scope: WorkspaceContext = book ? { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency, bookId: book } : { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency };
  if (accountId) await assertFundAccounts(database, scope, categoryAccountId, [accountId]);
  const behind = book ? await phonesBehindBudgetFunds(database.db, book) : [];
  if (behind.length > 0) {
    throw new BudgetError('FUND_PHONES_BEHIND', `Update cicis on ${behind.join(' and ')} first: an older version cannot read a sinking fund on a budget.`, categoryAccountId);
  }
}

/**
 * Sets one stored amount's Sinking fund — an account, or None — the way the budget's sheet does, the rest of its budget
 * saved as it is: for a bill whose budget owns its fund (its settings' Sinking fund row), and for taking a bill's own
 * fund over when the budget copied from it exists (`adoptBillFundsOnOpen`).
 */
export async function setBudgetAmountFund(database: Database, ws: WorkspaceContext, amountId: string, accountId: string | null, today: string = isoDate()): Promise<void> {
  const [found] = await database.db.values<[string]>(sql`
    SELECT b.category_account_id FROM budget_amounts a JOIN budgets b ON b.id = a.budget_id WHERE a.id = ${amountId} AND a.workspace_id = ${ws.workspaceId}`);
  if (!found) throw new BudgetError('NO_BUDGET', 'That budget is not here');
  const categoryAccountId = found[0];
  const book = (await hasBooks(database.db)) ? await bookOfCategory(database.db, categoryAccountId) : null;
  const scope: WorkspaceContext = book ? { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency, bookId: book } : { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency };
  const month = periodMonthOf(today, await monthStartFor(database, scope));
  const row = (await listBudgets(database, scope, month)).find((each) => each.categoryAccountId === categoryAccountId);
  if (!row) throw new BudgetError('NO_BUDGET', 'That budget is not here');
  const amounts = row.amounts.map((amount) => {
    const input = inputOf(amount);
    return amount.id === amountId ? { ...input, fund: accountId === null ? null : { accountId } } : { ...input, fund: undefined };
  });
  await saveBudgetAmounts(database, scope, { categoryAccountId, amounts }, today);
}

/**
 * Once a budget copied from a bill exists, it owns the bill's fund (one fund per cost): on open, each bill's own fund
 * whose budget amount has none is taken over — the same account, from what it had saved — and the bill's ends. A shared
 * workspace with a phone on an older build refuses it; it is tried again at the next open. Answers how many.
 */
export async function adoptBillFundsOnOpen(database: Database, ws: WorkspaceContext, today: string = isoDate()): Promise<number> {
  // Retired with 1A (4 Dec 2026): it would take a bill's fund into its budget, the other way from the move.
  if (ADOPTION_RETIRED) return 0;
  let adopted = 0;
  const take = async (billId: string, accountId: string) => {
    const amount = await budgetAmountCopiedFrom(database.db, ws, billId);
    if (!amount || amount.stored.fund) return;
    try {
      await setBudgetAmountFund(database, ws, amount.amountId, accountId, today);
      adopted += 1;
    } catch (e) {
      if (!(e instanceof BudgetError)) throw e;
    }
  };
  // A running bill fund, unless its round is due and unpaid: that one waits for its payment.
  for (const fund of await sinkingFundViews(database, ws, today)) if (!billFundDueNow(fund, today)) await take(fund.billId, fund.accountId);
  // One paid while its budget waited: taken over from nothing.
  for (const fund of await awaitingBudgetFunds(database.db, ws)) await take(fund.billId, fund.accountId);
  return adopted;
}

/** Saves one checked budget: past months keep their figures (Way 2), then it is written. */
async function saveChecked(database: Database, ws: WorkspaceContext, checked: Checked, today: string): Promise<string> {
  await assertCategory(database, ws, checked.categoryAccountId);
  // An amount left out goes with its row, and one saved as a repeat that keeps no fund (monthly, a %) ends its fund: a
  // sinking fund still on it (never moved) moves to its bill first (C1). None chosen for it (the move's own ending) is not.
  await moveFundsBeforeRemoving(database, ws, await fundEndingAmountIds(database, ws, checked), today);
  await assertFundAccounts(database, ws, checked.categoryAccountId, checked.amounts.flatMap((amount) => (amount.fund ? [amount.fund.accountId] : [])));
  const fundMonth = periodMonthOf(today, await monthStartFor(database, ws));
  const adopted = await adoptBillFunds(database, ws, checked, today);
  checked = { ...adopted.checked, fundMonth, fundPins: await fundPinsFor(database, ws, adopted.checked, fundMonth) };
  const now = new Date().toISOString();
  // A change counts from this month on (Way 2, owner 26 Nov 2026): the months already over keep the figure they had.
  const kept = await pastMonthsKept(database, ws, await changedPlans(database, ws, [checked], today), today);
  return database.transaction(async (tx) => {
    await keepPastMonths(tx, ws, kept);
    const id = await writeBudget(tx, ws, checked, now);
    // One fund per cost: the bill's own (local) fund is put aside — never deleted — once its budget's is set or None.
    for (const { billId, reason } of adopted.adopt) await archiveSinkingFund(tx, ws, billId, reason, await amountCopiedFromTx(tx, id, billId));
    for (const { key, billId } of adopted.pending) {
      const amountId = await amountCopiedFromTx(tx, id, billId);
      if (amountId) await markAdopted(tx, ws, key, amountId);
    }
    // A bill paying its round now keeps its own fund: the sheet's account moves it there; None puts it aside, ended.
    for (const choice of adopted.billChoices) {
      if (choice.accountId) await moveSinkingFund(tx, ws, choice.billId, choice.accountId);
      else await archiveSinkingFund(tx, ws, choice.billId, 'ended', null);
    }
    await assertParentsCapped(tx, ws, [checked]);
    return id;
  });
}

/**
 * The stored amounts of a budget whose fund a save would end by the way: those it leaves out (they go with it), and those
 * it keeps as a repeat that holds no fund — not every few months, no start month, or a % (`writeBudget`'s `running`).
 * An amount given None (`fund: null`) is not one: that ending is asked for. None for a budget not saved yet.
 */
async function fundEndingAmountIds(database: Database, ws: WorkspaceContext, checked: Checked): Promise<string[]> {
  if (!(await budgetAmountsExist(database.db))) return [];
  const [budget] = await database.db
    .select({ id: budgets.id })
    .from(budgets)
    .where(and(eq(budgets.workspaceId, ws.workspaceId), eq(budgets.categoryAccountId, checked.categoryAccountId)));
  if (!budget) return [];
  const stored = await storedAmountIds(database.db, budget.id);
  const keptAs = new Map<string, CheckedAmount>();
  checked.amounts.forEach((amount, index) => {
    // Saved the way it was before amounts, its one amount takes the place of the first (`writeBudget`).
    const id = checked.fromLegacy && index === 0 && stored[0] !== undefined ? stored[0] : amount.id;
    if (id && stored.includes(id) && !keptAs.has(id)) keptAs.set(id, amount);
  });
  return stored.filter((id) => {
    const amount = keptAs.get(id);
    if (!amount) return true;
    if (amount.fund === null) return false;
    return amount.frequency !== 'months' || amount.startsIn === null || Boolean(amount.share);
  });
}

/** Sets a budget of one amount, the way it was set before amounts: it becomes that one amount. */
export async function saveBudget(database: Database, ws: WorkspaceContext, input: SaveBudgetInput, today: string = isoDate()): Promise<string> {
  return saveChecked(database, ws, checkedMonthly(input), today);
}

/**
 * Sets a budget as its list of amounts, each with its own repeat (0138), from this month on: the months already over
 * keep the figures they had (Way 2). An amount given the id of one already stored is that one, edited; the stored ones
 * left out go.
 */
export async function saveBudgetAmounts(database: Database, ws: WorkspaceContext, input: SaveBudgetAmountsInput, today: string = isoDate()): Promise<string> {
  return saveChecked(database, ws, checkedAmounts(input), today);
}

/**
 * Removes the budget and every override that only made sense against it; its %-children keep their plan in `month`.
 * A sinking fund still on it (0140, never moved) moves to its bill first, as on open (owner, 7 Dec 2026, C1): deleting
 * the amount would free the money it reserved. One that cannot move on this device refuses the removal
 * (FUND_NOT_MOVED), and nothing is removed.
 */
export async function removeBudget(database: Database, ws: WorkspaceContext, categoryAccountId: string, month: string, today: string = isoDate()): Promise<void> {
  assertMonth(month);
  await moveBudgetFundsBeforeRemoving(database, ws, categoryAccountId, today);
  const figures = await planFiguresOf(database, ws, month);
  // Its %-children become amounts: the months already over keep the share they came to then.
  const kept = await pastMonthsKept(database, ws, await shareChildrenOf(database, ws, [categoryAccountId], month), today);
  await database.transaction(async (tx) => {
    await keepPastMonths(tx, ws, kept);
    await deleteBudget(tx, ws, categoryAccountId, figures);
  });
}

export interface BudgetChanges {
  save: SaveBudgetInput[];
  remove: string[];
}

/**
 * Every budget the Edit budgets screen changed, written together: each row is checked before anything is written, so
 * one refusal leaves every budget as it was. A refusal names its category. A removed parent's %-children keep their
 * plan in `month`, the month the screen shows.
 */
export async function saveBudgets(database: Database, ws: WorkspaceContext, changes: BudgetChanges, month: string, today: string = isoDate()): Promise<void> {
  assertMonth(month);
  const checked: Checked[] = [];
  for (const input of changes.save) {
    try {
      const monthly = checkedMonthly(input);
      await assertCategory(database, ws, input.categoryAccountId);
      checked.push(monthly);
    } catch (e) {
      if (e instanceof BudgetError) throw new BudgetError(e.code, e.message, input.categoryAccountId);
      throw e;
    }
  }
  if (checked.length === 0 && changes.remove.length === 0) return;
  // A removed budget's sinking fund (never moved) moves to its bill first (owner, 7 Dec 2026, C1), as Remove budget does;
  // so does one a saved row would end — a budget saved again as one plain figure (the Mac's typed cell) keeps no fund.
  for (const categoryAccountId of changes.remove) await moveBudgetFundsBeforeRemoving(database, ws, categoryAccountId, today);
  for (const budget of checked) await moveFundsBeforeRemoving(database, ws, await fundEndingAmountIds(database, ws, budget), today);
  const now = new Date().toISOString();
  const figures = changes.remove.length > 0 ? await planFiguresOf(database, ws, month) : new Map<string, BudgetRow>();
  const changed = new Set([...(await changedPlans(database, ws, checked, today)), ...(await shareChildrenOf(database, ws, changes.remove, month))]);
  const kept = await pastMonthsKept(database, ws, [...changed], today);
  await database.transaction(async (tx) => {
    await keepPastMonths(tx, ws, kept);
    for (const categoryAccountId of changes.remove) await deleteBudget(tx, ws, categoryAccountId, figures);
    for (const budget of checked) {
      try {
        await writeBudget(tx, ws, budget, now);
      } catch (e) {
        if (e instanceof BudgetError && !e.categoryAccountId) throw new BudgetError(e.code, e.message, budget.categoryAccountId);
        throw e;
      }
    }
    await assertParentsCapped(tx, ws, checked);
  });
}

export async function setBudgetOverride(database: Database, ws: WorkspaceContext, input: SetOverrideInput): Promise<void> {
  assertMonth(input.month);
  assertWholeMinor(input.amountMinor);
  if (input.amountMinor < 0) throw new BudgetError('AMOUNT_RANGE', 'A month cannot ask for less than nothing');
  await assertInOpenBook(database, ws, input.categoryAccountId);

  await database.transaction(async (tx) => {
    const [budget] = await tx
      .select({ id: budgets.id })
      .from(budgets)
      .where(and(eq(budgets.workspaceId, ws.workspaceId), eq(budgets.categoryAccountId, input.categoryAccountId)));
    if (!budget) throw new BudgetError('NO_BUDGET', 'That category carries no budget to override');
    await withCapture(tx, { entity: 'budget_override' }, async () => {
      const [existing] = await tx
        .select({ id: budgetOverrides.id })
        .from(budgetOverrides)
        .where(and(eq(budgetOverrides.budgetId, budget.id), eq(budgetOverrides.month, input.month)));
      if (existing) {
        await tx.update(budgetOverrides).set({ amountMinor: input.amountMinor }).where(eq(budgetOverrides.id, existing.id));
        return;
      }
      await tx.insert(budgetOverrides).values({
        id: uuidv7(),
        workspaceId: ws.workspaceId,
        budgetId: budget.id,
        month: input.month,
        amountMinor: input.amountMinor,
      });
    });
  });
}

export async function clearBudgetOverride(database: Database, ws: WorkspaceContext, categoryAccountId: string, month: string): Promise<void> {
  assertMonth(month);
  await database.transaction(async (tx) => {
    const [budget] = await tx
      .select({ id: budgets.id })
      .from(budgets)
      .where(and(eq(budgets.workspaceId, ws.workspaceId), eq(budgets.categoryAccountId, categoryAccountId)));
    if (!budget) return;
    await withCapture(tx, { entity: 'budget_override' }, () =>
      tx.delete(budgetOverrides).where(and(eq(budgetOverrides.budgetId, budget.id), eq(budgetOverrides.month, month))),
    );
  });
}

/** The plan for one month, with that month's overrides already applied. */
/** The plan for one month, with that month's overrides already applied. */
export async function listBudgets(database: Database, ws: WorkspaceContext, month: string): Promise<BudgetRow[]> {
  assertMonth(month);
  const rows = await database.db
    .select({ id: budgets.id, categoryAccountId: budgets.categoryAccountId, amountMinor: budgets.amountMinor })
    .from(budgets)
    .where(
      and(
        eq(budgets.workspaceId, ws.workspaceId),
        // One book's caps when the context names one; every cap in the workspace otherwise.
        ...(ws.bookId ? [sql`${budgets.categoryAccountId} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})`] : []),
      ),
    );

  const overrides = await database.db
    .select({ budgetId: budgetOverrides.budgetId, amountMinor: budgetOverrides.amountMinor })
    .from(budgetOverrides)
    .where(and(eq(budgetOverrides.workspaceId, ws.workspaceId), eq(budgetOverrides.month, month)));
  const overrideOf = new Map(overrides.map((row) => [row.budgetId, row.amountMinor]));
  const amountsOf = await amountsByBudget(database, ws, rows);

  // The month's days, and its bills by weeks, only when an amount is counted by them (a day or a week).
  const counted = [...amountsOf.values()].flat().filter((amount) => !amount.share && (amount.frequency === 'daily' || amount.frequency === 'weekly'));
  const calendar = counted.length > 0 ? await budgetMonthOf(database, ws, month, counted.some((amount) => amount.frequency === 'weekly')) : null;
  const period = calendar?.period ?? monthPeriod(month);

  // Each sinking fund as this month reads it (0140): a fund that has begun makes its amount the month's mark.
  const fundReads = new Map<string, BudgetFundRead>();
  if ([...amountsOf.values()].some((list) => list.some((amount) => amount.fund || Object.keys(amount.fundPins).length > 0))) {
    const [money, monthStart] = await Promise.all([bookMoneyFor(database, ws), monthStartFor(database, ws)]);
    const currentMonth = periodMonthOf(isoDate(), monthStart);
    const spent = fundSpendingReader(database, ws);
    for (const row of rows) {
      for (const amount of amountsOf.get(row.id)!) {
        const facts = fundFactsOf(amount, { fund: amount.fund, pins: amount.fundPins }, money.currency);
        if (facts) fundReads.set(amount.id, await readBudgetFund(facts, row.categoryAccountId, month, currentMonth, spent));
      }
    }
  }

  // Bills saving up in their own fund: an amount copied from one follows it (one page only), as does an amount whose own
  // fund moved to a bill (4A) — the bill found in its category, copied from or not.
  // Only a fund in the workspace's money is one (review 3), as the sheet and the Plan read it.
  const billFunded = await billFundsInMoney(database, ws);
  const movedTo = new Map((await listBudgetFundMoves(database.db, ws)).flatMap((move) => (move.movedTo === 'bill' ? [[move.amountId, move.targetId] as const] : [])));
  /** The bill saving up in its own fund an amount follows, or null. */
  const fundFollowedBill = (amount: { id: string; copiedFromTemplateId: string | null }): string | null => {
    if (amount.copiedFromTemplateId !== null && billFunded.has(amount.copiedFromTemplateId)) return amount.copiedFromTemplateId;
    const moved = movedTo.get(amount.id);
    return moved !== undefined && billFunded.has(moved) ? moved : null;
  };
  const fixedOf = new Map(
    rows.map((row) => {
      const amounts = amountsOf.get(row.id)!;
      const figure = amounts.filter((amount) => !amount.share).map((amount) => {
        const fundMonth = fundReads.get(amount.id)?.month;
        if (fundMonth) return fundMonth.markMinor;
        const bill = calendar && amount.frequency === 'weekly' ? followedBill(calendar, row.categoryAccountId, { frequency: 'weekly', everyWeeks: amount.every ?? 1 }) : undefined;
        return amountMonthMinor(amount, month, period, bill?.dates ?? null);
      });
      return [row.id, figure] as const;
    }),
  );

  // Only a month with a share in it needs the take-home and the tree; every other month reads as it always has.
  let resolved: ReturnType<typeof resolveCaps> | null = null;
  let shareFigure: (row: (typeof rows)[number], share: BudgetShare) => number = () => 0;
  if (rows.some((row) => amountsOf.get(row.id)!.some((amount) => amount.share))) {
    const [income, money, parents] = await Promise.all([
      budgetTakeHome(database, ws, month),
      bookMoneyFor(database, ws),
      database.db.select({ id: accounts.id, parentId: accounts.parentId }).from(accounts).where(eq(accounts.workspaceId, ws.workspaceId)),
    ]);
    const parentOf = new Map(parents.map((row) => [row.id, row.parentId]));
    resolved = resolveCaps(
      rows.map((row) => ({
        categoryId: row.categoryAccountId,
        planMinor: sum(fixedOf.get(row.id)!),
        overrideMinor: overrideOf.get(row.id) ?? null,
        share: null,
        shareParts: amountsOf
          .get(row.id)!
          .filter((amount) => amount.share)
          .map((amount) => ({ share: amount.share!, savedMinor: amount.amountMinor })),
      })),
      (id) => parentOf.get(id) ?? null,
      income.amountMinor,
      money.currency,
    );
    const capped = new Set(rows.map((row) => row.categoryAccountId));
    // One % amount's own figure this month, as resolveCaps counted it into its budget.
    shareFigure = (row, share) => {
      if (share.basis === 'take-home') return shareOfMinor(income.amountMinor, share.bp, money.currency);
      const parentId = parentOf.get(row.categoryAccountId) ?? null;
      const parent = parentId && capped.has(parentId) ? resolved!.get(parentId) : undefined;
      return parent ? shareOfMinor(parent.amountMinor, share.bp, money.currency) : -1;
    };
  }

  return rows.map((row) => {
    const override = overrideOf.get(row.id);
    const amounts = amountsOf.get(row.id)!;
    const fixed = fixedOf.get(row.id)!;
    let next = 0;
    const listed: BudgetAmountRow[] = amounts.map((amount) => {
      const fundRead = fundReads.get(amount.id) ?? null;
      const fundBillId = !amount.fund && amount.frequency === 'months' ? fundFollowedBill(amount) : null;
      if (!amount.share) return { ...amount, monthMinor: fixed[next++]!, fundRead, ...(fundBillId ? { billFund: true, fundBillId } : {}) };
      const figure = shareFigure(row, amount.share);
      return { ...amount, monthMinor: figure < 0 ? amount.amountMinor : figure, fundRead };
    });
    const plan = listed.reduce((total, amount) => total + amount.monthMinor, 0);
    const figure = resolved?.get(row.categoryAccountId);
    const planMinor = figure?.planMinor ?? plan;
    const legacy = legacyOf(amounts);
    const unit = legacy.unit;
    return {
      id: row.id,
      categoryAccountId: row.categoryAccountId,
      planMinor,
      amountMinor: figure?.amountMinor ?? override ?? planMinor,
      overridden: override !== undefined,
      frequency: unit?.frequency ?? 'monthly',
      amountAsSetMinor: unit?.amountAsSetMinor ?? legacy.amountMinor,
      everyWeeks: unit?.frequency === 'weekly' ? (unit.everyWeeks ?? 1) : null,
      startsOn: unit?.frequency === 'weekly' && (unit.everyWeeks ?? 1) > 1 ? unit.startsOn : null,
      share: legacy.share,
      amounts: listed,
      averageMinor: listed.reduce((total, amount) => total + (amount.share ? amount.monthMinor : amount.fundRead ? amount.fundRead.planMinor : amountAverageMinor(amount)), 0),
      setAsideMinor: listed.reduce((total, amount) => total + (amount.fundRead?.month?.markMinor ?? 0), 0),
      fundPaidMinor: listed.reduce((total, amount) => total + (amount.fundRead?.month?.paidMinor ?? 0), 0),
    };
  });
}

/** What a month's sinking funds change in its category totals: per funded category, the month's mark less what the fund paid. */
export interface FundRow {
  accountId: string;
  amountBaseMinor: number;
}

/**
 * Each month's fund rows, read as `listBudgets` reads them for that month (its `setAsideMinor` less its
 * `fundPaidMinor`, per budget): the change a budget's sinking funds make to the month's category totals — the mark counted
 * as spent, what the fund paid not counted again. Read once for a run of months; a month with no fund in it has none.
 */
export async function fundRowsIn(database: Database, ws: WorkspaceContext, months: readonly string[]): Promise<Map<string, FundRow[]>> {
  const out = new Map<string, FundRow[]>(months.map((month) => [month, []]));
  if (months.length === 0) return out;
  for (const month of months) assertMonth(month);
  // A budget's fund moved to its bill or a goal (owner, 7 Dec 2026, C4): its months up to the move read as its fund read
  // them — from the move's record, the budget kept or removed — and never also from what the amount keeps.
  const history = await movedFundHistoryOn(database, ws);
  const movedUntil = history ? await movedUntilOf(database, ws) : new Map<string, string>();
  const add = (month: string, accountId: string, minor: number) => {
    const list = out.get(month)!;
    const row = list.find((each) => each.accountId === accountId);
    if (row) row.amountBaseMinor += minor;
    else list.push({ accountId, amountBaseMinor: minor });
  };
  if (history) for (const at of await movedFundMonths(database, ws, months)) if (at.markMinor !== 0 || at.paidMinor !== 0) add(at.month, at.categoryId, at.markMinor - at.paidMinor);
  const rows = await database.db
    .select({ id: budgets.id, categoryAccountId: budgets.categoryAccountId, amountMinor: budgets.amountMinor })
    .from(budgets)
    .where(
      and(
        eq(budgets.workspaceId, ws.workspaceId),
        ...(ws.bookId ? [sql`${budgets.categoryAccountId} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})`] : []),
      ),
    );
  if (rows.length === 0) return out;
  const amountsOf = await amountsByBudget(database, ws, rows);
  if (![...amountsOf.values()].some((list) => list.some((amount) => amount.fund || Object.keys(amount.fundPins).length > 0))) return out;
  const [money, monthStart] = await Promise.all([bookMoneyFor(database, ws), monthStartFor(database, ws)]);
  const currentMonth = periodMonthOf(isoDate(), monthStart);
  // One reader for every month: each due month's spending is read once.
  const spent = fundSpendingReader(database, ws);
  for (const month of months) {
    for (const row of rows) {
      let markMinor = 0;
      let paidMinor = 0;
      for (const amount of amountsOf.get(row.id)!) {
        if (month <= (movedUntil.get(amount.id) ?? '')) continue;
        const facts = fundFactsOf(amount, { fund: amount.fund, pins: amount.fundPins }, money.currency);
        if (!facts) continue;
        const read = (await readBudgetFund(facts, row.categoryAccountId, month, currentMonth, spent)).month;
        markMinor += read?.markMinor ?? 0;
        paidMinor += read?.paidMinor ?? 0;
      }
      if (markMinor !== 0 || paidMinor !== 0) add(month, row.categoryAccountId, markMinor - paidMinor);
    }
  }
  return out;
}

const sum = (figures: readonly number[]) => figures.reduce((a, b) => a + b, 0);

interface UnitRow {
  budgetId: string;
  frequency: Exclude<BudgetFrequency, 'monthly'>;
  amountAsSetMinor: number;
  everyWeeks: number | null;
  startsOn: string | null;
}

/** The workspace's budgets kept in another unit than a month (no row: monthly), with how a week repeats once 0129 ran. */
async function unitsOf(database: Database, ws: WorkspaceContext): Promise<UnitRow[]> {
  if (!(await healthTablesExist(database.db))) return [];
  if (await budgetRepeatColumnsExist(database.db)) {
    return database.db
      .select({
        budgetId: budgetFrequencies.budgetId,
        frequency: budgetFrequencies.frequency,
        amountAsSetMinor: budgetFrequencies.amountAsSetMinor,
        everyWeeks: budgetFrequencies.everyWeeks,
        startsOn: budgetFrequencies.startsOn,
      })
      .from(budgetFrequencies)
      .where(eq(budgetFrequencies.workspaceId, ws.workspaceId));
  }
  const rows = await database.db
    .select({ budgetId: budgetFrequencies.budgetId, frequency: budgetFrequencies.frequency, amountAsSetMinor: budgetFrequencies.amountAsSetMinor })
    .from(budgetFrequencies)
    .where(eq(budgetFrequencies.workspaceId, ws.workspaceId));
  return rows.map((row) => ({ ...row, everyWeeks: null, startsOn: null }));
}

/** What the columns from before amounts hold for each budget of the workspace (budgets.amount_minor, its unit, its share). */
async function legacyBudgetsOf(database: Database, ws: WorkspaceContext, rows: readonly { id: string; amountMinor: number }[]): Promise<Map<string, LegacyBudget>> {
  const unitOf = new Map((await unitsOf(database, ws)).map((row) => [row.budgetId, row]));
  const shares = (await budgetSharesExist(database.db))
    ? await database.db
        .select({ budgetId: budgetShares.budgetId, basis: budgetShares.basis, shareBp: budgetShares.shareBp })
        .from(budgetShares)
        .where(eq(budgetShares.workspaceId, ws.workspaceId))
    : [];
  const shareOf = new Map(shares.map((row) => [row.budgetId, { basis: row.basis, bp: row.shareBp } satisfies BudgetShare]));
  return new Map(
    rows.map((row) => {
      const unit = unitOf.get(row.id);
      const share = shareOf.get(row.id) ?? null;
      return [
        row.id,
        {
          amountMinor: row.amountMinor,
          // A share wins over a unit, as it always did: a % is a month's figure.
          unit: unit && !share ? { frequency: unit.frequency, amountAsSetMinor: unit.amountAsSetMinor, everyWeeks: unit.everyWeeks, startsOn: unit.startsOn } : null,
          share,
        },
      ];
    }),
  );
}

/**
 * Each budget's amounts, in the sheet's order (0138). A budget with no rows here (a database before 0138), or whose rows
 * no longer come to what the columns before hold (a phone on an older build changed it since; core `sameLegacy`), is the
 * one amount those columns hold, under the budget's own id.
 */
async function amountsByBudget(
  database: Database,
  ws: WorkspaceContext,
  rows: readonly { id: string; amountMinor: number }[],
): Promise<Map<string, Omit<BudgetAmountRow, 'monthMinor' | 'fundRead'>[]>> {
  const funds = await storedBudgetFunds(database.db, ws);
  const sides = await amountSidesOf(database.db, ws);
  const stored = (await budgetAmountsExist(database.db))
    ? await database.db.select().from(budgetAmounts).where(eq(budgetAmounts.workspaceId, ws.workspaceId)).orderBy(budgetAmounts.sortOrder, budgetAmounts.id)
    : [];
  const byBudget = new Map<string, Omit<BudgetAmountRow, 'monthMinor' | 'fundRead'>[]>();
  for (const row of stored) {
    const list = byBudget.get(row.budgetId) ?? [];
    list.push({
      id: row.id,
      amountMinor: row.amountMinor,
      share: row.shareBasis && row.shareBp ? { basis: row.shareBasis, bp: row.shareBp } : null,
      frequency: row.frequency,
      every: row.everyN,
      startsOn: row.startsOn,
      startsIn: row.startsIn,
      copiedFromTemplateId: row.copiedFromTemplateId,
      side: row.frequency === 'months' ? (sides.get(row.id) ?? null) : null,
      fund: funds.get(row.id)?.fund ?? null,
      fundPins: funds.get(row.id)?.pins ?? {},
    });
    byBudget.set(row.budgetId, list);
  }
  // The columns before are the truth wherever the amounts no longer come to them: a phone on an older build changed the
  // budget (it writes only those), or nothing was ever stored here.
  const legacy = await legacyBudgetsOf(database, ws, rows);
  for (const row of rows) {
    const held = byBudget.get(row.id);
    const columns = legacy.get(row.id)!;
    if (held && sameLegacy(legacyOf(held), columns)) continue;
    byBudget.set(row.id, [{ ...amountOfLegacy(columns), id: row.id, copiedFromTemplateId: null, fund: null, fundPins: {} }]);
  }
  return byBudget;
}

/** A budget month's days, and each category's bills by weeks with their due dates inside them. */
export interface BudgetMonth {
  period: BudgetPeriod;
  bills: Readonly<Record<string, readonly WeeklyBillDates[]>>;
}

/**
 * The days `month` covers in this workspace (by its "Month starts on"), and the due dates in them of every bill by
 * weeks: what a budget by days or weeks is counted against, on the Budget page and in the forms that set one.
 */
export async function budgetMonthOf(database: Database, ws: WorkspaceContext, month: string, withBills = true): Promise<BudgetMonth> {
  assertMonth(month);
  const period = monthPeriod(month, await monthStartFor(database, ws));
  const bills = withBills ? await weeklyBillDatesIn(database, ws, period.from, period.to) : new Map<string, WeeklyBillDates[]>();
  return { period, bills: Object.fromEntries(bills) };
}

/**
 * The bill a budget by weeks follows: the category's first bill by the same weeks (a weekly bill for a week, every 3
 * weeks for every 3 weeks), whose due dates are then the budget's. None for a day, or a category without one.
 */
export function followedBill(month: BudgetMonth, categoryId: string, repeat: Pick<BudgetRepeat, 'frequency' | 'everyWeeks'>): WeeklyBillDates | undefined {
  if (repeat.frequency !== 'weekly') return undefined;
  const gap = repeat.everyWeeks ?? 1;
  return (month.bills[categoryId] ?? []).find((bill) => bill.everyWeeks === gap);
}
