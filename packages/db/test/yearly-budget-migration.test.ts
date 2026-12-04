import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, LATEST_VERSION, migrate, MIGRATIONS } from '../src/index';
import { createNodeExecutor, type NodeExecutor } from '../src/node';

/*
 * The Yearly budget's migration is 0148 (review 4 Dec 2026, finding 1). 0147 (a card plan's workspace) shipped first in
 * builds that say 0.5.18, so a Link my devices change-set from a 0.5.19 build must say a newer data version than 147:
 * a linked device still on 0.5.18 then holds it until it updates, rather than keep only the columns it has and drop the
 * Yearly income fields for good. 0146 is left as a gap; the migrator runs whatever is missing.
 */

let executor: NodeExecutor | undefined;
afterEach(() => {
  executor?.close();
  executor = undefined;
});

describe('migration 0148 (the Yearly budget)', () => {
  it('is newer than 0147, which builds saying 0.5.18 already carry, so their linked devices hold its changes', () => {
    expect(MIGRATIONS.find((m) => m.name === 'yearly_budget')?.version).toBe(148);
    expect(LATEST_VERSION).toBeGreaterThanOrEqual(148);
    // 0146 stays a gap.
    expect(MIGRATIONS.some((m) => m.version === 146)).toBe(false);
  });

  it('runs on a device at 0147 with no 0146', async () => {
    executor = createNodeExecutor();
    const database = createDatabase(executor);
    await migrate(database, MIGRATIONS.filter((m) => m.version <= 147));
    expect(await migrate(database)).toEqual(MIGRATIONS.filter((m) => m.version >= 148).map((m) => m.version));
    const columns = async (table: string) => (await database.db.values<[number, string]>(sql`SELECT * FROM pragma_table_info(${table})`)).map((row) => row[1]);
    expect(await columns('accounts')).toContain('yearly_income');
    expect(await columns('book_budget_settings')).toContain('expected_yearly_income_minor');
    expect(await columns('budget_settings')).toContain('expected_yearly_income_minor');
  });
});

describe('a database that ran this branch while its migration was 0146 (review 4 Dec 2026)', () => {
  it('takes 0146 yearly_budget as 0148: no ALTER run again, the columns and their data kept, 0148 recorded', async () => {
    executor = createNodeExecutor();
    const database = createDatabase(executor);
    const yearly = MIGRATIONS.find((m) => m.name === 'yearly_budget')!;
    // What a dev copy, the simulator or a local Mac copy holds: the Yearly budget run as 0146, then 0147.
    await migrate(database, [...MIGRATIONS.filter((m) => m.version <= 145), { ...yearly, version: 146 }]);
    await migrate(database, MIGRATIONS.filter((m) => m.version <= 147));
    await database.execScript(`INSERT INTO budget_settings (workspace_id, expected_income_minor, expected_yearly_income_minor, updated_at) VALUES ('w-1', 0, 35000000, '2026-12-03')`);
    expect(await database.db.values(sql`SELECT version FROM schema_migrations WHERE version >= 146 ORDER BY version`)).toEqual([[146], [147]]);

    expect(await migrate(database)).toEqual(MIGRATIONS.filter((m) => m.version > 148).map((m) => m.version));
    expect(await database.db.values(sql`SELECT version, name FROM schema_migrations WHERE version >= 146 ORDER BY version`)).toEqual([
      [147, 'instalment_workspace'],
      [148, 'yearly_budget'],
      ...MIGRATIONS.filter((m) => m.version > 148).map((m) => [m.version, m.name]),
    ]);
    expect(await database.db.values(sql`SELECT expected_yearly_income_minor FROM budget_settings WHERE workspace_id = 'w-1'`)).toEqual([[35000000]]);
    // And again: nothing left to do.
    expect(await migrate(database)).toEqual([]);
  });
});

