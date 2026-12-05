import type { ExpenseTemplateRow, SaveExpenseTemplateInput } from '@expanses/db';
import { billEveryChoice, everyChoiceRepeat } from '../bills/bill-every';
import { MONTHLY_EVERY_HEADER, YEARLY_EVERY_HEADER } from './frequency-form';

/*
 * The T4 sheet's form (owner, 5 Dec 2026): a bill's own Amount, Every and Paid in (or due day), edited from its line in
 * Spending and saved on the bill itself — one value in both places. Pure, so what is written is tested apart.
 */

/**
 * Every, as the sheet offers it (the bill's Every list, P4): a bill not monthly stays not monthly — "every N months"
 * (m-N, the Monthly budget's) or "N times a year" (t-N, "yearly" once; the Yearly budget's), or the gap it has
 * ("months"); a monthly bill stays monthly.
 */
export type EveryChoice = string;

/** The two headed groups of a not-monthly bill's Every list (P4). */
export const EVERY_GROUPS: readonly { header: string; choices: readonly EveryChoice[] }[] = [
  { header: MONTHLY_EVERY_HEADER, choices: ['m-2', 'm-3', 'm-6'] },
  { header: YEARLY_EVERY_HEADER, choices: ['yearly', 't-2', 't-3', 't-4'] },
];

/** "Once a year", "Twice a year", "3 months", "5 months". */
export function everyChoiceWord(choice: EveryChoice, every?: number | null): string {
  if (choice === 'yearly') return 'Once a year';
  if (choice === 'monthly') return 'Month';
  if (choice === 'weeks') return 'Week';
  if (choice === 't-2') return 'Twice a year';
  const times = /^t-(\d+)$/.exec(choice);
  if (times) return `${times[1]} times a year`;
  const months = /^m-(\d+)$/.exec(choice);
  if (months) return `${months[1]} months`;
  return `${every ?? ''} months`;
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
  const every = billEveryChoice(bill);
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
  const picked = everyChoiceRepeat(form.every);
  const every = picked.repeat === 'months' ? (picked.every ?? bill.repeatEvery) : null;
  return {
    ...base,
    dayOfMonth: day,
    payByDay: null,
    repeat: every === null ? 'yearly' : 'months',
    repeatMonth: form.month,
    repeatEvery: every,
    repeatSide: form.every.startsWith('m-') ? 'monthly' : null,
    ...(fundAccountId ? { fund: { accountId: fundAccountId, monthlyMinor: null } } : {}),
  };
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * The T4 sheet's grey line for a bill saving up: "200.000 a month until September · into City Savings" — the fund's own
 * month by the plan (as the Plan's Sinking funds row), never this month's line on Spending, which also carries months
 * not put by (review fix 2).
 */
export function asideLineWords(
  fund: { planSavedMinor: number; closedMinor: number; targetMinor: number; dueMonth: string; accountName: string },
  format: (minor: number) => string,
): string {
  const month = Math.max(0, fund.planSavedMinor - Math.min(fund.targetMinor, fund.closedMinor));
  return `${format(month)} a month until ${MONTH_NAMES[Number(fund.dueMonth.slice(5, 7)) - 1]} · into ${fund.accountName}`;
}
