import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createBook, inBook, listBudgets, migrate, personalBook, runSharedBookRepairs, saveBudget, saveBudgetAmounts } from '../../src/index';
import { SyncEngine } from '../../src/sync/engine';
import { categoryOf, type Device, Household, projectBook, skipsOf } from './household';

/*
 * A budget of several amounts in a shared Family workspace (0138). After school club: 250.000 every month and
 * 1.500.000 every 6 months from January 2026 — 250.000 in November, 1.750.000 in January, 500.000 a month on average.
 * Fandri sets it; Dewi shares Family. Invented figures.
 */

const BUILD = '0.5.13';
const OLDER = '0.5.12';

const club = [
  { amountMinor: 250_000, frequency: 'monthly' as const },
  { amountMinor: 1_500_000, frequency: 'months' as const, every: 6, startsIn: '2026-01' },
];

async function asOlderSchema(d: Device) {
  await d.database.execScript(`DROP TABLE budget_amounts; DELETE FROM schema_migrations WHERE version IN (138, 140);`);
}

async function update(d: Device) {
  // 0140 adds a fund's columns to the table 0138 makes, so the two run again together.
  expect(await migrate(d.database)).toEqual([138, 140]);
  // 0151's P4 column on the table made again here (this build's entity names it; a real older build's does not).
  await d.database.execScript(`ALTER TABLE budget_amounts ADD COLUMN side TEXT;`);
  d.engine = new SyncEngine(d.database, d.transport, d.keys, undefined, { appVersion: BUILD, shareRecords: d.records });
}

async function household(options: { dewi?: string; before?: (fandri: Device, family: string, category: string) => Promise<void> } = {}) {
  const home = new Household();
  const fandri = await home.device('Fandri', undefined, 'IDR', BUILD, { phoneErrors: true });
  const dewi = await home.device('Dewi', undefined, 'IDR', options.dewi ?? BUILD, { phoneErrors: true });
  if ((options.dewi ?? BUILD) === OLDER) await asOlderSchema(dewi);
  const personal = (await personalBook(fandri.database, fandri.ws)).id;
  const family = await createBook(fandri.database, fandri.ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const groceries = await categoryOf(fandri.database, family, 'Groceries');
  await options.before?.(fandri, family, groceries);
  const { relayBookId } = await fandri.engine.shareBook(family, { memberId: fandri.memberId, memberName: 'Fandri', deviceName: 'Fandri’s phone' });
  home.bookId = family;
  home.relayBookId = relayBookId;
  await home.join(dewi, fandri);
  await home.settle();
  await fandri.database.execScript(`
    CREATE TEMP TABLE IF NOT EXISTS seen_outbox (entry_json TEXT NOT NULL);
    CREATE TEMP TRIGGER IF NOT EXISTS seen_outbox_ins AFTER INSERT ON main.sync_outbox BEGIN INSERT INTO seen_outbox (entry_json) VALUES (NEW.entry_json); END;`);
  const fam = (d: Device) => inBook(d.ws, family);
  const dewiGroceries = await categoryOf(dewi.database, family, 'Groceries');
  const figures = async (d: Device) => {
    const out: Record<string, unknown> = {};
    for (const month of ['2026-11', '2027-01']) {
      const row = (await listBudgets(d.database, fam(d), month)).find((r) => r.categoryAccountId === groceries)!;
      out[month] = row ? { month: row.amountMinor, average: row.averageMinor } : null;
    }
    return out;
  };
  const sentAmounts = async () =>
    (await fandri.database.db.values<[string]>(sql`SELECT entry_json FROM temp.seen_outbox`))
      .flatMap(([json]) => (JSON.parse(json) as { ops: { entity: string }[] }).ops)
      .filter((op) => op.entity === 'budget_amount');
  return { home, fandri, dewi, family, groceries, dewiGroceries, fam, figures, sentAmounts };
}

describe('a budget of several amounts on both phones', () => {
  it('reaches the other phone whole: the same month figures and the same average', async () => {
    const h = await household();
    await saveBudgetAmounts(h.fandri.database, h.fam(h.fandri), { categoryAccountId: h.groceries, amounts: club }, '2026-11-15');
    await h.home.settle();
    expect(await h.figures(h.dewi)).toEqual({ '2026-11': { month: 250_000, average: 500_000 }, '2027-01': { month: 1_750_000, average: 500_000 } });
    expect(await h.figures(h.dewi)).toEqual(await h.figures(h.fandri));
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await projectBook(h.dewi.database, h.family)).toEqual(await projectBook(h.fandri.database, h.family));

    // Her edit of one amount, and its removal, come back the same way.
    const [, six] = (await listBudgets(h.dewi.database, h.fam(h.dewi), '2026-11')).find((r) => r.categoryAccountId === h.dewiGroceries)!.amounts;
    await saveBudgetAmounts(h.dewi.database, h.fam(h.dewi), { categoryAccountId: h.dewiGroceries, amounts: [{ ...club[1]!, id: six!.id, amountMinor: 1_200_000 }] }, '2026-11-15');
    await h.home.settle();
    expect(await h.figures(h.fandri)).toEqual({ '2026-11': { month: 0, average: 200_000 }, '2027-01': { month: 1_200_000, average: 200_000 } });
    expect(await skipsOf(h.fandri.database)).toEqual([]);
  });
});

