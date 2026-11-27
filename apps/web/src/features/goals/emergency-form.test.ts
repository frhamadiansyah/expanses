import { describe, expect, it } from 'vitest';
import { emergencyDraftFrom, emergencyInputsOf, emergencyOpening, monthsNote, typedMonths, withAnswers } from './emergency-form';

describe('the emergency months box', () => {
  it('opens on single and salaried, three months, essential', () => {
    expect(emergencyInputsOf(emergencyDraftFrom())).toEqual({ months: 3, household: 'single', income: 'salaried', base: 'essential' });
  });

  it('follows the two answers until a figure is typed', () => {
    let draft = withAnswers(emergencyDraftFrom(), { household: 'children' });
    expect(draft.months).toBe('12');
    draft = withAnswers(draft, { income: 'irregular' });
    expect(draft.months).toBe('24');
    // The answers are the two rows above; the row has nothing of its own to say until they are typed over.
    expect(monthsNote(draft)).toBeUndefined();

    draft = typedMonths(draft, '9');
    draft = withAnswers(draft, { household: 'single' });
    expect(draft.months).toBe('9');
    expect(monthsNote(draft)).toBe('Custom figure · the guide is 6');
  });

  it('reads a working saved before the answers existed as the user’s own figure', () => {
    const draft = emergencyDraftFrom({ months: 6 });
    expect(draft.months).toBe('6');
    expect(draft.monthsTyped).toBe(true);
  });

  it('refuses months that are not a number above zero', () => {
    expect(() => emergencyInputsOf(typedMonths(emergencyDraftFrom(), '0'))).toThrow();
  });

  it('reads 9,5 months with a comma, the one reader every form uses', () => {
    expect(emergencyInputsOf(typedMonths(emergencyDraftFrom(), '9,5')).months).toBe(9.5);
  });

  it('reopens a saved working on its answers and its base', () => {
    const draft = emergencyDraftFrom({ months: 12, household: 'children', income: 'salaried', base: 'all' });
    expect(draft).toEqual({ household: 'children', income: 'salaried', months: '12', monthsTyped: false, base: 'all' });
    expect(monthsNote(draft)).toBeUndefined();
  });
});

describe("a goal's emergency Calculator opens on what the goal says (16a)", () => {
  const goal = { returnBps: 350, stages: [{ targetMinor: null, targetMonths: 7, dueOn: '2027-09-14', paidOn: null }] };

  it('with no working: the goal\'s months, its monthly figure today and the months left to Due by, not the guide', () => {
    const opening = emergencyOpening(goal, undefined, 58_730_000, '2026-11-28');
    expect(opening).toEqual({ inputs: { months: 7 }, outgoingMinor: 8_390_000, horizon: 10, returnPercent: 3.5, monthsFollow: true });
    // The goal's own seven months, untouched: no "custom figure" note, and picking an answer still moves them.
    const draft = emergencyDraftFrom(opening.inputs, opening.monthsFollow);
    expect(draft.months).toBe('7');
    expect(monthsNote(draft)).toBeUndefined();
    expect(withAnswers(draft, { household: 'children' }).months).toBe('12');
  });

  it('with a working: its answers kept, its horizon the months left to Due by, so Save does not re-date the goal', () => {
    const working = { version: 2 as const, months: 7, household: 'couple' as const, income: 'irregular' as const, base: 'essential' as const, monthlyOutgoingMinor: 8_390_000, horizonMonths: 24 };
    expect(emergencyOpening(goal, working, 58_730_000, '2026-11-28')).toEqual({ inputs: { ...working, horizonMonths: 10 }, outgoingMinor: undefined, horizon: 10, returnPercent: 3.5 });
    // A working that follows spending opens on the figure the goal reads today.
    const following = { months: 7, household: 'couple' as const };
    expect(emergencyOpening(goal, following, 58_730_000, '2026-11-28').outgoingMinor).toBe(8_390_000);
  });

  it('a payment kept as an amount opens as the Calculator\'s own target, so Save keeps the figure', () => {
    const kept = { returnBps: 350, stages: [{ targetMinor: 61_250_000, targetMonths: null, dueOn: '2027-09-14', paidOn: null }] };
    expect(emergencyOpening(kept, undefined, 61_250_000, '2026-11-28')).toEqual({ inputs: { months: 3, targetMinor: 61_250_000 }, horizon: 10, returnPercent: 3.5 });
  });
});
