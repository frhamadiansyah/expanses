import { formatMinor } from '@expanses/core';
import type { AssetValueRow, GoalPlanRow, GoalRow, IdleCashRow, NetWorthPoint, PersonDebtRow, PersonLoanRow, TradeTemplateRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { attentionItems, type LoanAttention, shownSections } from './overview-rows';

const value = (partial: Partial<AssetValueRow> & Pick<AssetValueRow, 'accountId' | 'name' | 'mode'>): AssetValueRow => ({
  subtype: 'bank',
  person: null,
  valueMinor: 1_000_000,
  costMinor: 1_000_000,
  source: 'ledger',
  asOf: null,
  coretaxCode: null,
  currency: 'IDR',
  planGroup: 'invest',
  stale: false,
  unitsMicro: null,
  ...partial,
});

const template = (id: string, accountId: string): TradeTemplateRow => ({
  id,
  workspaceId: 'ws',
  accountId,
  cashAccountId: 'bca',
  amountMinor: 2_000_000,
  unitsMicro: null,
  dayOfMonth: 5,
  active: true,
  goalId: null,
  kind: 'buy',
  createdAt: '2026-01-01T00:00:00Z',
});

const point = (month: string, netWorthMinor: number): NetWorthPoint => ({
  month,
  onDate: `${month}-28`,
  assetsMinor: netWorthMinor,
  liabilitiesMinor: 0,
  netWorthMinor,
  missing: [],
  // The stack is the bar view's, and nothing on this page reads it: the row is what the sheet is drawn from.
  stack: { assets: { liquid: netWorthMinor, receivable: 0, invest: 0, movable: 0, immovable: 0, other: 0 }, liabilities: { credit_card: 0, loan: 0, payable: 0 } },
});

describe('attentionItems', () => {
  it('says nothing when every value is fresh', () => {
    expect(attentionItems([value({ accountId: 'gold', name: 'Antam gold bars', mode: 'market', unitsMicro: 32_000_000 })], [])).toEqual([]);
  });

  it('names a holding whose price has gone stale, with the date', () => {
    const items = attentionItems([value({ accountId: 'gold', name: 'Antam gold bars', mode: 'market', unitsMicro: 32_000_000, stale: true, source: 'price', asOf: '2026-08-11' })], []);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ tone: 'warn', action: 'Update', to: '/net-worth/assets' });
    expect(items[0]!.text).toContain('Antam gold bars');
    expect(items[0]!.text).toContain('11 Aug 2026');
  });

  it('says when a holding has no price at all', () => {
    const items = attentionItems([value({ accountId: 'gold', name: 'Antam gold bars', mode: 'market', unitsMicro: 32_000_000, stale: true, source: 'cost' })], []);
    expect(items[0]!.text).toContain('no price yet');
  });

  it('calls a property value an estimate', () => {
    const items = attentionItems([value({ accountId: 'house', name: 'House in Bintaro', mode: 'snapshot', stale: true, source: 'valuation', asOf: '2025-01-15', planGroup: 'use' })], []);
    expect(items[0]!.text).toContain('estimate last updated');
  });

  it('leaves sold holdings alone', () => {
    const items = attentionItems([value({ accountId: 'tlkm', name: 'TLKM shares', mode: 'market', unitsMicro: 0, stale: true, source: 'cost' })], []);
    expect(items).toEqual([]);
  });

  it('lists a monthly buy that is due, by name', () => {
    const items = attentionItems([value({ accountId: 'fund', name: 'Equity fund', mode: 'market', unitsMicro: 1_000_000 })], [template('t1', 'fund')]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ tone: 'warn', action: 'Record', to: '/bills' });
    expect(items[0]!.text).toContain('Equity fund');
  });

  it('gives every item its own key', () => {
    const items = attentionItems(
      [
        value({ accountId: 'gold', name: 'Antam gold bars', mode: 'market', unitsMicro: 32_000_000, stale: true, source: 'price', asOf: '2026-08-11' }),
        value({ accountId: 'fund', name: 'Equity fund', mode: 'market', unitsMicro: 1_000_000 }),
      ],
      [template('t1', 'fund')],
    );
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });
});