describe('while her phone is on 0.5.12', () => {
  it('holds the amounts back, her phone reads the average month, and R13 sends them once she updates', async () => {
    const h = await household({ dewi: OLDER });
    await saveBudgetAmounts(h.fandri.database, h.fam(h.fandri), { categoryAccountId: h.groceries, amounts: club }, '2026-11-15');
    await h.home.settle();
    expect(await h.sentAmounts()).toEqual([]);
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    // Her build reads the columns before: one monthly figure, the average month, in every month.
    expect(await h.figures(h.dewi)).toEqual({ '2026-11': { month: 500_000, average: 500_000 }, '2027-01': { month: 500_000, average: 500_000 } });
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).budgetAmounts).toBeNull();

    await update(h.dewi);
    await h.home.settle();
    // R13: the two amounts. The first was made under the budget's own id, the id her migration backfilled it under: the
    // two meet as one row, and nothing is deleted.
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).budgetAmounts).toBe(2);
    await h.home.settle();
    expect(await h.figures(h.dewi)).toEqual(await h.figures(h.fandri));
    expect((await h.figures(h.dewi))['2027-01']).toEqual({ month: 1_750_000, average: 500_000 });
    expect(await h.dewi.database.db.values(sql`SELECT count(*), sum(id = budget_id) FROM budget_amounts`)).toEqual([[2, 1]]);
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await projectBook(h.dewi.database, h.family)).toEqual(await projectBook(h.fandri.database, h.family));
    // Once per crossing; a later change goes at once.
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).budgetAmounts).toBeNull();
    await saveBudgetAmounts(h.fandri.database, h.fam(h.fandri), { categoryAccountId: h.groceries, amounts: [club[0]!] }, '2026-11-15');
    await h.home.settle();
    expect((await h.figures(h.dewi))['2027-01']).toEqual({ month: 250_000, average: 250_000 });
  });

  it('leaves a budget from before 0138 as the one row both phones backfilled, under the same id', async () => {
    const h = await household({
      dewi: OLDER,
      before: async (fandri, family, groceries) => {
        await saveBudget(fandri.database, inBook(fandri.ws, family), { categoryAccountId: groceries, amountMinor: 800_000 }, '2026-11-15');
        // As 0138 backfilled it on his phone: under the budget's own id.
        await fandri.database.db.run(sql`UPDATE budget_amounts SET id = budget_id`);
      },
    });
    await update(h.dewi);
    await h.home.settle();
    // The row as seeded goes again at its clocks (the same values); no delete, since his phone has the backfill too.
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).budgetAmounts).toBe(1);
    await h.home.settle();
    expect(await h.dewi.database.db.values(sql`SELECT id = budget_id, amount_minor FROM budget_amounts`)).toEqual([[1, 800_000]]);
    expect(await projectBook(h.dewi.database, h.family)).toEqual(await projectBook(h.fandri.database, h.family));
    expect(await skipsOf(h.dewi.database)).toEqual([]);
  });

  it('reads a budget her older build changed as she set it, on his phone too', async () => {
    const h = await household({ dewi: OLDER });
    await saveBudgetAmounts(h.fandri.database, h.fam(h.fandri), { categoryAccountId: h.groceries, amounts: club }, '2026-11-15');
    await h.home.settle();
    // Her build knows one amount: she sets 600.000 a month.
    await saveBudget(h.dewi.database, h.fam(h.dewi), { categoryAccountId: h.dewiGroceries, amountMinor: 600_000 }, '2026-11-15');
    await h.home.settle();
    expect(await h.figures(h.fandri)).toEqual({ '2026-11': { month: 600_000, average: 600_000 }, '2027-01': { month: 600_000, average: 600_000 } });
    expect(await h.fandri.database.db.values(sql`SELECT count(*) FROM budget_amounts`)).toEqual([[0]]);
    expect(await skipsOf(h.fandri.database)).toEqual([]);

    // She updates: her migration backfills her budget as its one amount, under the budget's own id. His phone holds no
    // row for it and removed none itself, so R13 ends nothing: a delete of that id would be for good.
    await update(h.dewi);
    await h.home.settle();
    const sent = (await runSharedBookRepairs(h.fandri.database, h.family)).budgetAmounts;
    await h.home.settle();
    expect(await h.fandri.database.db.values<[string]>(sql`SELECT entry_json FROM temp.seen_outbox`).then((rows) => rows.flatMap(([json]) => (JSON.parse(json) as { ops: { entity: string; op: string }[] }).ops).filter((op) => op.entity === 'budget_amount' && op.op === 'delete'))).toEqual([]);
    expect(sent).not.toBeNull();
    expect(await h.dewi.database.db.values(sql`SELECT count(*), sum(id = budget_id) FROM budget_amounts`)).toEqual([[1, 1]]);
    expect(await h.figures(h.dewi)).toEqual(await h.figures(h.fandri));
    // His next edit makes its first amount under the budget's own id: the very row she holds.
    await saveBudgetAmounts(h.fandri.database, h.fam(h.fandri), { categoryAccountId: h.groceries, amounts: club }, '2026-11-15');
    await h.home.settle();
    expect(await h.dewi.database.db.values(sql`SELECT count(*), sum(id = budget_id) FROM budget_amounts`)).toEqual([[2, 1]]);
    expect((await h.figures(h.dewi))['2027-01']).toEqual({ month: 1_750_000, average: 500_000 });
  });
});
