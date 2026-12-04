import { amountAverageMinor, type BudgetAmount, amountMonthMinor, bpOf, dueMonthsOfYear, formatBp, isoDate, parseMajor, parsePercentBp, shareOfMinor } from '@expanses/core';
import { type BudgetAmountInput, type BudgetAmountRow, type BudgetMonth, type BudgetRow, followedBill } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';
import { type AmountUnit, amountRepeatOf, amountUnitOf, isAmountWeeksUnit, isMonthsUnit } from './frequency-form';
import { type ShareBase, toAmount } from './share-form';

/** What a budget's sheet opens on, as one string: its amounts, its shares and whether this month has its own figure. */
export function budgetSignature(row: BudgetRow | undefined): string {
  if (!row) return 'none';
  return `${row.overridden ? row.amountMinor : '-'}:${row.amounts.map((a) => `${a.id}/${a.amountMinor}/${a.frequency}/${a.every ?? ''}/${a.startsIn ?? ''}/${a.startsOn ?? ''}/${a.share?.basis ?? ''}${a.share?.bp ?? ''}`).join(',')}`;
}

/** What the field holds and what it is typed as: the part of the form a switch changes. */
interface Shown {
  mode: 'amount' | 'share';
  amount: string;
  /** What the amount is typed per: a unit, every few weeks or every few months. */
  frequency: AmountUnit;
  thisMonthOnly: boolean;
}

/**
 * One amount of a budget while the sheet is open (a budget of one amount is the whole sheet): the figure as typed, what
 * it is typed as, and — on the sheet of one amount — whether it is this month's alone.
 */
export interface CapForm extends Shown {
  /**
   * The plan's: an amount in its unit, or a %. Just this month never changes it: while that is on, the field holds
   * the month's Rp figure and the % control is hidden, and turning it off gives the plan back in its own mode.
   */
  mode: 'amount' | 'share';
  /** The stored amount this is, or null for one not saved yet. */
  id: string | null;
  /** YYYY-MM-DD: the day every few weeks is counted from — the amount's own, else the day the sheet opened. */
  startsOn: string;
  /** YYYY-MM: the month every few months is first due in — the amount's own, else the month on screen. */
  startsIn: string;
  /** A Quarter or a Year kept from before amounts, spread over every month until a Starts in is chosen. */
  spread: boolean;
  /** The bill its amount and repeat were copied from, for the "Copied from the … bill" note; never a link. */
  copiedFrom: string | null;
  /**
   * Its sinking fund's account (0140), or null for None. Only an amount every few months with a Starts in keeps one; any
   * other saves None.
   */
  fundAccountId: string | null;
  /** The Sinking fund row was answered on the sheet: until then an amount copied from a bill that saves up shows that fund. */
  fundPicked: boolean;
  /**
   * Already saved (owner, 3 Dec 2026): money in the fund's account reserved for it from the day it is saved, never counted
   * in a month's budget. As typed; empty is nothing. The stored figure, or empty for a new fund.
   */
  fundOpening: string;
  /** Already saved was typed on the sheet: until then an amount copied from a bill that saves up shows what it saved. */
  openingTyped: boolean;
  /** Something was typed, picked or switched since the sheet opened. */
  touched: boolean;
  /** What was shown before the last switch, while nothing has been typed since: switching back gives it back exactly. */
  before: Shown | null;
}

