import { formatMinor, monthsUntil } from '@expanses/core';
import type { GoalEditBase, GoalRow, SaveGoalInput } from '@expanses/db';

/**
 * The goal form's decisions that are not drawing: what the save writes for Money set aside, and whether the page
 * may be saved yet.
 */

/** True when the typed figure is nothing: empty, or digits that are all noughts. */
export const isNoAmount = (typed: string) => typed.trim() === '' || Number(typed.replace(/[^\d]/g, '')) === 0;

export interface SetAsideWrite {
  accountId: string;
  /** `save` writes the figure; `remove` clears whatever the goal held there. */
  action: 'save' | 'remove';
  text: string;
}

/**
 * What saving writes: a figure for each added account that has one, and a clearing for every other eligible
 * account, so a row removed from the group (or emptied) lets go of its money.
 */
export function setAsideWrites(eligibleIds: readonly string[], added: readonly string[], text: (accountId: string) => string): SetAsideWrite[] {
  const inGroup = new Set(added);
  return eligibleIds.map((accountId) => {
    const typed = inGroup.has(accountId) ? text(accountId) : '';
    return isNoAmount(typed) ? { accountId, action: 'remove' as const, text: '' } : { accountId, action: 'save' as const, text: typed };
  });
}

/**
 * The name a goal's only payment is saved under. The form shows no What row for one payment, so the payment is the
 * goal itself and takes the goal's name. A saved goal's payment keeps a name of its own (one that is not the goal's
 * saved name), so editing never renames what the goal page already shows.
 */
export function onlyPaymentName(goalName: string, stageName: string, savedGoalName: string | undefined): string {
  if (savedGoalName !== undefined && stageName.trim() !== '' && stageName !== savedGoalName) return stageName;
  return goalName.trim();
}

/** The Money set aside row's answer: "None", the total when the rows share a currency, otherwise how many accounts hold it. */
export function setAsideSummary(entries: readonly { currency: string; minor: number }[]): string {
  const held = entries.filter((entry) => entry.minor > 0);
  if (held.length === 0) return 'None';
  const currencies = new Set(held.map((entry) => entry.currency));
  if (currencies.size === 1) return formatMinor(held.reduce((sum, entry) => sum + entry.minor, 0), held[0]!.currency);
  return `${held.length} accounts`;
}

/** The Assumptions row's answer: "Growth 5% · Return 4%". A figure not typed yet reads as nothing. */
export function assumptionsSummary(growth: string, expectedReturn: string): string {
  const figure = (typed: string) => (typed.trim() === '' ? '0' : typed.trim());
  return `Growth ${figure(growth)}% · Return ${figure(expectedReturn)}%`;
}

export interface StageText {
  name: string;
  amount: string;
  months: string;
  usesMonths: boolean;
}

/** The page's ✓ waits for a name, and for every payment to say what it is and how much. */
export function canSaveGoal(name: string, stages: readonly StageText[]): boolean {
  if (name.trim() === '' || stages.length === 0) return false;
  return stages.every((stage) => stage.name.trim() !== '' && (stage.usesMonths ? stage.months.trim() !== '' : stage.amount.trim() !== ''));
}

/**
 * The goal as Edit goal opened on it, kept for the save (final review I1): the save writes only what differs from it,
 * so a payment another phone marked paid or added while the form was open is not undone. Taken once, when the form
 * opens — the goal it is given later already holds the other phone's change.
 */
export function editBaseOf(goal: GoalRow): GoalEditBase {
  return {
    name: goal.name,
    kind: goal.kind,
    growthBps: goal.growthBps,
    returnBps: goal.returnBps,
    currency: goal.currency,
    stages: goal.stages.map(({ id, name, targetMinor, targetMonths, dueOn, paidOn }) => ({ id, name, targetMinor, targetMonths, dueOn, paidOn })),
  };
}

/**
 * Whether a save of a goal worked out by a calculator leaves it linked. Judged against the goal as the form opened on
 * it, not as it is now, so a partner's re-working or edit arriving meanwhile is never this phone's hand edit — a
 * hand-typed save drops the working and the stage terms on every phone.
 *
 * Only an edit that contradicts what the working worked out lets it go. Which payments are paid never does, nor an own
 * target carried into the working (`ownTargetCarried`). An emergency fund's working is a number of months, a horizon
 * and a return, all of which the form carries into the working (`emergencyWorkingAfter`): its months, its Due by
 * (the horizon), its return and its name (the payment is named after the goal) are kept in step rather than dropped.
 * Its growth, currency and payments themselves are still the working's: changing those lets it go.
 */
export function keepsCalculatorWorking(
  opened: GoalEditBase,
  edit: Pick<SaveGoalInput, 'growthBps' | 'returnBps' | 'currency' | 'stages'>,
  ownTargetCarried: boolean,
): boolean {
  // The form carries these into an emergency working only while the goal is its one payment (`ownable` in GoalForm).
  const emergency = opened.kind === 'emergency' && opened.stages.length === 1;
  return (
    opened.growthBps === edit.growthBps &&
    (emergency || opened.returnBps === edit.returnBps) &&
    opened.currency === edit.currency &&
    opened.stages.length === edit.stages.length &&
    edit.stages.every((payment) => {
      const was = opened.stages.find((stage) => stage.id === payment.id);
      if (!was) return false;
      if (emergency) return true;
      const sameAmount = ownTargetCarried || (was.targetMinor === payment.targetMinor && was.targetMonths === payment.targetMonths);
      return was.name === payment.name && sameAmount && was.dueOn === payment.dueOn;
    })
  );
}

/**
 * The emergency working after an edit it was kept through: the months (or the own target) the form now says, the
 * horizon to the Due by it now says when that moved, and the return when it changed. What the working computed from
 * stays as it was, so the target is the same figure the page showed — only a field that was edited moves.
 */
export function emergencyWorkingAfter(
  opened: { dueOn: string; returnBps: number },
  now: { months: number; targetMinor: number | undefined; dueOn: string; returnBps: number },
  today: string,
): { months: number; targetMinor: number | undefined; horizonMonths?: number; returnBps?: number } {
  return {
    months: now.months,
    targetMinor: now.targetMinor,
    ...(now.dueOn !== opened.dueOn ? { horizonMonths: monthsUntil(today, now.dueOn) } : {}),
    ...(now.returnBps !== opened.returnBps ? { returnBps: now.returnBps } : {}),
  };
}

/**
 * A working let go would leave a payment counted in months following spending from then on: months times a monthly
 * figure read again with every purchase, so the target moved by itself. Such a payment is saved as the amount the
 * goal showed instead (`shown`, by stage id: the months it was counted over and what that came to in today's money),
 * scaled when the months were changed in the same edit. Anything else is saved as typed.
 */
export function frozenPayments<T extends { id?: string; targetMinor: number | null; targetMonths: number | null }>(
  payments: readonly T[],
  shown: ReadonlyMap<string, { months: number; todayMinor: number }>,
): T[] {
  return payments.map((payment) => {
    if (payment.targetMonths === null || payment.targetMinor !== null || !payment.id) return payment;
    const was = shown.get(payment.id);
    if (!was || !(was.months > 0) || !(was.todayMinor > 0) || !(payment.targetMonths > 0)) return payment;
    const minor = payment.targetMonths === was.months ? was.todayMinor : (was.todayMinor / was.months) * payment.targetMonths;
    return { ...payment, targetMinor: Math.round(minor), targetMonths: null };
  });
}