const goalRow = (name: string): GoalRow => ({
  id: 'hajj',
  workspaceId: 'ws',
  name,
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
});

const goalPlanRow = (partial: Partial<GoalPlanRow> = {}): GoalPlanRow => ({
  goalId: 'hajj',
  currentMinor: 1_000_000,
  totalTargetMinor: 50_000_000,
  allTargetMinor: 50_000_000,
  paidMinor: 0,
  stages: [],
  requiredMonthlyMinor: 1_000_000,
  plannedMonthlyMinor: 0,
  status: 'behind',
  shortfallMonthlyMinor: 1_000_000,
  riskWarning: null,
  goal: goalRow('Hajj for two'),
  links: [],
  earmarkWarning: null,
  unconvertedWarning: null,
  currency: 'IDR',
  requiredMonthlyBaseMinor: 1_000_000,
  plannedMonthlyBaseMinor: 0,
  currentBaseMinor: 1_000_000,
  rateToBase: 1,
  othersPlannedMonthlyMinor: 0,
  ownNeededMonthlyMinor: 1_000_000,
  ownNeededMonthlyBaseMinor: 1_000_000,
  ...partial,
});

describe('attentionItems with goals', () => {
  it('flags a goal that is behind', () => {
    const items = attentionItems([], [], [goalPlanRow()]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ tone: 'warn', action: 'Review', to: '/goals' });
    expect(items[0]!.text).toContain('Hajj for two');
  });

  it('says nothing about a goal on track', () => {
    expect(attentionItems([], [], [goalPlanRow({ status: 'on_track', shortfallMonthlyMinor: 0 })])).toEqual([]);
  });
});

describe('attentionItems with a short account', () => {
  const short = { accountId: 'jenius', name: 'Jenius', currency: 'IDR', balanceMinor: 21_000_000, setAsideMinor: 37_500_000, freeMinor: -16_500_000, shortMinor: 16_500_000, state: 'short' as const, goals: [], funds: [] };
  it('says it once for the account, not once per goal, and links to the account', () => {
    const plans = [goalPlanRow({ goalId: 'ef', status: 'funded', earmarkWarning: 'Jenius holds less than is set aside…', unconvertedWarning: null }), goalPlanRow({ goalId: 'umrah', status: 'funded', earmarkWarning: 'Jenius holds less…', unconvertedWarning: null })];
    const items = attentionItems([], [], plans, [], [], [], [short]);
    // formatMinor (Intl id-ID) puts U+00A0 after "Rp" — the escape is the real string, as summaries.test.ts writes it.
    expect(items).toEqual([{ key: 'short-jenius', tone: 'warn', text: 'Jenius: Rp\u00a037.500.000 set aside, Rp\u00a021.000.000 here', action: 'Review', to: '/net-worth/assets/$accountId', params: { accountId: 'jenius' } }]);
  });
  it('says nothing about an account that holds all it promised', () => {
    expect(attentionItems([], [], [], [], [], [], [{ ...short, balanceMinor: 40_000_000, freeMinor: 2_500_000, shortMinor: 0, state: 'covered' as const }])).toEqual([]);
  });
  it('reads an overdrawn account as holding nothing, not a negative figure', () => {
    const items = attentionItems([], [], [], [], [], [], [{ ...short, balanceMinor: -300_000, freeMinor: -37_800_000, shortMinor: 37_500_000 }]);
    expect(items[0]!.text).toBe('Jenius: Rp\u00a037.500.000 set aside, Rp\u00a00 here');
  });
  it('still passes on a figure it could not convert', () => {
    const items = attentionItems([], [], [goalPlanRow({ status: 'funded', unconvertedWarning: 'US$100,03 is not counted here' })]);
    expect(items[0]!.text).toContain('US$100,03');
  });
});