/** One amount as it opens: a stored one as saved, or an empty one typed per month. */
export function openLine(amount: Omit<BudgetAmountRow, 'monthMinor' | 'fund' | 'fundRead' | 'fundPins'> & Partial<Pick<BudgetAmountRow, 'fund'>> | undefined, currency: string, month: string, today: string = isoDate()): CapForm {
  return {
    mode: amount?.share ? 'share' : 'amount',
    amount: !amount ? '' : amount.share ? formatBp(amount.share.bp) : bareFigure(amount.amountMinor, currency),
    frequency: amount ? amountUnitOf(amount) : 'monthly',
    thisMonthOnly: false,
    id: amount?.id ?? null,
    startsOn: amount?.startsOn ?? today,
    startsIn: amount?.startsIn ?? month,
    spread: amount?.frequency === 'months' && amount.startsIn === null,
    copiedFrom: amount?.copiedFromTemplateId ?? null,
    fundAccountId: amount?.fund?.accountId ?? null,
    fundPicked: false,
    fundOpening: amount?.fund && amount.fund.openingMinor > 0 ? bareFigure(amount.fund.openingMinor, currency) : '',
    openingTyped: false,
    touched: false,
    before: null,
  };
}

/**
 * What is typed into the Cap row to begin with: this month's own figure when it has one, else the plan as it was typed
 * — its share, for a budget set as a %.
 */
function startingFigure(row: BudgetRow | undefined, thisMonthOnly: boolean, currency: string): string {
  if (!row) return '';
  if (thisMonthOnly) return bareFigure(row.amountMinor, currency);
  const first = row.amounts[0];
  if (first?.share) return formatBp(first.share.bp);
  return bareFigure(first?.amountMinor ?? row.amountAsSetMinor, currency);
}

/** The sheet as it opens on a category's budget of one amount, or on none. */
export function openForm(row: BudgetRow | undefined, currency: string, today: string = isoDate(), month: string = today.slice(0, 7)): CapForm {
  const thisMonthOnly = Boolean(row?.overridden);
  return { ...openLine(row?.amounts[0], currency, month, today), thisMonthOnly, amount: startingFigure(row, thisMonthOnly, currency) };
}

/**
 * A switch from `form` to `next`, remembered. Back to what was shown before the last switch, with nothing typed since,
 * the figure comes back exactly as it was rather than converted twice: a % holds only two decimals.
 */
function remembered(form: CapForm, next: CapForm): CapForm {
  const shown: Shown = { mode: form.mode, amount: form.amount, frequency: form.frequency, thisMonthOnly: form.thisMonthOnly };
  const back = form.before && form.before.mode === next.mode && form.before.thisMonthOnly === next.thisMonthOnly ? form.before : null;
  return { ...next, ...(back ? { amount: back.amount, frequency: back.frequency } : {}), before: shown };
}

/** The amount the form holds, as core reads it; null while the figure cannot be read. A % is not one. */
function amountOfForm(form: CapForm, currency: string): BudgetAmount | null {
  try {
    const { frequency, every } = amountRepeatOf(form.frequency);
    return {
      amountMinor: parseMajor(form.amount, currency),
      share: null,
      frequency,
      every,
      startsOn: isAmountWeeksUnit(form.frequency) ? form.startsOn : null,
      startsIn: isMonthsUnit(form.frequency) && !form.spread ? form.startsIn : null,
    };
  } catch {
    return null;
  }
}

/** A typed amount as its share of the basis: the share its average month is. Empty when it cannot be read. */
function percentOf(form: CapForm, base: ShareBase, currency: string): string {
  const amount = amountOfForm(form, currency);
  const bp = amount === null ? null : bpOf(amountAverageMinor(amount), base.minor);
  return bp === null ? '' : formatBp(bp);
}

/**
 * Amount ↔ %. Switching converts what is typed, so nothing is lost: 1.800.000 of a 12.000.000 take-home is 15%. An
 * amount is read by its average month whatever its unit, and a % comes back as a month's figure.
 */
export function switchMode(form: CapForm, next: 'amount' | 'share', base: ShareBase, currency: string): CapForm {
  if (next === form.mode) return form;
  const amount = next === 'share' ? percentOf(form, base, currency) : toAmount(form.amount, base, currency);
  return remembered(form, { ...form, touched: true, amount, frequency: 'monthly', mode: next });
}

/**
 * Just this month on or off; the plan's mode stays as it is. On, the field holds the month's figure: as stored when
 * nothing was typed, else what is typed, a % as the amount it comes to. Off, it holds the plan again: as stored when
 * nothing was typed, else the month's figure carried back, as its % for a plan that is a %.
 */
