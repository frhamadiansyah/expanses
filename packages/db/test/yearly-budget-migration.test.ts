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