const idle = (partial: Partial<IdleCashRow> = {}): IdleCashRow => ({
  accountId: 'rdn',
  name: 'RDN Stockbit',
  currency: 'IDR',
  planGroup: 'invest',
  amountMinor: 1_011_019,
  since: '2026-10-05',
  ...partial,
});

describe('attentionItems with idle cash', () => {
  it('lists cash waiting at the broker, with the date it arrived', () => {
    const items = attentionItems([], [], [], [idle()]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ tone: 'info', action: 'Buy', to: '/net-worth/assets' });
    expect(items[0]!.text).toBe(`${formatMinor(1_011_019, 'IDR')} has been waiting in RDN Stockbit since 5 Oct 2026`);
  });

  it('says nothing about a broker account that holds nothing', () => {
    expect(attentionItems([], [], [], [idle({ amountMinor: 0 })])).toEqual([]);
  });

  it('leaves an everyday bank account alone, since money there is meant to be spent', () => {
    expect(attentionItems([], [], [], [idle({ accountId: 'bca', name: 'BCA Tahapan', planGroup: 'liquid', amountMinor: 50_000_000 })])).toEqual([]);
  });
});

const loan = (partial: Partial<PersonLoanRow> = {}): PersonLoanRow => ({
  accountId: 'andi',
  reason: 'Motorcycle repair',
  openedOn: '2026-08-05',
  originalMinor: 10_000_000,
  balanceMinor: 10_000_000,
  repaidMinor: 0,
  dueOn: '2026-09-18',
  dueState: 'due_soon',
  dueLabel: 'Due in 6 days',
  status: 'open',
  currency: 'IDR',
  ...partial,
});

const debtor = (partial: Partial<PersonDebtRow> = {}): PersonDebtRow => ({
  personName: 'Andi',
  direction: 'lent',
  currency: 'IDR',
  totalMinor: 10_000_000,
  loans: [loan()],
  dueState: 'due_soon',
  ...partial,
});

describe('attentionItems with debts', () => {
  it('names who owes what, and when it is due', () => {
    const items = attentionItems([], [], [], [], [debtor()]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ tone: 'warn', action: 'Chase', to: '/net-worth/lend-borrow' });
    expect(items[0]!.text).toBe(`Owed by Andi ${formatMinor(10_000_000, 'IDR')} · Due in 6 days`);
  });

  it('says how late an overdue loan is', () => {
    const items = attentionItems([], [], [], [], [debtor({ dueState: 'overdue', loans: [loan({ dueState: 'overdue', dueLabel: '11 days overdue' })] })]);
    expect(items[0]!.text).toContain('11 days overdue');
  });

  it('turns it around for money you owe', () => {
    const items = attentionItems([], [], [], [], [debtor({ personName: 'Budi', direction: 'borrowed' })]);
    expect(items[0]!.text).toContain('Owed to Budi');
    expect(items[0]).toMatchObject({ action: 'Pay' });
  });

  it('says nothing about a loan due in two months', () => {
    expect(attentionItems([], [], [], [], [debtor({ dueState: 'none', loans: [loan({ dueState: 'none', dueLabel: 'Due 30 Nov 2026' })] })])).toEqual([]);
  });

  it('says nothing about a loan already settled', () => {
    expect(attentionItems([], [], [], [], [debtor({ loans: [loan({ status: 'settled', dueState: 'none', dueLabel: '' })] })])).toEqual([]);
  });
});

const loanRow = (partial: Partial<LoanAttention> = {}): LoanAttention => ({
  accountId: 'kpr',
  lenderName: 'Bank BTN',
  currency: 'IDR',
  paymentDueMinor: null,
  paymentDueOn: null,
  fixedRateEndsOn: null,
  lastInstallmentOf: null,
  ...partial,
});

