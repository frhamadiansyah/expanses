import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate, MIGRATIONS } from '../src/index';
import { createNodeExecutor, type NodeExecutor } from '../src/node';

/*
 * 0146 (the Yearly budget) and 0147 (a card plan's workspace) were made on two branches: a database may have run 0147
 * first. The migrator runs whatever is missing, so 0146 still comes afterwards, its columns and clock drop with it.
 */

let executor: NodeExecutor | undefined;
afterEach(() => {
  executor?.close();
  executor = undefined;
});

describe('migration 0146', () => {
  it('runs on a database that already ran 0147', async () => {
    executor = createNodeExecutor();
    const database = createDatabase(executor);
    await migrate(database, MIGRATIONS.filter((m) => m.version !== 146));
    expect(await migrate(database)).toEqual([146]);
    const columns = async (table: string) => (await database.db.values<[number, string]>(sql`SELECT * FROM pragma_table_info(${table})`)).map((row) => row[1]);
    expect(await columns('accounts')).toContain('yearly_income');
    expect(await columns('book_budget_settings')).toContain('expected_yearly_income_minor');
    expect(await columns('budget_settings')).toContain('expected_yearly_income_minor');
  });
});
