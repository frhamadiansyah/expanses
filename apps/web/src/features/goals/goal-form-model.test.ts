import { describe, expect, it } from 'vitest';
import { formatMinor } from '@expanses/core';
import { assumptionsSummary, canSaveGoal, editBaseOf, emergencyWorkingAfter, frozenPayments, isNoAmount, keepsCalculatorWorking, onlyPaymentName, setAsideSummary, setAsideWrites } from './goal-form-model';

describe('onlyPaymentName', () => {
  it('a new goal saves its only payment under the goal name', () => {
    expect(onlyPaymentName(' Hajj or umrah ', 'Hajj', undefined)).toBe('Hajj or umrah');
  });
  it('a saved goal keeps a payment name of its own, and follows the goal name otherwise', () => {
    expect(onlyPaymentName('Hajj trip', 'Down payment', 'Hajj')).toBe('Down payment');
    expect(onlyPaymentName('Hajj trip', 'Hajj', 'Hajj')).toBe('Hajj trip');
    expect(onlyPaymentName('Hajj', '', 'Hajj')).toBe('Hajj');
  });
});

describe('setAsideSummary', () => {
  it('says None, a total in one currency, or a count across several', () => {
    expect(setAsideSummary([])).toBe('None');
    expect(setAsideSummary([{ currency: 'IDR', minor: 0 }])).toBe('None');
    expect(setAsideSummary([{ currency: 'IDR', minor: 1000000 }, { currency: 'IDR', minor: 500000 }])).toBe(formatMinor(1500000, 'IDR'));
    expect(setAsideSummary([{ currency: 'IDR', minor: 1 }, { currency: 'USD', minor: 1 }])).toBe('2 accounts');
  });
});

describe('assumptionsSummary', () => {
  it('reads growth then return', () => {
    expect(assumptionsSummary('5', '4')).toBe('Growth 5% · Return 4%');
    expect(assumptionsSummary('', '4,5')).toBe('Growth 0% · Return 4,5%');
  });
});

describe('isNoAmount', () => {
  it('reads empty and all-noughts as nothing', () => {
    expect(isNoAmount('')).toBe(true);
    expect(isNoAmount(' 0 ')).toBe(true);
    expect(isNoAmount('0,00')).toBe(true);
    expect(isNoAmount('100,03')).toBe(false);
  });
});

describe('setAsideWrites', () => {
  it('saves typed figures and clears every other account', () => {
    const texts: Record<string, string> = { a: '100', b: '', c: '50', d: '70' };
    const writes = setAsideWrites(['a', 'b', 'c', 'd'], ['a', 'b', 'c'], (id) => texts[id] ?? '');
    expect(writes).toEqual([
      { accountId: 'a', action: 'save', text: '100' },
      { accountId: 'b', action: 'remove', text: '' },
      { accountId: 'c', action: 'save', text: '50' },
      // d was removed from the group, so its money is let go even though a figure is still typed.
      { accountId: 'd', action: 'remove', text: '' },
    ]);
  });
});

describe('canSaveGoal', () => {
  const amountStage = { name: 'Flight', amount: '100', months: '', usesMonths: false };
  const monthsStage = { name: 'Fund', amount: '', months: '6', usesMonths: true };
  it('needs a name and complete payments', () => {
    expect(canSaveGoal('Trip', [amountStage])).toBe(true);
    expect(canSaveGoal('Fund', [monthsStage])).toBe(true);
    expect(canSaveGoal(' ', [amountStage])).toBe(false);
    expect(canSaveGoal('Trip', [{ ...amountStage, amount: '' }])).toBe(false);
    expect(canSaveGoal('Trip', [{ ...monthsStage, months: ' ' }])).toBe(false);
    expect(canSaveGoal('Trip', [{ ...amountStage, name: '' }])).toBe(false);
    expect(canSaveGoal('Trip', [])).toBe(false);
  });
});