export function switchMonth(form: CapForm, on: boolean, row: BudgetRow | undefined, base: ShareBase, currency: string): CapForm {
  if (on === form.thisMonthOnly) return form;
  const share = form.mode === 'share';
  const monthly = { ...form, frequency: 'monthly' as const, spread: false };
  const carried = on ? (share ? toAmount(form.amount, base, currency) : form.amount) : share ? percentOf(monthly, base, currency) : form.amount;
  return remembered(form, { ...form, thisMonthOnly: on, amount: form.touched ? carried : startingFigure(row, on, currency) });
}

/** A figure typed into the field. */
export function typeFigure(form: CapForm, amount: string): CapForm {
  return { ...form, touched: true, amount, before: null };
}

/** The unit the amount is typed in. Another unit than the one it was kept in spread is due in its months. */
export function setUnit(form: CapForm, frequency: AmountUnit): CapForm {
  return { ...form, frequency, spread: form.spread && frequency === form.frequency, touched: true, before: null };
}

/** The day every few weeks is counted from. */
export function setStart(form: CapForm, startsOn: string): CapForm {
  return { ...form, startsOn, touched: true };
}

/** The month every few months is first due in; '' keeps a Quarter or a Year kept from before spread over the months. */
export function setStartsIn(form: CapForm, startsIn: string): CapForm {
  return startsIn === '' ? { ...form, spread: true, touched: true } : { ...form, startsIn, spread: false, touched: true };
}

/**
 * A chip's figure into the Cap row. The figures are a month's, so the unit becomes Month and the plan an amount —
 * unless Just this month is on, where the field is already the month's figure and the plan keeps its mode. Nothing is
 * saved yet.
 */
export function takeFigure(form: CapForm, minor: number, currency: string): CapForm {
  return { ...form, touched: true, mode: form.thisMonthOnly ? form.mode : 'amount', frequency: 'monthly', spread: false, amount: bareFigure(minor, currency), before: null };
}

/** A recurring bill as the strip over the keyboard offers it: its amount and repeat, ready to copy. */
export interface BillSuggestion {
  templateId: string;
  name: string;
  amountMinor: number;
  unit: AmountUnit;
  /** YYYY-MM for every few months and a year; YYYY-MM-DD for every few weeks. */
  startsIn: string | null;
  startsOn: string | null;
}

/** A bill's amount and repeat copied into the amount (Every and Starts in with it). Nothing links the two after. */
export function takeBill(form: CapForm, bill: BillSuggestion, currency: string): CapForm {
  return {
    ...form,
    touched: true,
    mode: 'amount',
    amount: bareFigure(bill.amountMinor, currency),
    frequency: bill.unit,
    startsIn: bill.startsIn ?? form.startsIn,
    startsOn: bill.startsOn ?? form.startsOn,
    spread: false,
    copiedFrom: bill.templateId,
    before: null,
  };
}

/** The amount as it is saved; throws, in words, when the field cannot be read. */
export function amountInputOf(form: CapForm, base: ShareBase, currency: string): BudgetAmountInput {
  const sharing = form.mode === 'share';
  // The empty box is the one refusal `parseMajor` has no words for, so it is worded here.
  if (!form.amount.trim()) throw new Error(sharing ? 'The share is empty — type a %' : 'The cap is empty — type a figure');
  const kept = { ...(form.id ? { id: form.id } : {}), copiedFromTemplateId: form.copiedFrom };
  if (sharing) {
    const bp = parsePercentBp(form.amount);
    return { ...kept, amountMinor: shareOfMinor(base.minor, bp, currency), frequency: 'monthly', share: { basis: base.basis, bp } };
  }
  const minor = parseMajor(form.amount, currency);
  const { frequency, every } = amountRepeatOf(form.frequency);
  if (frequency === 'weekly') return { ...kept, amountMinor: minor, frequency, every, ...(every !== null && every > 1 ? { startsOn: form.startsOn } : {}) };
  if (frequency === 'months') {
    const fund = form.spread || !form.fundAccountId ? null : { accountId: form.fundAccountId, openingMinor: openingOf(form, currency) };
    return { ...kept, amountMinor: minor, frequency, every, startsIn: form.spread ? null : form.startsIn, fund };
  }
  return { ...kept, amountMinor: minor, frequency };
}