describe('attentionItems with loans', () => {
  it('names the lender and the amount when a payment is nearly due', () => {
    const items = attentionItems([], [], [], [], [], [loanRow({ paymentDueMinor: 7_099_866, paymentDueOn: '2026-09-25' })]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ tone: 'warn', action: 'Record', to: '/net-worth/loans' });
    expect(items[0]!.text).toBe(`Bank BTN wants ${formatMinor(7_099_866, 'IDR')} on 25 Sept 2026`);
  });

  it('says nothing about a loan with no payment coming', () => {
    expect(attentionItems([], [], [], [], [], [loanRow()])).toEqual([]);
  });

  it('warns that a fixed rate is about to end', () => {
    const items = attentionItems([], [], [], [], [], [loanRow({ fixedRateEndsOn: '2026-10-22' })]);

    expect(items[0]!.text).toContain('the fixed rate ends 22 Oct 2026');
    expect(items[0]).toMatchObject({ tone: 'info', to: '/net-worth/loans' });
  });

  it('says when a plan reaches its last instalment', () => {
    const items = attentionItems([], [], [], [], [], [loanRow({ lastInstallmentOf: 'iBox Grand Indonesia' })]);

    expect(items[0]!.text).toBe('iBox Grand Indonesia is on its last instalment this month');
  });

  it('lists each thing that needs doing, with its own key', () => {
    const items = attentionItems([], [], [], [], [], [
      loanRow({ paymentDueMinor: 7_099_866, paymentDueOn: '2026-09-25', fixedRateEndsOn: '2026-10-22', lastInstallmentOf: 'iBox' }),
    ]);

    expect(items).toHaveLength(3);
    expect(new Set(items.map((item) => item.key)).size).toBe(3);
  });
});

describe('pockets on the overview', () => {
  it('folds an account’s pockets into one row at their total, marked ≈ when one is in another currency', async () => {
    const { foldPockets } = await import('./overview-rows');
    const accounts = [
      { id: 'wise', name: 'Wise', kind: 'asset', parentId: null, currency: null },
      { id: 'wise-usd', name: 'Wise · USD', kind: 'asset', parentId: 'wise', currency: 'USD' },
      { id: 'wise-sgd', name: 'Wise · SGD', kind: 'asset', parentId: 'wise', currency: 'SGD' },
      { id: 'bca', name: 'BCA', kind: 'asset', parentId: null, currency: 'IDR' },
    ] as const;
    const [cash] = foldPockets(
      [{ key: 'cash', label: 'Cash', totalMinor: 0, rows: [
        { accountId: 'bca', name: 'BCA', amountMinor: 1_000, note: null },
        { accountId: 'wise-usd', name: 'Wise · USD', amountMinor: 1_600_000, note: null },
        { accountId: 'wise-sgd', name: 'Wise · SGD', amountMinor: 1_200_000, note: null },
      ] }] as never,
      accounts as never,
      'IDR',
    );
    expect(cash!.rows).toEqual([
      { accountId: 'bca', name: 'BCA', amountMinor: 1_000, note: null },
      { accountId: 'wise', name: 'Wise', amountMinor: 2_800_000, note: null, approx: true },
    ]);
  });
});

describe('shownSections', () => {
  const group = (key: string, amounts: number[]) => ({
    key,
    label: key,
    totalMinor: amounts.reduce((sum, amount) => sum + amount, 0),
    rows: amounts.map((amountMinor, index) => ({ accountId: `${key}-${index}`, name: `${key} ${index}`, amountMinor, note: null })),
  });

  it('leaves Receivables out when every row in it is 0', () => {
    const groups = [group('liquid', [2_500_000]), group('receivable', [0, 0]), group('invest', [0])];
    expect(shownSections(groups).map((g) => g.key)).toEqual(['liquid', 'invest']);
  });

  it('keeps Receivables, every row of it, while one row is owed', () => {
    const groups = [group('receivable', [0, 750_000])];
    expect(shownSections(groups)).toEqual(groups);
  });

  it('keeps Receivables when a row is only waiting for a rate', () => {
    expect(shownSections([group('receivable', [0])], new Set(['receivable-0'])).map((g) => g.key)).toEqual(['receivable']);
  });
});