describe('editBaseOf (final review I1)', () => {
  it('keeps the fields a save compares against, and none of what does not travel', () => {
    const goal = {
      id: 'g1', workspaceId: 'w', name: 'Trip Fund', kind: 'holiday', rank: 0, growthBps: 300, returnBps: 450, standingMonthlyMinor: 500_000, standingNote: null,
      currency: 'IDR', status: 'active', createdAt: '2026-01-01T00:00:00Z',
      stages: [{ id: 's1', name: 'Deposit', targetMinor: 4_350_000, targetMonths: null, dueOn: '2031-03-01', paidOn: '2026-11-10', returnBps: null }],
    } as const;
    expect(editBaseOf(goal as unknown as Parameters<typeof editBaseOf>[0])).toEqual({
      name: 'Trip Fund',
      kind: 'holiday',
      growthBps: 300,
      returnBps: 450,
      currency: 'IDR',
      stages: [{ id: 's1', name: 'Deposit', targetMinor: 4_350_000, targetMonths: null, dueOn: '2031-03-01', paidOn: '2026-11-10' }],
    });
  });
});

describe('keepsCalculatorWorking (final re-review, out-of-scope 1)', () => {
  const opened = {
    name: 'Aisha School', kind: 'education' as const, growthBps: 1000, returnBps: 800, currency: 'IDR',
    stages: [
      { id: 's1', name: 'Pre 2027', targetMinor: 22_000_000, targetMonths: null, dueOn: '2027-07-01', paidOn: null },
      { id: 's2', name: 'Primary 2040', targetMinor: 76_000_000, targetMonths: null, dueOn: '2040-07-01', paidOn: null },
    ],
  };
  const untouched = { growthBps: 1000, returnBps: 800, currency: 'IDR', stages: opened.stages };

  it("compares with the goal as the form opened on it, so Rina's re-working meanwhile is no hand edit here", () => {
    // Rina re-worked the fee and marked the first year paid while the form was open: the goal now differs from the form.
    const now = { ...opened, stages: [{ ...opened.stages[0]!, targetMinor: 27_500_000, paidOn: '2026-11-10' }, { ...opened.stages[1]!, targetMinor: 95_000_000 }] };
    expect(keepsCalculatorWorking(now, untouched, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, untouched, false)).toBe(true);
  });

  it('only paid marks changed here keeps it', () => {
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...opened.stages[0]!, paidOn: '2026-11-10' }, opened.stages[1]!] }, false)).toBe(true);
  });

  it('a figure changed here by hand unlinks it, as before', () => {
    const [first, second] = opened.stages as [(typeof opened.stages)[0], (typeof opened.stages)[0]];
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, targetMinor: 30_000_000 }, second] }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, targetMinor: null, targetMonths: 6 }, second] }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, name: 'Playgroup' }, second] }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, dueOn: '2027-08-01' }, second] }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [first] }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [first, second, { name: 'Uniform', targetMinor: 1_500_000, targetMonths: null, dueOn: '2027-06-01' }] }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, growthBps: 900 }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, returnBps: 700 }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, currency: 'USD' }, false)).toBe(false);
  });

  it('an own target carried into the working is no reason to unlink, but a rename still is', () => {
    const [first, second] = opened.stages as [(typeof opened.stages)[0], (typeof opened.stages)[0]];
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, targetMinor: 30_000_000 }, second] }, true)).toBe(true);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, name: 'Playgroup' }, second] }, true)).toBe(false);
  });
});

