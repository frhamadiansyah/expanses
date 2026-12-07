import { UNCATEGORISED } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stringLiterals } from '../../lib/string-literals';
import { applyYearlyIncomeSave, countedFromGroups, countedFromSummary, tickChanges, toggleTick, yearlyIncomeDirty, yearlyIncomeSave } from './yearly-income-form';

/*
 * Yearly income's Counted from (owner, 7 Dec 2026, W1): the categories are ticked on the Yearly income sheet, the switch
 * on each category page is gone. Invented names and figures.
 */

const category = (id: string, name: string, extra: Partial<AccountRow> = {}): AccountRow => ({
  id, workspaceId: 'ws', parentId: null, kind: 'income', subtype: 'category', name, icon: null, currency: null,
  valuationMode: 'derived', systemKey: null, sortOrder: 0, archivedAt: null, createdAt: '2026-09-01T00:00:00Z', ...extra,
});

const salary = category('salary', 'Salary');
const bonus = category('bonus', 'Bonus');
const thr = category('thr', 'Holiday pay', { parentId: 'bonus' });
const gifts = category('gifts', 'Gifts');
const side = category('side', 'Side work');
const listed = [salary, bonus, thr, gifts, side];
const all = () => true;

const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

describe('the categories Counted from offers', () => {
  it('is the income tree, parents before their subcategories', () => {
    const groups = countedFromGroups([...listed, category('food', 'Food', { kind: 'expense' })], {}, all);
    expect(groups.map((g) => [g.root.id, g.children.map((c) => c.id)])).toEqual([
      ['salary', []],
      ['bonus', ['thr']],
      ['gifts', []],
      ['side', []],
    ]);
  });

  it('leaves out a category in a set (as the switch did), one archived, another book’s, and Uncategorised', () => {
    const groups = countedFromGroups(
      [salary, gifts, { ...side, archivedAt: '2026-01-01T00:00:00Z' }, category('other', 'Elsewhere'), category('none', 'Uncategorised', { systemKey: UNCATEGORISED.income.key })],
      { gifts: 'wedding' },
      (a) => a.id !== 'other',
    );
    expect(groups.map((g) => g.root.id)).toEqual(['salary']);
  });
});

describe('the Counted from row', () => {
  it('names the ticked categories in the list’s order: one, two, then two and +N', () => {
    expect(countedFromSummary(listed, new Set(['bonus']))).toBe('Bonus');
    expect(countedFromSummary(listed, new Set(['gifts', 'bonus']))).toBe('Bonus, Gifts');
    expect(countedFromSummary(listed, new Set(['side', 'gifts', 'bonus']))).toBe('Bonus, Gifts +1');
  });

  it('is null (drawn as a grey None) with nothing ticked, or only a tick the list no longer offers', () => {
    expect(countedFromSummary(listed, new Set())).toBeNull();
    expect(countedFromSummary(listed, new Set(['gone']))).toBeNull();
  });
});

describe('ticking', () => {
  it('a tap ticks or unticks, leaving the set it was given alone', () => {
    const before = new Set(['bonus']);
    expect([...toggleTick(before, 'gifts')]).toEqual(['bonus', 'gifts']);
    expect([...toggleTick(before, 'bonus')]).toEqual([]);
    expect([...before]).toEqual(['bonus']);
  });

  it('changes are only what moved against the flags the sheet opened with', () => {
    expect(tickChanges(new Set(['bonus', 'gifts']), new Set(['gifts', 'side']))).toEqual({ on: ['side'], off: ['bonus'] });
    expect(tickChanges(new Set(['bonus']), toggleTick(toggleTick(new Set(['bonus']), 'gifts'), 'gifts'))).toEqual({ on: [], off: [] });
  });

  it('a tick moved makes the sheet dirty, so ✕ asks before discarding; ticked and back is not', () => {
    const before = new Set(['bonus']);
    expect(yearlyIncomeDirty('', '', before, new Set(['bonus']))).toBe(false);
    expect(yearlyIncomeDirty('', '', before, new Set(['bonus', 'gifts']))).toBe(true);
    expect(yearlyIncomeDirty('', '', before, new Set())).toBe(true);
    expect(yearlyIncomeDirty('12.000.000', '', before, new Set(['bonus']))).toBe(true);
  });
});

