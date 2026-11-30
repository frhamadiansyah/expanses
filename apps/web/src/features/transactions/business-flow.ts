import type { BusinessMonth } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';

/**
 * The Business Cashflow chart: four columns, money in on the left, where it went on the right.
 *
 * 1. Income categories (pass-through already left out), then Reimbursement, then the gap when more was spent than
 *    came in: Loss when there were sales, Not paid back yet when there were none.
 * 2. One middle node, Revenue (sales, and in covers spent) or Spent, worth whichever of in and spent is bigger.
 * 3. COGS, OPEX and, with a profit, Operating profit; without one, Tax sits beside the costs. A month with no sales
 *    that was paid back more than it spent shows the difference as a grey Paid back extra.
 * 4. Each cost's top-level group; under Operating profit, Tax then Net profit.
 *
 * The lines under the chart: Gross, Operating and Net profit or loss when there were sales (a percent of sales
 * only for a profit), Paid back when anything was paid back or nothing sold, and the clients' money when it is not
 * even.
 */

export type FlowTone = 'source' | 'reimbursement' | 'loss' | 'not_paid' | 'middle' | 'cogs' | 'opex' | 'tax' | 'profit' | 'net' | 'extra' | 'category';

export interface FlowNodeSpec {
  id: string;
  label: string;
  minor: number;
  tone: FlowTone;
  /** An income category's or a cost group's id. */
  categoryId?: string;
  /** Column 3 only: a percent of the middle node. */
  share?: number;
}

export interface FlowLine {
  label: string;
  value: string;
  tone: 'plain' | 'good' | 'bad' | 'grey';
}

export interface BusinessFlow {
  middle: 'Revenue' | 'Spent';
  columns: FlowNodeSpec[][];
  links: { from: string; to: string; minor: number }[];
  lines: FlowLine[];
}

type CostKind = 'cogs' | 'opex' | 'tax';
const COST_LABEL: Record<CostKind, string> = { cogs: 'COGS', opex: 'OPEX', tax: 'Tax' };

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const biggestFirst = <T extends { minor: number; label: string }>(a: T, b: T) => b.minor - a.minor || a.label.localeCompare(b.label);

