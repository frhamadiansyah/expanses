import type { ExpenseTemplateRow, SaveExpenseTemplateInput } from '@expanses/db';

/*
 * The T4 sheet's form (owner, 5 Dec 2026): a bill's own Amount, Every and Paid in (or due day), edited from its line in
 * Spending and saved on the bill itself — one value in both places. Pure, so what is written is tested apart.
 */

/** Every, as the sheet offers it: a bill saving up stays every few months or a year; a monthly bill stays monthly. */
export type EveryChoice = 'monthly' | 'weeks' | 'yearly' | `months-${number}`;

export const EVERY_CHOICES: readonly EveryChoice[] = ['yearly', 'months-6', 'months-4', 'months-3', 'months-2', 'months-5', 'months-7', 'months-8', 'months-9', 'months-10', 'months-11'];

/** "Year", "6 months". */
export function everyChoiceWord(choice: EveryChoice): string {
  if (choice === 'yearly') return 'Year';
  if (choice === 'monthly') return 'Month';
  if (choice === 'weeks') return 'Week';
  return `${choice.slice('months-'.length)} months`;
}

export interface BillLineForm {
  amount: string;
  every: EveryChoice;
  /** 1–12: the month it is paid in (yearly), or first paid in (every few months). */
  month: number;
  /** A monthly bill's due day: its pay-by day when it has one, else the day it comes out. */
  day: number;
}

/** The form as the bill stands. */
export function billLineEdit(bill: ExpenseTemplateRow, format: (minor: number) => string): BillLineForm {
  const every: EveryChoice = bill.repeat === 'yearly' ? 'yearly' : bill.repeat === 'months' ? `months-${bill.repeatEvery ?? 3}` : bill.repeat === 'weeks' ? 'weeks' : 'monthly';
  return {
    amount: bill.amountMinor === null ? '' : format(bill.amountMinor),
    every,
    month: bill.repeatMonth ?? 1,
    day: bill.repeat === 'monthly' ? (bill.payByDay ?? bill.dayOfMonth) : bill.dayOfMonth,
  };
}

/**
 * What to save, or null when nothing changed (so a fund's typed monthly figure is never worked out again for nothing).
 * Everything not on the sheet is sent as stored. A bill saving up sends its fund's account again with no figure, as the
 * bill page does on Save: a new amount or month works its monthly figure out afresh, the fund and its months kept.
 */
export function billLineSaved(bill: ExpenseTemplateRow, form: BillLineForm, amountMinor: number | null, fundAccountId: string | null): SaveExpenseTemplateInput | null {
  const was = billLineEdit(bill, String);
  const notMonthly = form.every !== 'monthly' && form.every !== 'weeks';
  const changed = amountMinor !== bill.amountMinor || form.every !== was.every || (notMonthly && form.month !== was.month) || (form.every === 'monthly' && form.day !== was.day);
  if (!changed) return null;
  if (fundAccountId && amountMinor === null) throw new Error('A sinking fund needs a fixed amount');
  const base = { id: bill.id, name: bill.name, categoryAccountId: bill.categoryAccountId, moneyAccountId: bill.moneyAccountId, amountMinor };
  if (form.every === 'weeks') return { ...base, dayOfMonth: bill.dayOfMonth, payByDay: bill.payByDay };
  if (form.every === 'monthly') {
    return bill.payByDay !== null ? { ...base, dayOfMonth: bill.dayOfMonth, payByDay: form.day } : { ...base, dayOfMonth: form.day, payByDay: null };
  }
  // A bill not monthly has one date, its due-by day, as the bill page saves it.
  const day = bill.payByDay !== null && bill.payByDay >= bill.dayOfMonth ? bill.payByDay : bill.dayOfMonth;
  const every = form.every === 'yearly' ? null : Number(form.every.slice('months-'.length));
  return {
    ...base,
    dayOfMonth: day,
    payByDay: null,
    repeat: every === null ? 'yearly' : 'months',
    repeatMonth: form.month,
    repeatEvery: every,
    ...(fundAccountId ? { fund: { accountId: fundAccountId, monthlyMinor: null } } : {}),
  };
}