describe('what ✓ saves', () => {
  const before = new Set(['bonus']);

  it('ticks alone on an empty figure: no figure forced, only the changed flags', () => {
    expect(yearlyIncomeSave({ typed: '', opened: '', currency: 'IDR', before, after: new Set(['gifts']) })).toEqual({ minor: null, on: ['gifts'], off: ['bonus'] });
  });

  it('ticks alone leave a typed figure as it was', () => {
    expect(yearlyIncomeSave({ typed: '12.000.000', opened: '12.000.000', currency: 'IDR', before, after: new Set(['bonus', 'side']) })).toEqual({ minor: null, on: ['side'], off: [] });
  });

  it('a changed figure saves with the ticks; emptied, it is refused before anything is written', () => {
    expect(yearlyIncomeSave({ typed: '15.000.000', opened: '12.000.000', currency: 'IDR', before, after: new Set(['bonus', 'gifts']) })).toEqual({ minor: 15_000_000, on: ['gifts'], off: [] });
    expect(() => yearlyIncomeSave({ typed: '', opened: '12.000.000', currency: 'IDR', before, after: new Set(['gifts']) })).toThrow('The yearly income is empty — type a figure');
  });

  it('an untouched sheet asks for a figure as it always did', () => {
    expect(() => yearlyIncomeSave({ typed: '', opened: '', currency: 'IDR', before, after: new Set(['bonus']) })).toThrow('type a figure');
    expect(yearlyIncomeSave({ typed: '12.000.000', opened: '12.000.000', currency: 'IDR', before, after: new Set(['bonus']) })).toEqual({ minor: 12_000_000, on: [], off: [] });
  });

  it('writes the changed flags only, then the figure when there is one', async () => {
    const calls: string[] = [];
    const write = {
      flag: async (id: string, on: boolean) => void calls.push(`${id} ${on ? 'on' : 'off'}`),
      figure: async (minor: number) => void calls.push(`figure ${minor}`),
    };
    await applyYearlyIncomeSave({ minor: null, on: ['gifts'], off: ['bonus'] }, write);
    expect(calls).toEqual(['gifts on', 'bonus off']);
    calls.length = 0;
    await applyYearlyIncomeSave({ minor: 15_000_000, on: [], off: [] }, write);
    expect(calls).toEqual(['figure 15000000']);
  });
});

describe('where Yearly income is picked', () => {
  const page = source('../categories/CategoryPage.tsx');
  const yearly = source('./YearlyBudget.tsx');

  it('the category page has no Yearly income switch any more', () => {
    expect(page).not.toContain('yearly-income-switch');
    expect(page).not.toContain('setYearlyIncome');
    expect(page).not.toContain('Counted on the Yearly budget page.');
  });

  it('the Yearly income sheet carries Counted from, its pick list and their words', () => {
    expect(yearly).toContain("label=\"Counted from\"");
    expect(yearly).toContain('title="Counted from"');
    expect(yearly).toContain('Income in these categories shows in the Yearly income list.');
    expect(yearly).toContain('Income categories. Tick each one that comes once a year.');
    expect(yearly).toContain('placeholder="None"');
  });

  it('Spending with none counted points to Plan › Yearly income, in impersonal words', () => {
    expect(yearly).not.toContain('No income category is marked Yearly income');
    expect(yearly).toContain('No income counted yet. Pick categories in Plan › Yearly income.');
    const words = [
      'No income counted yet. Pick categories in Plan › Yearly income.',
      'Income in these categories shows in the Yearly income list.',
      'Income categories. Tick each one that comes once a year.',
      ...stringLiterals(source('./yearly-income-form.ts')),
    ];
    for (const text of words) expect(text).not.toMatch(/\b(you|your)\b/i);
  });
});