describe('an emergency working through an edit (16a: the target never moves by itself)', () => {
  const opened = {
    name: 'Rainy Day', kind: 'emergency' as const, growthBps: 0, returnBps: 350, currency: 'IDR',
    stages: [{ id: 'e1', name: 'Rainy Day', targetMinor: null, targetMonths: 7, dueOn: '2027-09-14', paidOn: null }],
  };
  const untouched = { growthBps: 0, returnBps: 350, currency: 'IDR', stages: opened.stages };
  const first = opened.stages[0]!;

  it('a Due by moved is its horizon moved: the working stays', () => {
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, dueOn: '2028-02-03' }] }, false)).toBe(true);
  });

  it('the months, the name (the payment is named after the goal) and the return are carried, not reasons to drop it', () => {
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, targetMonths: 9 }] }, false)).toBe(true);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, name: 'Cushion' }] }, false)).toBe(true);
    expect(keepsCalculatorWorking(opened, { ...untouched, returnBps: 410 }, false)).toBe(true);
  });

  it('growth, currency or another payment still let it go', () => {
    expect(keepsCalculatorWorking(opened, { ...untouched, growthBps: 200 }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, currency: 'USD' }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [first, { name: 'Top-up', targetMinor: 4_000_000, targetMonths: null, dueOn: '2028-01-01' }] }, false)).toBe(false);
    expect(keepsCalculatorWorking(opened, { ...untouched, stages: [{ ...first, id: undefined }] }, false)).toBe(false);
  });

  it('a goal of two payments keeps the strict rule, since the form carries nothing into the working then', () => {
    const two = { ...opened, stages: [first, { ...first, id: 'e2', paidOn: '2026-03-01' }] };
    expect(keepsCalculatorWorking(two, { ...untouched, stages: [{ ...first, dueOn: '2028-02-03' }, two.stages[1]!] }, false)).toBe(false);
  });

  it('the working after: the horizon only when Due by moved, the return only when it changed', () => {
    expect(emergencyWorkingAfter({ dueOn: '2027-09-14', returnBps: 350 }, { months: 7, targetMinor: undefined, dueOn: '2027-09-14', returnBps: 350 }, '2026-11-28')).toEqual({
      months: 7,
      targetMinor: undefined,
    });
    // 2026-11-28 to 2028-02-03 is 432 days, fourteen months of 30.44 days: the same count the plan reads.
    expect(emergencyWorkingAfter({ dueOn: '2027-09-14', returnBps: 350 }, { months: 7, targetMinor: 61_000_000, dueOn: '2028-02-03', returnBps: 410 }, '2026-11-28')).toEqual({
      months: 7,
      targetMinor: 61_000_000,
      horizonMonths: 14,
      returnBps: 410,
    });
  });
});

describe('frozenPayments (16a: a working let go keeps the figure the goal showed)', () => {
  const shown = new Map([['e1', { months: 7, todayMinor: 58_730_000 }]]);

  it('a payment counted in months becomes the amount it showed', () => {
    expect(frozenPayments([{ id: 'e1', name: 'Rainy Day', targetMinor: null, targetMonths: 7, dueOn: '2027-09-14' }], shown)).toEqual([
      { id: 'e1', name: 'Rainy Day', targetMinor: 58_730_000, targetMonths: null, dueOn: '2027-09-14' },
    ]);
  });

  it('months changed in the same edit scale the figure it showed, rather than reading spending again', () => {
    // 58.730.000 over 7 months is 8.390.000 a month; 9 months of that.
    expect(frozenPayments([{ id: 'e1', targetMinor: null, targetMonths: 9 }], shown)).toEqual([{ id: 'e1', targetMinor: 75_510_000, targetMonths: null }]);
  });

  it('an amount, a new payment or one with nothing shown is saved as typed', () => {
    const amount = { id: 'e1', targetMinor: 40_000_000, targetMonths: null };
    const fresh = { targetMinor: null, targetMonths: 4 };
    const unknown = { id: 'e9', targetMinor: null, targetMonths: 4 };
    expect(frozenPayments([amount, fresh, unknown], shown)).toEqual([amount, fresh, unknown]);
    // Nothing read yet (no spending): there is no figure to keep, so it is left as months.
    expect(frozenPayments([{ id: 'e1', targetMinor: null, targetMonths: 7 }], new Map([['e1', { months: 7, todayMinor: 0 }]]))).toEqual([{ id: 'e1', targetMinor: null, targetMonths: 7 }]);
  });
});