export function buildBusinessFlow(m: BusinessMonth, currency: string): BusinessFlow {
  const figure = (minor: number) => bareFigure(minor, currency);
  // An income or a cost group with more refunds than money counts as zero (final review M2): column 1 and column 4 leave
  // it out, so a total that netted it would sum past the nodes drawn under it.
  const sales = sum(m.income.map((row) => Math.max(0, row.minor)));
  const into = sales + m.reimbursedMinor;
  /** A cost kind's top-level groups, each its categories summed, refunds netted. */
  const groupsOf = (kind: CostKind) => {
    const groups = new Map<string, FlowNodeSpec>();
    for (const row of m.expenses) {
      if (row.countsAs !== kind) continue;
      const id = `group:${kind}:${row.groupId}`;
      const group = groups.get(id) ?? { id, label: row.groupName, minor: 0, tone: 'category' as const, categoryId: row.groupId };
      group.minor += row.minor;
      groups.set(id, group);
    }
    return [...groups.values()];
  };
  const costOf = (kind: CostKind) => sum(groupsOf(kind).map((group) => Math.max(0, group.minor)));
  const cogs = costOf('cogs');
  const opex = costOf('opex');
  const tax = costOf('tax');
  const spent = cogs + opex + tax;
  const operating = into - cogs - opex;
  const net = operating - tax;

  const middle: BusinessFlow['middle'] = sales > 0 && into >= spent ? 'Revenue' : 'Spent';
  const middleMinor = Math.max(into, spent);
  const share = (minor: number) => (middleMinor > 0 ? Math.round((minor * 100) / middleMinor) : 0);

  const columns: FlowNodeSpec[][] = [[], [{ id: 'middle', label: middle, minor: middleMinor, tone: 'middle' }], [], []];
  const links: BusinessFlow['links'] = [];
  const add = (column: number, node: FlowNodeSpec, from: string | null, to: string | null) => {
    columns[column]!.push(node);
    if (from) links.push({ from, to: node.id, minor: node.minor });
    if (to) links.push({ from: node.id, to, minor: node.minor });
  };

  // Column 1.
  const incomeNodes = m.income
    .filter((row) => row.minor > 0)
    .map((row): FlowNodeSpec => ({ id: `income:${row.categoryId}`, label: row.name, minor: row.minor, tone: 'source', categoryId: row.categoryId }))
    .sort(biggestFirst);
  for (const node of incomeNodes) add(0, node, null, 'middle');
  if (m.reimbursedMinor > 0) add(0, { id: 'reimbursement', label: 'Reimbursement', minor: m.reimbursedMinor, tone: 'reimbursement' }, null, 'middle');
  if (spent > into) {
    // A workspace that pays nothing back (another currency than the owner's) never reads "Not paid back yet".
    add(0, sales > 0 || !m.reimbursable ? { id: 'gap', label: 'Loss', minor: spent - into, tone: 'loss' } : { id: 'gap', label: 'Not paid back yet', minor: spent - into, tone: 'not_paid' }, null, 'middle');
  }

  // Columns 3 and 4.
  const profit = sales > 0 && into >= spent && net >= 0;
  const cost = (kind: CostKind) => {
    const minor = kind === 'cogs' ? cogs : kind === 'opex' ? opex : tax;
    if (minor <= 0) return;
    add(2, { id: kind, label: COST_LABEL[kind], minor, tone: kind, share: share(minor) }, 'middle', null);
    for (const group of groupsOf(kind).filter((g) => g.minor > 0).sort(biggestFirst)) add(3, group, kind, null);
  };
  cost('cogs');
  cost('opex');
  if (profit) {
    if (operating > 0) {
      add(2, { id: 'profit', label: 'Operating profit', minor: operating, tone: 'profit', share: share(operating) }, 'middle', null);
      if (tax > 0) add(3, { id: 'profit-tax', label: 'Tax', minor: tax, tone: 'tax' }, 'profit', null);
      if (net > 0) add(3, { id: 'net', label: 'Net profit', minor: net, tone: 'net' }, 'profit', null);
    }
  } else {
    cost('tax');
    if (sales === 0 && into > spent) add(2, { id: 'extra', label: 'Paid back extra', minor: into - spent, tone: 'extra', share: share(into - spent) }, 'middle', null);
  }

  // The lines under the chart.
  const lines: FlowLine[] = [];
  if (sales > 0) {
    const withShare = (minor: number) => `${figure(minor)} · ${Math.round((minor * 100) / sales)}%`;
    const gross = sales - cogs;
    lines.push(gross >= 0 ? { label: 'Gross profit', value: withShare(gross), tone: 'plain' } : { label: 'Gross loss', value: figure(-gross), tone: 'bad' });
    lines.push(operating >= 0 ? { label: 'Operating profit', value: withShare(operating), tone: 'plain' } : { label: 'Operating loss', value: figure(-operating), tone: 'bad' });
    lines.push(net >= 0 ? { label: 'Net profit', value: withShare(net), tone: 'good' } : { label: 'Net loss', value: figure(-net), tone: 'bad' });
  }
  if (m.reimbursable && (m.reimbursedMinor > 0 || sales === 0)) lines.push({ label: 'Paid back', value: `${figure(m.reimbursedMinor)} of ${figure(spent)}`, tone: 'plain' });
  const { inMinor, outMinor } = m.clientMoney;
  if (outMinor > inMinor) lines.push({ label: 'Client money', value: `still owed ${figure(outMinor - inMinor)}`, tone: 'grey' });
  else if (inMinor > outMinor) lines.push({ label: 'Client money', value: `held ${figure(inMinor - outMinor)}`, tone: 'plain' });

  return { middle, columns, links, lines };
}
