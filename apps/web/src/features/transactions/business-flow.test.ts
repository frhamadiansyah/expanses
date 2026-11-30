import type { BusinessMonth } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { type BusinessFlow, buildBusinessFlow } from './business-flow';

type Expense = BusinessMonth['expenses'][number];

const sale = (name: string, minor: number): BusinessMonth['income'][number] => ({ categoryId: `inc-${name}`, name, colourKey: null, minor, countsAs: null });
const cost = (groupName: string, name: string, minor: number, countsAs: Expense['countsAs']): Expense => ({
  categoryId: `cat-${name}`,
  groupId: `grp-${groupName}`,
  groupName,
  name,
  minor,
  countsAs,
});
const month = (over: Partial<BusinessMonth>): BusinessMonth => ({ income: [], reimbursedMinor: 0, reimbursable: true, expenses: [], clientMoney: { inMinor: 0, outMinor: 0 }, ...over });

const ids = (flow: BusinessFlow, column: number) => flow.columns[column]!.map((node) => node.id);
const node = (flow: BusinessFlow, id: string) => flow.columns.flat().find((n) => n.id === id);
const line = (flow: BusinessFlow, label: string) => flow.lines.find((l) => l.label === label);

describe('buildBusinessFlow', () => {
  it('T1: service fees, OPEX and a little tax make Revenue with Operating profit › Tax · Net profit', () => {
    const flow = buildBusinessFlow(
      month({
        income: [sale('Service fees', 750_000)],
        expenses: [cost('Marketing', 'Ads', 270_000, 'opex'), cost('Place & running', 'Rent', 150_000, 'opex'), cost('Taxes', 'Final tax', 3_750, 'tax')],
      }),
      'IDR',
    );
    expect(flow.middle).toBe('Revenue');
    expect(ids(flow, 0)).toEqual(['income:inc-Service fees']);
    expect(node(flow, 'middle')).toMatchObject({ label: 'Revenue', minor: 750_000, tone: 'middle' });
    expect(ids(flow, 2)).toEqual(['opex', 'profit']);
    expect(node(flow, 'opex')).toMatchObject({ label: 'OPEX', minor: 420_000, share: 56 });
    expect(node(flow, 'profit')).toMatchObject({ label: 'Operating profit', minor: 330_000, tone: 'profit', share: 44 });
    expect(ids(flow, 3)).toEqual(['group:opex:grp-Marketing', 'group:opex:grp-Place & running', 'profit-tax', 'net']);
    expect(node(flow, 'group:opex:grp-Marketing')).toMatchObject({ label: 'Marketing', minor: 270_000, tone: 'category', categoryId: 'grp-Marketing' });
    expect(node(flow, 'profit-tax')).toMatchObject({ label: 'Tax', minor: 3_750, tone: 'tax' });
    expect(node(flow, 'net')).toMatchObject({ label: 'Net profit', minor: 326_250, tone: 'net' });
    expect(flow.links).toEqual(
      expect.arrayContaining([
        { from: 'income:inc-Service fees', to: 'middle', minor: 750_000 },
        { from: 'middle', to: 'opex', minor: 420_000 },
        { from: 'middle', to: 'profit', minor: 330_000 },
        { from: 'opex', to: 'group:opex:grp-Marketing', minor: 270_000 },
        { from: 'profit', to: 'profit-tax', minor: 3_750 },
        { from: 'profit', to: 'net', minor: 326_250 },
      ]),
    );
    expect(flow.lines).toEqual([
      { label: 'Gross profit', value: '750.000 · 100%', tone: 'plain' },
      { label: 'Operating profit', value: '330.000 · 44%', tone: 'plain' },
      { label: 'Net profit', value: '326.250 · 44%', tone: 'good' },
    ]);
  });

  it('T2: goods with COGS: Gross profit 60%, Net profit 30%', () => {
    const flow = buildBusinessFlow(
      month({
        income: [sale('Product sales', 5_000_000)],
        expenses: [cost('Product cost', 'Stock', 2_000_000, 'cogs'), cost('Marketing', 'Ads', 1_500_000, 'opex'), cost('Taxes', 'Final tax', 25_000, 'tax')],
      }),
      'IDR',
    );
    expect(flow.middle).toBe('Revenue');
    expect(ids(flow, 2)).toEqual(['cogs', 'opex', 'profit']);
    expect(node(flow, 'cogs')).toMatchObject({ label: 'COGS', minor: 2_000_000, tone: 'cogs', share: 40 });
    expect(ids(flow, 3)).toEqual(['group:cogs:grp-Product cost', 'group:opex:grp-Marketing', 'profit-tax', 'net']);
    expect(line(flow, 'Gross profit')?.value).toBe('3.000.000 · 60%');
    expect(line(flow, 'Net profit')?.value).toBe('1.475.000 · 30%');
  });

  it('T3: spent more than sales: Spent in the middle, Loss in column 1, Tax beside the costs', () => {
    const flow = buildBusinessFlow(
      month({
        income: [sale('Product sales', 1_500_000)],
        expenses: [cost('Product cost', 'Stock', 1_000_000, 'cogs'), cost('Marketing', 'Ads', 1_000_000, 'opex'), cost('Taxes', 'Final tax', 7_500, 'tax')],
      }),
      'IDR',
    );
    expect(flow.middle).toBe('Spent');
    expect(node(flow, 'middle')).toMatchObject({ label: 'Spent', minor: 2_007_500 });
    expect(ids(flow, 0)).toEqual(['income:inc-Product sales', 'gap']);
    expect(node(flow, 'gap')).toMatchObject({ label: 'Loss', minor: 507_500, tone: 'loss' });
    expect(ids(flow, 2)).toEqual(['cogs', 'opex', 'tax']);
    expect(node(flow, 'tax')).toMatchObject({ label: 'Tax', minor: 7_500, tone: 'tax' });
    expect(ids(flow, 3)).toEqual(['group:cogs:grp-Product cost', 'group:opex:grp-Marketing', 'group:tax:grp-Taxes']);
    expect(node(flow, 'profit')).toBeUndefined();
    expect(flow.lines).toEqual([
      { label: 'Gross profit', value: '500.000 · 33%', tone: 'plain' },
      { label: 'Operating loss', value: '500.000', tone: 'bad' },
      { label: 'Net loss', value: '507.500', tone: 'bad' },
    ]);
  });

  it('R1: only a part paid back: Not paid back yet fills column 1 and only Paid back is written', () => {
    const flow = buildBusinessFlow(month({ reimbursedMinor: 1_000_000, expenses: [cost('Travel', 'Flights', 2_000_000, 'opex')] }), 'IDR');
    expect(flow.middle).toBe('Spent');
    expect(ids(flow, 0)).toEqual(['reimbursement', 'gap']);
    expect(node(flow, 'reimbursement')).toMatchObject({ label: 'Reimbursement', minor: 1_000_000, tone: 'reimbursement' });
    expect(node(flow, 'gap')).toMatchObject({ label: 'Not paid back yet', minor: 1_000_000, tone: 'not_paid' });
    expect(flow.lines).toEqual([{ label: 'Paid back', value: '1.000.000 of 2.000.000', tone: 'plain' }]);
  });

  it('a workspace in another currency than the owner’s (no reimbursement): the gap is a Loss and no Paid back line', () => {
    const flow = buildBusinessFlow(month({ reimbursable: false, expenses: [cost('Travel', 'Flights', 2_000_000, 'opex')] }), 'USD');
    expect(flow.middle).toBe('Spent');
    expect(ids(flow, 0)).toEqual(['gap']);
    expect(node(flow, 'gap')).toMatchObject({ label: 'Loss', minor: 2_000_000, tone: 'loss' });
    expect(flow.lines.some((l) => /paid back/i.test(l.label))).toBe(false);
    expect(flow.columns.flat().some((n) => /paid back|reimbursement/i.test(n.label))).toBe(false);
  });

  it('a group with more refunds than spending counts as zero: column 3 is the sum of its column-4 groups (final review M2)', () => {
    const flow = buildBusinessFlow(
      month({
        income: [sale('Product sales', 2_000_000)],
        expenses: [
          cost('Marketing', 'Ads', 500_000, 'opex'),
          cost('Travel', 'Flights', 100_000, 'opex'),
          cost('Travel', 'Flight refund', -300_000, 'opex'),
          cost('Product cost', 'Stock', 400_000, 'cogs'),
          cost('Packaging', 'Boxes', -50_000, 'cogs'),
        ],
      }),
      'IDR',
    );
    const children = (parent: string) => flow.links.filter((l) => l.from === parent).reduce((total, l) => total + l.minor, 0);
    expect(node(flow, 'opex')?.minor).toBe(500_000);
    expect(children('opex')).toBe(500_000);
    expect(node(flow, 'cogs')?.minor).toBe(400_000);
    expect(children('cogs')).toBe(400_000);
    expect(ids(flow, 3)).not.toContain('group:opex:grp-Travel');
  });

  it('an income with more refunds than sales counts as zero: the middle is the sum of column 1 (final review M2)', () => {
    const flow = buildBusinessFlow(
      month({ income: [sale('Product sales', 1_000_000), sale('Service fees', -100_000)], expenses: [cost('Marketing', 'Ads', 200_000, 'opex')] }),
      'IDR',
    );
    expect(ids(flow, 0)).toEqual(['income:inc-Product sales']);
    expect(node(flow, 'middle')).toMatchObject({ label: 'Revenue', minor: 1_000_000 });
    const intoMiddle = flow.links.filter((l) => l.to === 'middle').reduce((total, l) => total + l.minor, 0);
    expect(intoMiddle).toBe(1_000_000);
  });

  it('R2: all paid back: Spent, no gap', () => {
    const flow = buildBusinessFlow(month({ reimbursedMinor: 2_000_000, expenses: [cost('Travel', 'Flights', 2_000_000, 'opex')] }), 'IDR');
    expect(flow.middle).toBe('Spent');
    expect(ids(flow, 0)).toEqual(['reimbursement']);
    expect(ids(flow, 2)).toEqual(['opex']);
    expect(flow.lines).toEqual([{ label: 'Paid back', value: '2.000.000 of 2.000.000', tone: 'plain' }]);
  });

  it('R3: sales and reimbursement short of spending: Loss, Gross loss with no percent, Paid back written', () => {
    const flow = buildBusinessFlow(
      month({
        income: [sale('Product sales', 1_000_000)],
        reimbursedMinor: 800_000,
        expenses: [cost('Product cost', 'Stock', 1_250_000, 'cogs'), cost('Travel', 'Flights', 750_000, 'opex')],
      }),
      'IDR',
    );
    expect(flow.middle).toBe('Spent');
    expect(ids(flow, 0)).toEqual(['income:inc-Product sales', 'reimbursement', 'gap']);
    expect(node(flow, 'gap')).toMatchObject({ label: 'Loss', minor: 200_000, tone: 'loss' });
    expect(flow.lines).toEqual([
      { label: 'Gross loss', value: '250.000', tone: 'bad' },
      { label: 'Operating loss', value: '200.000', tone: 'bad' },
      { label: 'Net loss', value: '200.000', tone: 'bad' },
      { label: 'Paid back', value: '800.000 of 2.000.000', tone: 'plain' },
    ]);
  });

  it('over-reimbursed: Spent in the middle at what came in, grey Paid back extra in column 3 with no child', () => {
    const flow = buildBusinessFlow(month({ reimbursedMinor: 2_500_000, expenses: [cost('Travel', 'Flights', 2_000_000, 'opex')] }), 'IDR');
    expect(flow.middle).toBe('Spent');
    expect(node(flow, 'middle')?.minor).toBe(2_500_000);
    expect(ids(flow, 0)).toEqual(['reimbursement']);
    expect(ids(flow, 2)).toEqual(['opex', 'extra']);
    expect(node(flow, 'extra')).toMatchObject({ label: 'Paid back extra', minor: 500_000, tone: 'extra', share: 20 });
    expect(ids(flow, 3)).toEqual(['group:opex:grp-Travel']);
    expect(flow.links.some((link) => link.from === 'extra')).toBe(false);
    expect(flow.lines).toEqual([{ label: 'Paid back', value: '2.500.000 of 2.000.000', tone: 'plain' }]);
  });

  it('sums the categories of one group into one column-4 node, biggest group first', () => {
    const flow = buildBusinessFlow(
      month({
        income: [sale('Small', 100_000), sale('Big', 2_000_000)],
        expenses: [cost('Place & running', 'Rent', 300_000, 'opex'), cost('Marketing', 'Ads', 200_000, 'opex'), cost('Marketing', 'Print', 150_000, 'opex')],
      }),
      'IDR',
    );
    expect(ids(flow, 0)).toEqual(['income:inc-Big', 'income:inc-Small']);
    expect(ids(flow, 3).slice(0, 2)).toEqual(['group:opex:grp-Marketing', 'group:opex:grp-Place & running']);
    expect(node(flow, 'group:opex:grp-Marketing')?.minor).toBe(350_000);
  });

  it('writes client money still owed (grey) or held, and nothing when even', () => {
    const base = { income: [sale('Service fees', 1_000_000)], expenses: [cost('Marketing', 'Ads', 100_000, 'opex')] };
    const owed = buildBusinessFlow(month({ ...base, clientMoney: { inMinor: 400_000, outMinor: 650_000 } }), 'IDR');
    expect(line(owed, 'Client money')).toEqual({ label: 'Client money', value: 'still owed 250.000', tone: 'grey' });
    const held = buildBusinessFlow(month({ ...base, clientMoney: { inMinor: 900_000, outMinor: 650_000 } }), 'IDR');
    expect(line(held, 'Client money')).toEqual({ label: 'Client money', value: 'held 250.000', tone: 'plain' });
    const even = buildBusinessFlow(month({ ...base, clientMoney: { inMinor: 650_000, outMinor: 650_000 } }), 'IDR');
    expect(line(even, 'Client money')).toBeUndefined();
    expect(line(even, 'Paid back')).toBeUndefined();
  });

  it('keeps column totals equal: column 1 = middle = column 3', () => {
    for (const m of [
      month({ income: [sale('Service fees', 750_000)], expenses: [cost('Marketing', 'Ads', 420_000, 'opex'), cost('Taxes', 'Final tax', 3_750, 'tax')] }),
      month({ income: [sale('Product sales', 1_500_000)], expenses: [cost('Product cost', 'Stock', 1_000_000, 'cogs'), cost('Taxes', 'Final tax', 600_000, 'tax')] }),
      month({ reimbursedMinor: 2_500_000, expenses: [cost('Travel', 'Flights', 2_000_000, 'opex')] }),
    ]) {
      const flow = buildBusinessFlow(m, 'IDR');
      const total = (column: number) => flow.columns[column]!.reduce((sum, n) => sum + n.minor, 0);
      expect(total(0)).toBe(node(flow, 'middle')!.minor);
      expect(total(2)).toBe(node(flow, 'middle')!.minor);
    }
  });
});
