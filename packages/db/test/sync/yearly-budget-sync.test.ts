import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { expectedYearlyIncome, getBudgetIncome, inBook, listAccounts, runSharedBookRepairs, saveExpectedIncome, saveExpectedYearlyIncome, setYearlyIncome, YEARLY_BUDGET_MIN_APP_VERSION, yearlyIncomeCategoryIds } from '../../src/index';
import { SyncEngine } from '../../src/sync/engine';
import { Household, skipsOf, type Device } from './household';

/*
 * The Yearly budget in a shared workspace (0148): Sari and Dimas, two phones on one relay — one Yearly income switch per
 * category, one expected yearly income. Invented names and figures.
 */

const BUILD = YEARLY_BUDGET_MIN_APP_VERSION;

async function family(dimasVersion = BUILD) {
  const h = new Household();
  const sari = await h.device('Sari', 'member-Sari', 'IDR', BUILD);
  const dimas = await h.device('Dimas', 'member-Dimas', 'IDR', dimasVersion);
  await h.share(sari);
  await h.join(dimas, sari);
  await h.settle();
  const ws = (d: Device) => inBook(d.ws, h.bookId);
  const bonus = (await listAccounts(sari.database, ws(sari))).find((a) => a.kind === 'income' && a.subtype === 'category')!.id;
  return { h, sari, dimas, ws, bonus };
}

const yearlyClocks = (d: Device) =>
  d.database.db.values<[string]>(sql`SELECT field FROM sync_field_clocks WHERE field IN ('yearlyIncome', 'expectedYearlyIncomeMinor') ORDER BY field`);

describe('one Yearly budget on both phones', () => {
  it('a Yearly income switch and the expected yearly income set on one phone are the other’s too', async () => {
    const f = await family();
    await saveExpectedIncome(f.sari.database, f.ws(f.sari), 15_000_000);
    await setYearlyIncome(f.sari.database, f.ws(f.sari), f.bonus, true);
    await saveExpectedYearlyIncome(f.sari.database, f.ws(f.sari), 35_000_000);
    await f.h.settle();
    expect(await yearlyIncomeCategoryIds(f.dimas.database, f.ws(f.dimas))).toEqual(new Set([f.bonus]));
    expect(await expectedYearlyIncome(f.dimas.database, f.ws(f.dimas))).toBe(35_000_000);
    // The monthly take-home goes with it unchanged.
    expect((await getBudgetIncome(f.dimas.database, f.ws(f.dimas), '2027-04')).planMinor).toBe(15_000_000);
    // Changed back there, both follow.
    await setYearlyIncome(f.dimas.database, f.ws(f.dimas), f.bonus, false);
    await saveExpectedYearlyIncome(f.dimas.database, f.ws(f.dimas), 30_000_000);
    await f.h.settle();
    expect(await yearlyIncomeCategoryIds(f.sari.database, f.ws(f.sari))).toEqual(new Set());
    expect(await expectedYearlyIncome(f.sari.database, f.ws(f.sari))).toBe(30_000_000);
    expect((await getBudgetIncome(f.sari.database, f.ws(f.sari), '2027-04')).planMinor).toBe(15_000_000);
    expect(await skipsOf(f.sari.database)).toEqual([]);
    expect(await skipsOf(f.dimas.database)).toEqual([]);
  });
});

describe('a phone on an older build (YEARLY_BUDGET_MIN_APP_VERSION)', () => {
  it('drops the values and keeps their clocks; once updated, gets them again at their own clocks (R16)', async () => {
    const f = await family('0.5.18');
    await setYearlyIncome(f.sari.database, f.ws(f.sari), f.bonus, true);
    await saveExpectedYearlyIncome(f.sari.database, f.ws(f.sari), 35_000_000);
    await runSharedBookRepairs(f.sari.database, f.h.bookId);
    await f.h.settle();
    // What a 0.5.18 build holds once it applied the change: the fields' clocks, and the columns' defaults.
    await f.dimas.database.execScript(`UPDATE accounts SET yearly_income = 0; UPDATE book_budget_settings SET expected_yearly_income_minor = 0`);
    expect(await yearlyIncomeCategoryIds(f.dimas.database, f.ws(f.dimas))).toEqual(new Set());
    expect(await yearlyClocks(f.dimas)).toContainEqual(['expectedYearlyIncomeMinor']);
    // Not sent again while the phone says the older build.
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).yearlyBudget).toBeNull();

    // Migration 0148 on that phone as it updates, its columns already there: the clock drop alone.
    const text = readFileSync(fileURLToPath(new URL('../../migrations/0148_yearly_budget.sql', import.meta.url)), 'utf8');
    await f.dimas.database.execScript(text.replace(/^ALTER TABLE .*$/gm, ''));
    expect(await yearlyClocks(f.dimas)).toEqual([]);
    f.dimas.engine = new SyncEngine(f.dimas.database, f.dimas.transport, f.dimas.keys, undefined, { appVersion: BUILD, shareRecords: f.dimas.records });
    await f.h.settle();
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).yearlyBudget).toBe(2);
    await f.h.settle();
    expect(await yearlyIncomeCategoryIds(f.dimas.database, f.ws(f.dimas))).toEqual(new Set([f.bonus]));
    expect(await expectedYearlyIncome(f.dimas.database, f.ws(f.dimas))).toBe(35_000_000);
    // Once per device crossing.
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).yearlyBudget).toBeNull();
    expect(await skipsOf(f.dimas.database)).toEqual([]);
  });

  it('a later change on the updated phone is not undone by the resend', async () => {
    const f = await family('0.5.18');
    await saveExpectedYearlyIncome(f.sari.database, f.ws(f.sari), 35_000_000);
    await runSharedBookRepairs(f.sari.database, f.h.bookId);
    await f.h.settle();
    await f.dimas.database.execScript(`UPDATE book_budget_settings SET expected_yearly_income_minor = 0`);
    const text = readFileSync(fileURLToPath(new URL('../../migrations/0148_yearly_budget.sql', import.meta.url)), 'utf8');
    await f.dimas.database.execScript(text.replace(/^ALTER TABLE .*$/gm, ''));
    f.dimas.engine = new SyncEngine(f.dimas.database, f.dimas.transport, f.dimas.keys, undefined, { appVersion: BUILD, shareRecords: f.dimas.records });
    await saveExpectedYearlyIncome(f.dimas.database, f.ws(f.dimas), 28_000_000);
    await f.h.settle();
    await runSharedBookRepairs(f.sari.database, f.h.bookId);
    await f.h.settle();
    expect(await expectedYearlyIncome(f.sari.database, f.ws(f.sari))).toBe(28_000_000);
    expect(await expectedYearlyIncome(f.dimas.database, f.ws(f.dimas))).toBe(28_000_000);
  });
});
