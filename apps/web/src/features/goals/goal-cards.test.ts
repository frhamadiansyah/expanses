import type { GoalPlanRow, GoalRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { cardHistory, dayMonth, fundedWindow, GOAL_KIND_LABELS, GOAL_KIND_MARKS, GOAL_TEMPLATES, goalCard, goalsTotals, historyDay, longDay, onTrackLine, monthsLeftLabel, monthYear, prefilledReturnBps, roomFor, setAsideHint, stageShares, templateDueOn, templateFor } from './goal-cards';

const TODAY = '2026-09-12';

const goal = (partial: Partial<GoalRow> = {}): GoalRow => ({
  id: 'hajj',
  workspaceId: 'ws',
  name: 'Hajj for two',
  kind: 'hajj',
  rank: 0,
  growthBps: 500,
  returnBps: 600,
  standingMonthlyMinor: 0,
  standingNote: null,
  currency: 'IDR',
  status: 'active',
  createdAt: '2026-01-01T00:00:00Z',
  stages: [],
  ...partial,
});

const plan = (partial: Partial<GoalPlanRow> = {}): GoalPlanRow => ({
  goalId: 'hajj',
  currentMinor: 30_000_000,
  totalTargetMinor: 60_000_000,
  allTargetMinor: 60_000_000,
  paidMinor: 0,
  stages: [
    { stageId: 'awal', name: 'First payment', dueOn: '2027-06-30', months: 10, todayMinor: 25_000_000, targetMinor: 26_000_000, state: 'covered' },
    { stageId: 'lunas', name: 'Pelunasan', dueOn: '2035-06-30', months: 105, todayMinor: 120_000_000, targetMinor: 190_000_000, state: 'saving' },
  ],
  requiredMonthlyMinor: 1_000_000,
  plannedMonthlyMinor: 600_000,
  status: 'behind',
  shortfallMonthlyMinor: 400_000,
  riskWarning: null,
  goal: goal(),
  links: [],
  earmarkWarning: null,
  unconvertedWarning: null,
  currency: 'IDR',
  requiredMonthlyBaseMinor: 1_000_000,
  plannedMonthlyBaseMinor: 600_000,
  currentBaseMinor: 30_000_000,
  rateToBase: 1,
  othersPlannedMonthlyMinor: 0,
  ownNeededMonthlyMinor: 1_000_000,
  ownNeededMonthlyBaseMinor: 1_000_000,
  ...partial,
});

describe('goalCard', () => {
  it('measures progress against the target and never passes 100', () => {
    expect(goalCard(plan()).progressPercent).toBeCloseTo(50, 5);
    expect(goalCard(plan({ currentMinor: 90_000_000 })).progressPercent).toBe(100);
    expect(goalCard(plan({ allTargetMinor: 0 })).progressPercent).toBe(0);
  });

  it('counts a paid payment as progress without adding it to what is held', () => {
    const stages = [
      { stageId: 'a', name: 'First', dueOn: '2027-06-30', months: 10, todayMinor: 30_000_000, targetMinor: 30_000_000, state: 'paid' as const },
      { stageId: 'b', name: 'Second', dueOn: '2028-06-30', months: 22, todayMinor: 30_000_000, targetMinor: 30_000_000, state: 'saving' as const },
    ];
    const card = goalCard(plan({ currentMinor: 12_000_000, totalTargetMinor: 30_000_000, allTargetMinor: 60_000_000, paidMinor: 30_000_000, stages }));
    // Total 60M, held 12M, 30M paid: 18M to go, and the bar is (30 + 12) / 60.
    expect(card.targetMinor).toBe(60_000_000);
    expect(card.currentMinor).toBe(12_000_000);
    expect(card.paidMinor).toBe(30_000_000);
    expect(card.targetMinor - card.paidMinor - card.currentMinor).toBe(18_000_000);
    expect(card.progressPercent).toBeCloseTo(70, 5);
    expect(card.done).toBe(false);
  });

  it('is Done when every payment is paid, with the bar full', () => {
    const stages = [
      { stageId: 'a', name: 'First', dueOn: '2027-06-30', months: 10, todayMinor: 30_000_000, targetMinor: 30_000_000, state: 'paid' as const },
      { stageId: 'b', name: 'Second', dueOn: '2028-06-30', months: 22, todayMinor: 30_000_000, targetMinor: 30_000_000, state: 'paid' as const },
    ];
    const card = goalCard(plan({ currentMinor: 0, totalTargetMinor: 0, allTargetMinor: 60_000_000, paidMinor: 60_000_000, stages }));
    expect(card.done).toBe(true);
    expect(card.statusLabel).toBe('Done');
    expect(card.progressPercent).toBe(100);
  });

  it('says Behind with how much is missing each month', () => {
    const card = goalCard(plan());
    expect(card.statusLabel).toBe('Behind');
    expect(card.statusTone).toBe('warn');
    expect(card.differenceMinor).toBe(-400_000);
  });

  it('says Funded when nothing more is needed', () => {
    const card = goalCard(plan({ status: 'funded', requiredMonthlyMinor: 0, shortfallMonthlyMinor: 0 }));
    expect(card.statusLabel).toBe('Funded');
    expect(card.statusTone).toBe('good');
  });

  it('says On track when what is set up covers it', () => {
    expect(goalCard(plan({ status: 'on_track', plannedMonthlyMinor: 1_000_000, shortfallMonthlyMinor: 0 })).statusLabel).toBe('On track');
  });

  it('names each stage state in plain words', () => {
    expect(goalCard(plan()).stageLines.map((line) => line.stateLabel)).toEqual(['Covered', 'Saving for this']);
    const withPaid = goalCard(plan({ stages: [{ stageId: 'awal', name: 'First payment', dueOn: '2027-06-30', months: 10, todayMinor: 1, targetMinor: 1, state: 'paid' }] }));
    expect(withPaid.stageLines[0]!.stateLabel).toBe('Paid');
  });

  it('takes the due label from the last stage still to pay', () => {
    expect(goalCard(plan()).dueLabel).toBe('Jun 2035');
  });

  it('carries the risk warning through; the short state is its own lines, not a warning sentence (M7)', () => {
    const card = goalCard(plan({ riskWarning: 'Japan trip is due in 9 months', earmarkWarning: 'You set aside more than BCA Tahapan holds' }));
    expect(card.riskWarning).toContain('Japan trip');
    expect(card).not.toHaveProperty('earmarkWarning');
  });
});

describe('templates', () => {
  it('never prefills an amount, because every owner has their own figure', () => {
    for (const template of GOAL_TEMPLATES) expect(template.stage.targetMinor, template.kind).toBeNull();
  });

  it('starts every goal with one stage, because schemes differ', () => {
    for (const template of GOAL_TEMPLATES) {
      expect(template.stage.name, template.kind).toBeTruthy();
      expect(template.hint, template.kind).toBeTruthy();
    }
  });

  it('names no country scheme or product in a hint — only the tax report is local', () => {
    for (const template of GOAL_TEMPLATES) expect(template.hint, template.kind).not.toMatch(/BPJS|JHT|DPLK|Taspen|reksadana|deposito/i);
    expect(templateFor('retirement')!.hint).toMatch(/pension/i);
  });

  it('asks an emergency fund for months, not an amount', () => {
    const emergency = templateFor('emergency')!;
    expect(emergency.stage.targetMonths).toBe(6);
    expect(emergency.stage.targetMinor).toBeNull();
  });

  it('leaves the hajj amount empty, because only the owner knows their scheme and year', () => {
    const hajj = templateFor('hajj')!;
    expect(hajj.stage.targetMinor).toBeNull();
    expect(hajj.stage.targetMonths).toBeNull();
    expect(hajj.hint).toMatch(/first payment/i);
  });

  it('opens hajj at the setoran awal and says to add the rest', () => {
    const hajj = templateFor('hajj')!;
    expect(hajj.stage.name).toBe('First payment');
    expect(hajj.hint).toContain('each payment that follows');
  });

  it('dates the first stage from today', () => {
    expect(templateDueOn(templateFor('holiday')!, TODAY)).toBe('2027-06-12');
    expect(templateDueOn(templateFor('emergency')!, TODAY)).toBe('2028-09-12');
  });
});

describe('done and short', () => {
  const paidStage = { id: 's1', name: 'Tickets', targetMinor: 1, targetMonths: null, dueOn: '2027-03-31', paidOn: '2026-09-19' };
  const paidPlan = { stageId: 's1', name: 'Tickets', dueOn: '2027-03-31', months: 6, todayMinor: 1, targetMinor: 1, state: 'paid' as const };

  it('reads Done when every stage of a one-stage goal is paid, and names the last day paid', () => {
    const card = goalCard(plan({ status: 'funded', goal: goal({ name: 'Umrah', kind: 'umrah', stages: [paidStage] }), stages: [paidPlan] }));
    expect(card).toMatchObject({ statusLabel: 'Done', statusTone: 'good', done: true, doneOn: '2026-09-19' });
  });

  it('names the latest day paid across stages, not the first, and is not Done while one stage is still open', () => {
    const later = { ...paidStage, id: 's2', name: 'Hotel', paidOn: '2026-10-02' };
    const both = goalCard(plan({ status: 'funded', goal: goal({ kind: 'umrah', stages: [later, paidStage] }), stages: [paidPlan, { ...paidPlan, stageId: 's2', name: 'Hotel' }] }));
    expect(both).toMatchObject({ done: true, doneOn: '2026-10-02' });
    const open = goalCard(plan({ status: 'funded', goal: goal({ kind: 'umrah', stages: [paidStage, { ...later, paidOn: null }] }), stages: [paidPlan, { ...paidPlan, stageId: 's2', state: 'covered' as const }] }));
    expect(open).toMatchObject({ done: false, doneOn: null, statusLabel: 'Funded' });
  });

  it('never reads Done for an emergency fund: it is a standing level, rebuilt after it is spent (ruling Q3)', () => {
    // Same paid stage, same plan, only the kind differs — so the kind alone is what keeps it open.
    const card = goalCard(plan({ status: 'funded', goal: goal({ name: 'Emergency fund', kind: 'emergency', stages: [paidStage] }), stages: [paidPlan] }));
    expect(card.done).toBe(false);
    expect(card.statusLabel).not.toBe('Done');
    expect(card.doneOn).toBeNull();
  });

  it('never reads Done for a goal with no stages: nothing paid is not everything paid (M2)', () => {
    const card = goalCard(plan({ status: 'funded', goal: goal({ kind: 'umrah', stages: [] }), stages: [] }));
    expect(card).toMatchObject({ done: false, doneOn: null, statusLabel: 'Funded' });
  });

  it('keeps a Done goal in the good tone though its plan reads behind (M2)', () => {
    // Every stage paid; the plan still says behind (nothing more is set up). Done wins, and Done is not a warning.
    const card = goalCard(plan({ status: 'behind', goal: goal({ kind: 'umrah', stages: [paidStage] }), stages: [paidPlan] }));
    expect(card).toMatchObject({ statusLabel: 'Done', statusTone: 'good' });
    // The same plan with a stage still open is Behind, in the warn tone.
    expect(goalCard(plan({ status: 'behind', goal: goal({ kind: 'umrah', stages: [{ ...paidStage, paidOn: null }] }), stages: [{ ...paidPlan, state: 'saving' }] }))).toMatchObject({ statusLabel: 'Behind', statusTone: 'warn' });
  });

  it('shows six history lines and reads the funded window from all of them (M3)', () => {
    const line = (day: number) => ({ key: `s${day}`, kind: 'set-aside' as const, occurredOn: `2026-09-${String(day).padStart(2, '0')}`, amountMinor: 100_000, currency: 'IDR', text: 'Jenius', by: null });
    // Newest first: the borrow, six set-asides after the target was reached, then the reached day itself — the eighth line.
    const full = [
      { key: 'b', kind: 'borrowed' as const, occurredOn: '2026-09-19', amountMinor: -1_800_000, currency: 'IDR', text: 'Laptop', by: null },
      line(18), line(17), line(16), line(15), line(14), line(13),
      { key: 'r', kind: 'reached' as const, occurredOn: '2026-08-03', amountMinor: null, currency: 'IDR', text: 'Reached the target', by: null },
    ];
    const { lines, stood } = cardHistory(full, () => true);
    expect(lines.map((entry) => entry.key)).toEqual(['b', 's18', 's17', 's16', 's15', 's14']);
    // Read from the six on show, the reached day is gone and the card would say "Fully funded until 19 Sep".
    expect(stood).toEqual({ from: '2026-08-03', until: '2026-09-19', description: 'Laptop', amountMinor: 1_800_000, currency: 'IDR' });
  });

  const syncedLink = (goalMinor: number, owner: string, currency = 'IDR') =>
    ({ goalId: 'hajj', accountId: `ref-${owner}-${goalMinor}`, name: 'Line', kind: 'earmark', unitsMicro: null, valueMinor: goalMinor, currency, baseMinor: null, goalMinor, risk: null, promisedMinor: null, shortMinor: 0, overBalance: false, owner }) as GoalPlanRow['links'][number];

  // Final review I3: on a member's second device their own synced lines are theirs, in the list total too (C21).
  it("counts a member's own synced lines as theirs on their second device", () => {
    const links = [syncedLink(20_000_000, 'member-b'), syncedLink(10_000_000, 'member-r')];
    const card = goalCard(plan({ currentMinor: 30_000_000, currentBaseMinor: 30_000_000, links }), { me: 'member-b', baseCurrency: 'IDR' });
    expect([card.ownMinor, card.othersMinor, card.ownBaseMinor]).toEqual([20_000_000, 10_000_000, 20_000_000]);
  });

  // Final review M4: this member's part in the base currency is their own figure converted at the plan's rate.
  it('converts the own part of a foreign goal at the rate, not in proportion', () => {
    // Two cents in all, one of them Rina's, at Rp 10.049 a dollar: the whole is Rp 200,98, stored rounded as Rp 201.
    const links = [syncedLink(1, 'member-r', 'USD')];
    const card = goalCard(plan({ currency: 'USD', goal: goal({ currency: 'USD' }), currentMinor: 2, currentBaseMinor: 201, rateToBase: 10_049, links }), { me: 'member-b', baseCurrency: 'IDR' });
    expect(card.ownMinor).toBe(1);
    // One cent is Rp 100,49: Rp 100. Half of the rounded whole would have read Rp 101.
    expect(card.ownBaseMinor).toBe(100);
    expect(goalCard(plan({ currency: 'USD', goal: goal({ currency: 'USD' }), currentMinor: 1_000, currentBaseMinor: null, rateToBase: null, links }), { me: 'member-b', baseCurrency: 'IDR' }).ownBaseMinor).toBeNull();
  });

  it('lists what each account is short, in that account\'s money', () => {
    const card = goalCard(plan({ links: [{ goalId: 'g', accountId: 'wise', name: 'Wise USD', kind: 'earmark', unitsMicro: null, valueMinor: 5_000, currency: 'USD', baseMinor: null, goalMinor: null, risk: null, promisedMinor: 10_003, shortMinor: 5_003, overBalance: true }] }));
    expect(card.shortLines).toEqual([{ accountName: 'Wise USD', shortMinor: 5_003, currency: 'USD' }]);
  });

  it('says what the Kept in account is missing in the goal’s money: the red part, "Not in … yet"', () => {
    const card = goalCard(plan({ links: [{ goalId: 'g', accountId: 'kirana', name: 'Bank Kirana USD', kind: 'earmark', unitsMicro: null, valueMinor: 0, currency: 'USD', baseMinor: 0, goalMinor: 0, risk: null, promisedMinor: 14_286, shortMinor: 14_286, shortGoalMinor: 2_300_000, overBalance: true }] }));
    expect(card.missingLines).toEqual([{ accountId: 'kirana', accountName: 'Bank Kirana USD', missingMinor: 2_300_000 }]);
    expect(card.missingMinor).toBe(2_300_000);
  });

  it('leaves a covered link off the short lines', () => {
    const card = goalCard(plan({ links: [{ goalId: 'g', accountId: 'bca', name: 'BCA', kind: 'earmark', unitsMicro: null, valueMinor: 5_000, currency: 'IDR', baseMinor: 5_000, goalMinor: 5_000, risk: null, promisedMinor: 5_000, shortMinor: 0, overBalance: false }] }));
    expect(card.shortLines).toEqual([]);
  });

  it('keeps the dates a borrowed-from goal stood whole', () => {
    const history = [
      { key: 'b', kind: 'borrowed' as const, occurredOn: '2026-09-19', amountMinor: -1_800_000, currency: 'IDR', text: 'Laptop', by: null },
      { key: 'r', kind: 'reached' as const, occurredOn: '2026-08-03', amountMinor: null, currency: 'IDR', text: 'Reached the target', by: null },
    ];
    expect(fundedWindow(history)).toEqual({ from: '2026-08-03', until: '2026-09-19', description: 'Laptop', amountMinor: 1_800_000, currency: 'IDR' });
    expect(fundedWindow([history[0]!])).toMatchObject({ from: null, until: '2026-09-19' });
    expect(fundedWindow([])).toBeNull();
  });

  it('reads only a borrow taken while the goal was whole: a goal that was never whole never "stood whole" (spec §7.2)', () => {
    const history = [
      { key: 'b2', kind: 'borrowed' as const, occurredOn: '2026-09-19', amountMinor: -1_800_000, currency: 'IDR', text: 'Laptop', by: null },
      { key: 'b1', kind: 'borrowed' as const, occurredOn: '2026-07-01', amountMinor: -500_000, currency: 'IDR', text: 'Phone', by: null },
    ];
    expect(fundedWindow(history, (key) => key === 'b1')).toEqual({ from: null, until: '2026-07-01', description: 'Phone', amountMinor: 500_000, currency: 'IDR' });
    expect(fundedWindow(history, () => false)).toBeNull();
  });

  it('reads the newest borrow, and no reached day after it', () => {
    const history = [
      { key: 'r2', kind: 'reached' as const, occurredOn: '2026-10-01', amountMinor: null, currency: 'IDR', text: 'Reached the target', by: null },
      { key: 'b2', kind: 'borrowed' as const, occurredOn: '2026-09-19', amountMinor: -1_800_000, currency: 'IDR', text: 'Laptop', by: null },
      { key: 'b1', kind: 'borrowed' as const, occurredOn: '2026-07-01', amountMinor: -500_000, currency: 'IDR', text: 'Phone', by: null },
      { key: 's', kind: 'set-aside' as const, occurredOn: '2026-06-01', amountMinor: 30_000_000, currency: 'IDR', text: 'Jenius', by: null },
    ];
    expect(fundedWindow(history)).toEqual({ from: null, until: '2026-09-19', description: 'Laptop', amountMinor: 1_800_000, currency: 'IDR' });
  });

  it('dates a history line without its year only inside the year it is read in', () => {
    expect(historyDay('2026-08-03', '2026-09-21')).toBe('3 Aug');
    expect(historyDay('2025-12-30', '2026-09-21')).toBe('30 Dec 2025');
  });

  it('writes a day and a month, with no year', () => {
    expect(dayMonth('2026-08-03')).toBe('3 Aug');
    // September's short name is ICU's to choose ("Sep" or "Sept"); the day and the absent year are ours.
    expect(dayMonth('2026-09-19')).toMatch(/^19 Sept?$/);
  });
});

describe('the goal form\'s free hint', () => {
  it('counts the free money plus this goal\'s own promise there, which the save replaces', () => {
    // Jenius 42.500.000 holding EF 30.000.000 and Umrah 7.500.000: 5.000.000 free; editing Umrah may take 12.500.000.
    expect(roomFor(5_000_000, 42_500_000, 7_500_000)).toBe(12_500_000);
    // Nothing promised on the account: its balance is what is free.
    expect(roomFor(null, 3_250_000, 0)).toBe(3_250_000);
    // Already short (free −16.500.000): Umrah's own 7.500.000 back still leaves 9.000.000 missing.
    expect(roomFor(-16_500_000, 21_000_000, 7_500_000)).toBe(-9_000_000);
  });

  it('says what is free, never below nought', () => {
    expect(setAsideHint(12_500_000, null, 'Jenius', 'IDR')).toEqual({ text: 'Rp\u00a012.500.000 free for this goal', warn: false });
    expect(setAsideHint(-9_000_000, null, 'Jenius', 'IDR')).toEqual({ text: 'Rp\u00a00 free for this goal', warn: false });
    // Exactly the room is not over it.
    expect(setAsideHint(12_500_000, 12_500_000, 'Jenius', 'IDR').warn).toBe(false);
  });

  it('says how short a figure over the room leaves the account, in its own money', () => {
    expect(setAsideHint(12_500_000, 12_500_001, 'Jenius', 'IDR')).toEqual({ text: 'That leaves Jenius Rp\u00a01 short', warn: true });
    expect(setAsideHint(-9_000_000, 7_500_000, 'Jenius', 'IDR')).toEqual({ text: 'That leaves Jenius Rp\u00a016.500.000 short', warn: true });
    expect(setAsideHint(5_000, 10_003, 'Wise USD', 'USD').text).toBe('That leaves Wise USD US$50,03 short');
  });
});

describe('the return a goal opens with', () => {
  it('comes from the band for the template’s first stage, except the two with figures of their own', () => {
    const returnOf = (kind: string) => GOAL_TEMPLATES.find((template) => template.kind === kind)!.returnBps;
    expect(returnOf('holiday')).toBe(400); // 9 months
    expect(returnOf('vehicle')).toBe(500); // 36 months
    expect(returnOf('hajj')).toBe(400); // 12 months — at 24 it would be 5%
    expect(returnOf('home')).toBe(500); // 36 months
    expect(returnOf('wedding')).toBe(500); // 24 months
    expect(returnOf('education')).toBe(800); // 120 months — was 10%
    expect(returnOf('retirement')).toBe(1000);
    expect(returnOf('emergency')).toBe(200);
    expect(GOAL_TEMPLATES.find((template) => template.kind === 'retirement')!.growthBps).toBe(350);
    expect(Math.max(...GOAL_TEMPLATES.map((template) => template.returnBps))).toBeLessThanOrEqual(1000);
  });

  it('follows a stage’s date', () => {
    expect(prefilledReturnBps('holiday', '2027-09-21', '2026-09-21')).toBe(400);
    expect(prefilledReturnBps('holiday', '2030-09-21', '2026-09-21')).toBe(600);
    expect(prefilledReturnBps('retirement', '2027-09-21', '2026-09-21')).toBe(1000);
    expect(prefilledReturnBps('emergency', '2040-09-21', '2026-09-21')).toBe(200);
  });
});

describe('goalsTotals', () => {
  type Label = 'Done' | 'Funded' | 'On track' | 'Behind';
  const card = (currentMinor: number, statusLabel: Label = 'On track', done = false) => ({ currentMinor, statusLabel, done });

  it('adds what is saved across the goals still running', () => {
    expect(goalsTotals([card(30_000_000), card(18_000_000, 'Behind')]).savedMinor).toBe(48_000_000);
  });

  it('leaves a done goal out of the figure', () => {
    expect(goalsTotals([card(10_000_000), card(5_000_000, 'Done', true)]).savedMinor).toBe(10_000_000);
  });

  it('counts on track and funded goals, done ones included, out of every goal', () => {
    expect(goalsTotals([card(0, 'On track'), card(0, 'Behind'), card(0, 'Funded'), card(0, 'Done', true), card(0, 'Behind')])).toMatchObject({ onTrack: 3, count: 5 });
  });

  it('reads nought of nought with no goals', () => {
    expect(goalsTotals([])).toEqual({ savedMinor: 0, onTrack: 0, count: 0 });
  });

  it('says it as a line', () => {
    expect(onTrackLine({ onTrack: 1, count: 3 })).toBe('1 of 3 goals on track');
    expect(onTrackLine({ onTrack: 1, count: 1 })).toBe('1 of 1 goal on track');
  });
});

describe('monthYear', () => {
  it('writes the three-letter month and the year', () => {
    expect(monthYear('2027-12-31')).toBe('Dec 2027');
    expect(monthYear('2026-09-30')).toBe('Sep 2026');
  });
});

describe('GOAL_KIND_MARKS', () => {
  it('draws every kind', () => {
    for (const kind of Object.keys(GOAL_KIND_LABELS)) expect(GOAL_KIND_MARKS[kind as keyof typeof GOAL_KIND_MARKS]).toBeDefined();
  });
});

describe('the goal page card', () => {
  it('counts the months to the last stage still to pay', () => {
    expect(goalCard(plan()).monthsLeft).toBe(105);
    expect(monthsLeftLabel(27)).toBe('27 months left');
    expect(monthsLeftLabel(1)).toBe('1 month left');
  });

  it('gives an emergency fund its months of spending in place of a date', () => {
    const fund = goalCard(
      plan({
        goal: goal({ kind: 'emergency', stages: [{ id: 'ef', name: 'Emergency fund', targetMinor: null, targetMonths: 6, dueOn: '2028-09-12', paidOn: null, returnBps: null }] }),
      }),
    );
    expect(fund.monthsLeft).toBeNull();
    expect(fund.coverLabel).toBe('6 months of spending');
    expect(goalCard(plan()).coverLabel).toBeNull();
  });

  it('fills covered stages, then the one being saved for with what is left, and leaves later ones empty', () => {
    const lines = (states: string[], targets: number[]) =>
      states.map((state, i) => ({ stageId: String(i), name: String(i), when: '', todayMinor: 0, targetMinor: targets[i]!, stateLabel: '', state: state as 'covered' }));
    expect(stageShares({ currentMinor: 30_000_000, stageLines: lines(['paid', 'covered', 'saving', 'later'], [5, 20_000_000, 40_000_000, 10]) })).toEqual([1, 1, 0.25, 0]);
  });
});

describe('longDay', () => {
  it('writes the day, the three-letter month and the year', () => {
    expect(longDay('2026-09-02')).toBe('2 Sep 2026');
    expect(longDay('2026-03-12')).toBe('12 Mar 2026');
  });
});

describe('goalsTotals across currencies', () => {
  it('adds each goal in the base currency, and a goal with no rate adds nothing', () => {
    const totals = goalsTotals([
      { currentMinor: 1_000_000, currentBaseMinor: 1_000_000, done: false, statusLabel: 'On track' },
      { currentMinor: 10_000, currentBaseMinor: 1_600_000, done: false, statusLabel: 'Behind' },
      { currentMinor: 5_000, currentBaseMinor: null, done: false, statusLabel: 'Behind' },
    ]);
    expect(totals.savedMinor).toBe(2_600_000);
  });

  it('carries the goal currency on the card', () => {
    expect(goalCard(plan({ currency: 'EUR' })).currency).toBe('EUR');
  });

  const link = (owner: string | undefined, goalMinor: number, shortMinor = 0) =>
    ({ goalId: 'hajj', accountId: `a-${owner ?? 'me'}`, name: owner ? "Rina's savings" : 'Jenius', kind: 'earmark', unitsMicro: null, valueMinor: goalMinor, currency: 'IDR', baseMinor: goalMinor, goalMinor, risk: null, promisedMinor: goalMinor, shortMinor, overBalance: false, ...(owner ? { owner } : {}) }) as GoalPlanRow['links'][number];

  it('a shared card splits own and others', () => {
    const card = goalCard(plan({ currentMinor: 42_000_000, currentBaseMinor: 42_000_000, links: [link(undefined, 28_000_000), link('rina', 14_000_000)] }));
    expect([card.currentMinor, card.ownMinor, card.othersMinor]).toEqual([42_000_000, 28_000_000, 14_000_000]);
    expect(card.ownBaseMinor).toBe(28_000_000);
  });

  it('a private card is all own', () => {
    const card = goalCard(plan({ links: [link(undefined, 30_000_000)] }));
    expect([card.ownMinor, card.othersMinor, card.ownBaseMinor]).toEqual([30_000_000, 0, 30_000_000]);
  });

  it('the short lines are this phone\'s own', () => {
    const card = goalCard(plan({ links: [link(undefined, 1, 5), link('rina', 1, 9)] }));
    expect(card.shortLines.map((line) => line.shortMinor)).toEqual([5]);
  });

  it("the list total counts only this person's money", () => {
    expect(goalsTotals([{ currentMinor: 42_000_000, ownMinor: 28_000_000, done: false, statusLabel: 'On track' }]).savedMinor).toBe(28_000_000);
    expect(goalsTotals([{ currentMinor: 42_000_000, currentBaseMinor: 42_000_000, ownMinor: 28_000_000, ownBaseMinor: 28_000_000, done: false, statusLabel: 'On track' }]).savedMinor).toBe(28_000_000);
  });
});
