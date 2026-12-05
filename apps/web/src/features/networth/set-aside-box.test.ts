import type { AccountSetAsideRow } from '@expanses/db';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { reservedRows, SetAsideBox } from './SetAsidePanel';
import { readReservedFolded, RESERVED_FOLD_KEY, writeReservedFolded } from './reserved-fold';

/*
 * The account page's Reserved box, B1 (owner, 5 Dec 2026, mockup 2026-12-05-account-reserved-fold.html, top option): one
 * box — Reserved and Free to spend side by side, the one share bar under them, and, unless folded, every goal and sinking
 * fund claiming money in the account on one line each. Invented: City Savings, balance 10.000.000.
 */

const goal = (patch: Partial<AccountSetAsideRow['goals'][number]> & { goalId: string; name: string; promisedMinor: number }) => ({
  rank: 0,
  coveredMinor: patch.promisedMinor,
  shortMinor: 0,
  borrowedShortMinor: 0,
  ...patch,
});

const fund = (patch: Partial<AccountSetAsideRow['funds'][number]> & { key: string; name: string; promisedMinor: number }) => ({
  billId: patch.key,
  categoryId: null,
  coveredMinor: patch.promisedMinor,
  shortMinor: 0,
  targetMinor: 1_200_000,
  dueMonth: '2027-03',
  monthlyMinor: null,
  startsOn: null,
  ...patch,
});

const view = (patch: Partial<AccountSetAsideRow>): AccountSetAsideRow => {
  const goals = patch.goals ?? [];
  const funds = patch.funds ?? [];
  const setAsideMinor = [...goals, ...funds].reduce((sum, row) => sum + row.promisedMinor, 0);
  const balanceMinor = patch.balanceMinor ?? 10_000_000;
  const shortMinor = Math.max(0, setAsideMinor - balanceMinor);
  return { accountId: 'city', name: 'City Savings', currency: 'IDR', balanceMinor, setAsideMinor, freeMinor: balanceMinor - setAsideMinor, shortMinor, state: setAsideMinor === 0 ? 'none' : shortMinor > 0 ? 'short' : 'covered', goals, funds, ...patch };
};

const city = view({
  goals: [goal({ goalId: 'ef', name: 'Emergency Fund', promisedMinor: 3_000_000 })],
  funds: [fund({ key: 'hi', name: 'Health insurance', promisedMinor: 733_334, dueMonth: '2027-03' }), fund({ key: 'tax', name: 'Car tax', promisedMinor: 600_000, targetMinor: 2_400_000, dueMonth: '2027-09' })],
});

