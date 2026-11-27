import { type EmergencyBase, emergencyMonthsFor, type Household, type IncomeStability, monthsUntil } from '@expanses/core';
import type { EmergencyInputs } from '@expanses/db';

export const HOUSEHOLD_LABELS: Record<Household, string> = { single: 'Single', couple: 'Married, no children', children: 'Married, with children' };
export const INCOME_LABELS: Record<IncomeStability, string> = { salaried: 'Salaried', irregular: 'Irregular' };

export interface EmergencyDraft {
  household: Household;
  income: IncomeStability;
  months: string;
  /** True once the months were typed over: the two answers stop moving them. */
  monthsTyped: boolean;
  base: EmergencyBase;
}

/**
 * `monthsFollow`: the months are the goal's own, with no working to say they were typed over the guide, so the two
 * answers still move them when picked (a goal's Calculator opened with no working, 16a).
 */
export function emergencyDraftFrom(inputs?: EmergencyInputs, monthsFollow = false): EmergencyDraft {
  const household = inputs?.household ?? 'single';
  const income = inputs?.income ?? 'salaried';
  const guide = emergencyMonthsFor(household, income);
  const months = inputs?.months ?? guide;
  return { household, income, months: String(months), monthsTyped: !monthsFollow && months !== guide, base: inputs?.base ?? 'essential' };
}

export function withAnswers(draft: EmergencyDraft, patch: { household?: Household; income?: IncomeStability }): EmergencyDraft {
  const next = { ...draft, ...patch };
  return next.monthsTyped ? next : { ...next, months: String(emergencyMonthsFor(next.household, next.income)) };
}

export function typedMonths(draft: EmergencyDraft, months: string): EmergencyDraft {
  return { ...draft, months, monthsTyped: true };
}

/**
 * The line under the months row — and only when the number is the reader's own.
 *
 * When the two answers above set it, the row has nothing to explain: naming the household and the income is the
 * row repeating the two rows directly above it, so it says nothing. A number typed over the guide is the one case
 * the row cannot account for on its own, so it says what the guide would have been.
 */
export function monthsNote(draft: EmergencyDraft): string | undefined {
  const guide = emergencyMonthsFor(draft.household, draft.income);
  return draft.monthsTyped && Number(draft.months) !== guide ? `Custom figure · the guide is ${guide}` : undefined;
}

export function emergencyInputsOf(draft: EmergencyDraft): EmergencyInputs {
  const months = Number(draft.months.replace(',', '.'));
  if (!Number.isFinite(months) || months <= 0) throw new Error('Months must be a number above zero');
  return { months, household: draft.household, income: draft.income, base: draft.base };
}

/** What a goal's own emergency Calculator opens on (`useEmergencyFields`' start), the monthly figure as minor units. */
export interface EmergencyOpening {
  inputs?: EmergencyInputs;
  outgoingMinor?: number;
  horizon: number;
  returnPercent: number;
  /** The months are the goal's own, not typed: the household and income still move them (`emergencyDraftFrom`). */
  monthsFollow?: boolean;
}

/**
 * A goal's emergency Calculator opens on what the goal says now, so Save with nothing changed saves the same target on
 * the same Due by (16a, owner 28 Nov): the months the payment counts (or its amount, as an own target), the monthly
 * figure the goal reads today (`todayMinor` over the months), the months left to Due by, and the goal's return. A
 * working, when there is one, keeps its household, income and the rest; with none, the household and income open on
 * the guide's first answers, and picking one moves the months as on a new working. Opening it and saving with nothing
 * changed never re-dates or re-targets the goal.
 */
export function emergencyOpening(
  goal: { returnBps: number; stages: readonly { targetMinor: number | null; targetMonths: number | null; dueOn: string; paidOn: string | null }[] },
  working: EmergencyInputs | undefined,
  todayMinor: number,
  today: string,
): EmergencyOpening {
  const stage = goal.stages.find((row) => row.paidOn === null) ?? goal.stages[0];
  const horizon = stage ? monthsUntil(today, stage.dueOn) : 24;
  const months = stage?.targetMonths ?? null;
  const outgoingMinor = months !== null && months > 0 && todayMinor > 0 ? Math.round(todayMinor / months) : undefined;
  const returnPercent = goal.returnBps / 100;
  if (working) {
    return { inputs: { ...working, horizonMonths: horizon }, outgoingMinor: working.monthlyOutgoingMinor ? undefined : outgoingMinor, horizon, returnPercent };
  }
  if (months !== null && months > 0) return { inputs: { months }, outgoingMinor, horizon, returnPercent, monthsFollow: true };
  // A payment kept as an amount: that amount is the Calculator's own target, so saving it keeps the figure.
  if (stage?.targetMinor) return { inputs: { months: emergencyMonthsFor('single', 'salaried'), targetMinor: stage.targetMinor }, horizon, returnPercent };
  return { horizon, returnPercent };
}