/**
 * What ✓ writes on the sheet of one amount: this month's own figure, or the plan — its one amount, as a % or in its
 * unit. Throws, in words, when the field cannot be read.
 */
export function savedOf(form: CapForm, base: ShareBase, currency: string): { kind: 'month'; amountMinor: number } | { kind: 'plan'; amount: BudgetAmountInput } {
  if (form.thisMonthOnly) {
    if (!form.amount.trim()) throw new Error('The cap is empty — type a figure');
    return { kind: 'month', amountMinor: parseMajor(form.amount, currency) };
  }
  return { kind: 'plan', amount: amountInputOf(form, base, currency) };
}

/** Where an amount is counted: the month on screen, its days and bills by weeks, and the category. */
export interface LineMonth {
  month: string;
  calendar: BudgetMonth | null;
  categoryId: string;
}

/**
 * What an amount as typed comes to in the month on screen (due or not, a day or a week counted by its days or dates),
 * and its average month; a % is its share of the basis in both. Zeros while the figure cannot be read.
 */
export function lineFigures(form: CapForm, base: ShareBase, currency: string, at: LineMonth): { monthMinor: number; averageMinor: number } {
  if (form.mode === 'share') {
    try {
      const minor = shareOfMinor(base.minor, parsePercentBp(form.amount), currency);
      return { monthMinor: minor, averageMinor: minor };
    } catch {
      return { monthMinor: 0, averageMinor: 0 };
    }
  }
  const amount = amountOfForm(form, currency);
  if (!amount) return { monthMinor: 0, averageMinor: 0 };
  const period = at.calendar?.period ?? { from: `${at.month}-01`, to: `${at.month}-28` };
  const bill = at.calendar && amount.frequency === 'weekly' ? followedBill(at.calendar, at.categoryId, { frequency: 'weekly', everyWeeks: amount.every ?? 1 }) : undefined;
  const counted = amount.frequency === 'daily' || amount.frequency === 'weekly';
  // Without the month's days a day or a week reads as its average month.
  const monthMinor = counted && !at.calendar ? amountAverageMinor(amount) : amountMonthMinor(amount, at.month, period, bill?.dates ?? null);
  return { monthMinor, averageMinor: amountAverageMinor(amount) };
}