const render = (v: AccountSetAsideRow, folded = false) => renderToStaticMarkup(createElement(SetAsideBox, { view: v, folded, onFold: () => {}, onOpen: () => {} }));
const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('B1: the account’s Reserved box', () => {
  it('open: Reserved ⌄ and Free to spend side by side, one bar, then a goal and funds one line each, no legend or row bars', () => {
    const html = render(city);
    expect(text(html)).toContain('Reserved');
    expect(text(html)).toContain('Free to spend');
    expect(html).toMatch(/data-testid="set-aside-reserved"[^>]*>[^<]*<span[^>]*>Rp\s?4\.333\.334/);
    expect(html).toMatch(/data-testid="set-aside-free"[^>]*>[^<]*<span[^>]*>Rp\s?5\.666\.666/);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-direction="down"');
    // One bar, no legend: no "%" anywhere on the page.
    expect(html.match(/data-shape=/g)).toHaveLength(1);
    expect(text(html)).not.toContain('%');
    // Each row: name, grey " · Goal" or " · <month paid>", the figure.
    expect(reservedRows(city).map((row) => [row.name, row.grey, row.minor])).toEqual([
      ['Emergency Fund', 'Goal', 3_000_000],
      ['Health insurance', 'March', 733_334],
      ['Car tax', 'September', 600_000],
    ]);
    expect(html).toContain('data-testid="goal-row-Emergency Fund"');
    expect(html).toContain('data-testid="fund-row-Health insurance"');
    expect(text(html)).toContain('· March');
    expect(text(html)).toContain('· September');
    expect(text(html)).not.toContain('Promised to');
    expect(text(html)).not.toContain('Sinking funds');
    expect(text(html)).not.toMatch(/\bof\b/);
    // No per-row bars: the rows draw only a round dot.
    expect(html).not.toContain('fund-bar');
  });

  it('each row’s dot is its bar colour: goals coloured, funds amber', () => {
    const rows = reservedRows(city);
    expect(rows[0]!.className).toBe('bg-cyan-600');
    expect(rows[1]!.className).toBe('bg-amber-500');
    expect(rows[2]!.className).toBe('bg-amber-500');
  });

  it('folded: the two figures and the bar, the chevron ›, no rows', () => {
    const html = render(city, true);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-direction="right"');
    expect(html).toContain('data-testid="set-aside-reserved"');
    expect(html.match(/data-shape=/g)).toHaveLength(1);
    expect(html).not.toContain('row-Emergency Fund');
    expect(html).not.toContain('row-Health insurance');
  });

  it('a short account: the Short part of the bar red, Free to spend in alarm, the short rows’ figures red, no "Short by" words', () => {
    const short = view({
      balanceMinor: 3_200_000,
      goals: [goal({ goalId: 'ef', name: 'Emergency Fund', promisedMinor: 3_000_000 })],
      funds: [fund({ key: 'hi', name: 'Health insurance', promisedMinor: 733_334, coveredMinor: 200_000, shortMinor: 533_334 })],
    });
    const html = render(short);
    expect(html).toContain('var(--mean-bad)');
    expect(html).toMatch(/<span class="[^"]*ph-alarm-tone[^"]*" data-testid="set-aside-free"/);
    expect(render(city)).not.toMatch(/<span class="[^"]*ph-alarm-tone[^"]*" data-testid="set-aside-free"/);
    // Option 1 (owner, 5 Dec 2026): each line says what is promised to it here, red where short — so the lines always add
    // up to Reserved, and what is missing is the bar's red part and Free to spend below nought.
    expect(reservedRows(short).map((row) => [row.name, row.minor, row.short])).toEqual([
      ['Emergency Fund', 3_000_000, false],
      ['Health insurance', 733_334, true],
    ]);
    expect(reservedRows(short).reduce((sum, row) => sum + row.minor, 0)).toBe(short.setAsideMinor);
    expect(html).toContain('aria-label="Health insurance, March, Rp');
    expect(html).toMatch(/aria-label="Health insurance, March, Rp\s?733\.334, short"/);
    expect(html).toMatch(/data-testid="fund-row-Health insurance"[\s\S]*?data-testid="set-aside-figure"[^>]*data-short="true"/);
    expect(text(html)).not.toMatch(/short by/i);
  });

  it('a fund not yet started: its grey part says when it begins, kept short', () => {
    const waiting = view({ funds: [fund({ key: 'club', billId: null, name: 'After school club', promisedMinor: 0, coveredMinor: 0, dueMonth: '2027-07', monthlyMinor: 250_000, startsOn: '2027-01-01' })] });
    expect(reservedRows(waiting)[0]).toMatchObject({ name: 'After school club', grey: 'July · from January', minor: 0 });
    expect(text(render(waiting))).toContain('· July · from January');
  });

  it('a row opens what it opened before: a goal the goals, a bill’s fund the bill, a budget’s fund the Plan', () => {
    const rows = reservedRows(view({ goals: [goal({ goalId: 'ef', name: 'EF', promisedMinor: 1 })], funds: [fund({ key: 'hi', name: 'HI', promisedMinor: 1 }), fund({ key: 'b1', billId: null, name: 'Club', promisedMinor: 1 })] }));
    expect(rows.map((row) => row.opens)).toEqual([{ kind: 'goals' }, { kind: 'bill', billId: 'hi' }, { kind: 'plan' }]);
  });

  it('a short goal reads what is promised to it, red; the lines add up to Reserved (option 1)', () => {
    // Daily Bank holds 9.000.000 against 10.000.000 promised: Car tax is covered first, Emergency Fund is the one short.
    const daily = view({
      balanceMinor: 9_000_000,
      goals: [goal({ goalId: 'ef', name: 'Emergency Fund', promisedMinor: 8_000_000, coveredMinor: 7_000_000, shortMinor: 1_000_000 })],
      funds: [fund({ key: 'tax', name: 'Car tax', promisedMinor: 2_000_000, dueMonth: '2027-09' })],
    });
    expect(reservedRows(daily).map((row) => [row.name, row.minor, row.short])).toEqual([
      ['Emergency Fund', 8_000_000, true],
      ['Car tax', 2_000_000, false],
    ]);
    const html = render(daily);
    expect(html).toMatch(/data-testid="set-aside-reserved"[^>]*>[^<]*<span[^>]*>Rp\s?10\.000\.000/);
    expect(html).toMatch(/data-testid="goal-row-Emergency Fund"[\s\S]*?data-testid="set-aside-figure" data-short="true"><span[^>]*>Rp\s?8\.000\.000/);
  });

  it('two with the same name get test ids of their own; a unique name keeps its plain id', () => {
    const twins = view({
      goals: [goal({ goalId: 'g1', name: 'Holiday', promisedMinor: 1 }), goal({ goalId: 'g2', name: 'Holiday', promisedMinor: 1 })],
      funds: [fund({ key: 'a', name: 'Insurance', promisedMinor: 1 }), fund({ key: 'b', name: 'Insurance', promisedMinor: 1 }), fund({ key: 'c', name: 'Car tax', promisedMinor: 1 })],
    });
    const ids = reservedRows(twins).map((row) => row.testId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['goal-row-Holiday-g1', 'goal-row-Holiday-g2', 'fund-row-Insurance-a', 'fund-row-Insurance-b', 'fund-row-Car tax']);
    const html = render(twins);
    for (const id of ids) expect(html).toContain(`data-testid="${id}"`);
  });

  it('no "you" or "your" in the box', () => {
    expect(text(render(city))).not.toMatch(/\byou(r)?\b/i);
  });
});

describe('the Reserved fold, per account on this device', () => {
  it('starts open, remembers folded accounts, and forgets when all are open', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) };
    expect(readReservedFolded(storage).size).toBe(0);
    writeReservedFolded(new Set(['city', 'bank']), storage);
    expect(store.get(RESERVED_FOLD_KEY)).toBe('["bank","city"]');
    expect([...readReservedFolded(storage)]).toEqual(['bank', 'city']);
    writeReservedFolded(new Set(), storage);
    expect(store.has(RESERVED_FOLD_KEY)).toBe(false);
    store.set(RESERVED_FOLD_KEY, 'not json');
    expect(readReservedFolded(storage).size).toBe(0);
  });
});