/** A recurring bill as the budget sheet reads it (`ExpenseTemplateRow`). */
export interface BillForSuggestion {
  id: string;
  name: string;
  categoryAccountId: string;
  moneyAccountId: string;
  amountMinor: number | null;
  active: boolean;
  dayOfMonth: number;
  startsMonth: string;
  currency: string | null;
  repeat: 'monthly' | 'yearly' | 'months' | 'weeks';
  repeatMonth: number | null;
  repeatEvery: number | null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A bill's repeat as an amount's, or null when the Every list has none for it (every 4 or 5 months, say). Every few
 * months and a year start in their first month of the year on screen (`month`), the same months as the bill's.
 */
function unitOfBill(bill: BillForSuggestion, month: string): Pick<BillSuggestion, 'unit' | 'startsIn' | 'startsOn'> | null {
  const year = month.slice(0, 4);
  const firstIn = (every: number, repeatMonth: number) => `${year}-${pad(dueMonthsOfYear(every, `${year}-${pad(repeatMonth)}`)[0]!)}`;
  if (bill.repeat === 'monthly') return { unit: 'monthly', startsIn: null, startsOn: null };
  if (bill.repeat === 'yearly' && bill.repeatMonth) return { unit: 'yearly', startsIn: firstIn(12, bill.repeatMonth), startsOn: null };
  if (bill.repeat === 'months' && bill.repeatMonth && [2, 3, 6].includes(bill.repeatEvery ?? 0)) {
    return { unit: `months-${bill.repeatEvery!}`, startsIn: firstIn(bill.repeatEvery!, bill.repeatMonth), startsOn: null };
  }
  if (bill.repeat === 'weeks' && bill.repeatEvery && bill.repeatEvery >= 1 && bill.repeatEvery <= 8) {
    return { unit: bill.repeatEvery === 1 ? 'weekly' : `weeks-${bill.repeatEvery}`, startsIn: null, startsOn: `${bill.startsMonth}-${pad(bill.dayOfMonth)}` };
  }
  return null;
}

/**
 * The category's recurring bills to offer over the keyboard while an amount is typed, in their order: each a fixed
 * amount in the budget's money, with a repeat the Every list has. One already copied into an amount of the budget
 * (`taken`) is not offered again.
 */
export function billSuggestionsOf(
  bills: readonly BillForSuggestion[],
  categoryId: string,
  currency: string,
  currencyOfAccount: (accountId: string) => string | null,
  taken: ReadonlySet<string>,
  month: string,
): BillSuggestion[] {
  return bills.flatMap((bill) => {
    if (bill.categoryAccountId !== categoryId || !bill.active || taken.has(bill.id)) return [];
    if (bill.amountMinor === null || bill.amountMinor <= 0) return [];
    if ((bill.currency ?? currencyOfAccount(bill.moneyAccountId)) !== currency) return [];
    const unit = unitOfBill(bill, month);
    return unit ? [{ templateId: bill.id, name: bill.name, amountMinor: bill.amountMinor, ...unit }] : [];
  });
}

/** "every month", "every 6 months", "every year", "every 3 weeks": a suggestion's repeat, under its name. */
export function repeatWords(unit: AmountUnit): string {
  const { frequency, every } = amountRepeatOf(unit);
  if (frequency === 'daily') return 'every day';
  if (frequency === 'monthly') return 'every month';
  if (frequency === 'weekly') return every && every > 1 ? `every ${every} weeks` : 'every week';
  return every === 12 ? 'every year' : `every ${every} months`;
}

/** Whether the form's amount can take a sinking fund: an amount (not a %) every few months with its Starts in. */
export const takesFund = (form: CapForm): boolean => !form.thisMonthOnly && form.mode === 'amount' && isMonthsUnit(form.frequency) && !form.spread;

/** The fund chosen on the sheet: an account, or null for None — which clears Already saved with it. */
export function setFund(form: CapForm, accountId: string | null): CapForm {
  return { ...form, fundAccountId: accountId, fundPicked: true, touched: true, ...(accountId === null ? { fundOpening: '', openingTyped: true } : {}) };
}

/** Already saved as typed. */
export function setOpening(form: CapForm, typed: string): CapForm {
  return { ...form, fundOpening: typed, openingTyped: true };
}

/**
 * Already saved as the sheet shows it: as typed or stored, or — for an amount copied from a bill that saves up, whose
 * fund the budget takes over (`billSavedMinor`, null otherwise) — what the bill's fund saved, until a figure is typed.
 */
export function shownOpening(form: CapForm, billSavedMinor: number | null, currency: string): string {
  if (form.openingTyped || billSavedMinor === null) return form.fundOpening;
  return billSavedMinor > 0 ? bareFigure(billSavedMinor, currency) : '';
}

/** Already saved as a figure: empty is nothing; throws, in words, when it cannot be read. */
export function openingOf(form: Pick<CapForm, 'fundOpening'>, currency: string): number {
  const typed = form.fundOpening.trim();
  if (!typed) return 0;
  try {
    return parseMajor(typed, currency);
  } catch {
    throw new Error('Already saved cannot be read — type a figure');
  }
}
