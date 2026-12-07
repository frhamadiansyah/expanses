import { sql } from 'drizzle-orm';
import { afterEach, expect, vi } from 'vitest';
import type { Database } from '../../src/database';
import type * as Workspaces from '../../src/repos/workspaces';
import { configureCapture } from '../../src/sync/capture';
import { afterSchemaChange, beforeSchemaChange, installCaptureTriggers, lastSealedSeq, privateLeaks, uncapturedWrites, watchGone, watchPausedWrites } from './capture-harness';

/*
 * The capture run's setup file (vitest.capture.config.ts, `npm run test:capture`; spec §6.4). The first workspace each
 * database creates has its Personal book marked shared, and §6.4's triggers watch it; after every test, any write to a
 * row of that book that no outbox op accounts for fails the test. The default `npm test` never loads this file.
 */

const watched = new Map<Database, string>();
/** Per database, the last change-set the privacy check judged: each is judged once, after the test that sealed it. */
const judgedSeq = new Map<Database, number>();

/*
 * Tests whose premise is a first Personal book that is *not* shared, which the stand-in share would contradict (G8): a
 * refusal checked before the one about sharing, a database stopped before a migration no shared book can be on, a
 * legacy unfiled transfer read the way only an unshared workspace reads it. Their books are left unshared, and
 * unwatched; everything else in their files is watched as usual. Each by its file and its test's full name.
 */
const UNSHARED_PREMISE: readonly [file: string, test: string][] = [
  ['test/bill-currency.test.ts', 'a database stopped before 0098 still saves, lists and pays a bill; the currency is simply not there'],
  ['test/books-kind.test.ts', 'changing a workspace’s kind refuses shared, an unknown workspace, and the only Personal'],
  ['test/category-set-copy.test.ts', 'copying a category set into another workspace refuses the same book, an archived book and a book that is not here, copying nothing'],
  ['test/category-set-move.test.ts', 'moving a category set to another workspace refuses the same workspace, an archived one, a missing one and a missing set'],
  ['test/move-top-up-group.test.ts', 'moving a top-up with its fee reunites a group already split across workspaces, from either half'],
  // Put-away in a workspace of one's own (0145, review I1/I2): a shared workspace reads only its put_away rows, and what
  // was filed nowhere never counts in a shared one. A shared Personal is covered by test/sync/workspace-put-away*.test.ts.
  ['test/essential-split-review.test.ts', '1. a sinking fund kept in a savings account counts once still counts a move into any other savings account'],
  ['test/essential-split-review.test.ts', "1b. a fund's savings account that holds general savings too a fund-only account that paid its bill puts nothing away and takes nothing away"],
  ['test/essential-split-review.test.ts', "1b. a fund's savings account that holds general savings too takes off no more than came in: 200.000 moved in against a 500.000 month leaves nothing put away, never less"],
  ['test/essential-split-review.test.ts', "1b. a fund's savings account that holds general savings too takes off no more than the fund's month: 5.000.000 moved in, 500.000 of it the fund's, 4.500.000 put away"],
  ['test/essential-split-review.test.ts', "1b. a fund's savings account that holds general savings too takes off the month less what the fund paid: 5.000.000 in, a 1.500.000 bill paid from the fund, 4.500.000 put away"],
  ['test/essential-split-review.test.ts', '2. the money flow reads the same result gives the rows and the Savings and Investments the split counted'],
  ['test/essential-split-review.test.ts', '3. a business book puts away only what was recorded in it (0145, owner 2 Dec 2026) a move filed nowhere counts in Personal, never in the business'],
  // A bill's fund in the split (owner, 7 Dec 2026): its reserve and its share of a savings account travel as month rows
  // the sync engine writes, which the harness has none of; shared, see test/sync/family-bill-fund-split.test.ts.
  ['test/essential-split-bill-funds.test.ts', "a bill's sinking fund on an everyday account a usual month: the 1.000.000 set aside is School fees, so Essential — not Debts & savings"],
  ['test/essential-split-bill-funds.test.ts', "a bill's sinking fund on an everyday account a week counts no month of the fund, as a budget’s fund counts none"],
  ['test/essential-split-bill-funds.test.ts', "a bill's sinking fund on an everyday account a period ending inside a month: the whole months count as spending, the month cut short in neither — nothing dropped"],
  ['test/essential-split-bill-funds.test.ts', "a bill's sinking fund kept in a savings account months from the 5th: a month’s set-aside counts in the month named for it, in the split and the money flow alike"],
  ['test/essential-split-bill-funds.test.ts', "a bill's sinking fund kept in a savings account the money moved into it each month is not put away again; the set-aside is Essential"],
  ['test/essential-split-bill-funds.test.ts', "a bill's sinking fund kept in a savings account only the fund’s part of what came in is left out: more moved in is put away as any saving"],
  ['test/flow-saved.test.ts', "Savings: a bill's own sinking fund (0101) taken over by a budget: counted once — the bill's fund up to the takeover, the budget's fund after"],
  ['test/flow-saved.test.ts', "Savings: a budget's sinking fund on an everyday account counts the month's mark, and a mark paid out the same month cancels"],
  // Moving a budget's fund to its bill or a goal (4A) is held in a shared workspace (owner decision pending, 4 Dec 2026):
  // these test the move itself, which only an unshared workspace makes.
  ['test/budget-fund-moves.test.ts', 'a budget fund with its bill moves to the bill it was copied from: same account, what it held as Reserved, the budget a plain limit'],
  ['test/budget-fund-moves.test.ts', 'a budget fund with its bill a bill in the category is found without the copy; with several, the one at the budget amount'],
  ['test/budget-fund-moves.test.ts', 'a budget fund with its bill the budget amount follows the bill found for it: Set aside with the bill, never also on the Yearly budget'],
  ['test/budget-fund-moves.test.ts', 'a budget fund with its bill asking again changes nothing; a move stopped before the budget was cleared finishes with the same rows'],
  ['test/budget-fund-moves.test.ts', 'a budget fund with no bill becomes a goal: same name, target, month and account, holding what it held, its Monthly from next month'],
  ['test/budget-fund-moves.test.ts', 'review fixes 1: a bill already paid for this round saves for the next one: due a year on, the monthly over the months to it'],
  ['test/budget-fund-moves.test.ts', 'review fixes 4: one fund that cannot move does not stop the others'],
  ['test/budget-fund-moves.test.ts', "review fixes 4: a redo never sets a goal's earmark back over what it reserved since"],
  ['test/flow-saved.test.ts', "Savings: a bill's own sinking fund (0101) a budget's fund moved to its bill (owner, 4 Dec 2026, 4A): counted once, December's money in the bill's Reserved"],
  ['test/workspace-put-away.test.ts', '0145 on trades recorded before it gives each the workspace its transaction is filed in, else Personal'],
  ['test/workspace-put-away.test.ts', 'I3: a workspace deleted its trades are Personal’s, its accounts the owner’s'],
  ['test/workspace-put-away.test.ts', 'two workspaces, each with a trade and a move into savings a buy paid from savings in the business takes the savings out of the business, not out of Personal'],
  ['test/workspace-put-away.test.ts', 'two workspaces, each with a trade and a move into savings each reads only its own; read across every workspace it is all there'],
  // The money flow of a moved budget fund (owner, 7 Dec 2026, C3/C4): read locally in a workspace of one's own; a shared
  // one reads its members' put_away rows, which the harness has none of, and reads no moved fund's months back at all
  // (C4 is off in a shared workspace: the move's record never reaches the partner). See budget-fund-after-move's C4.
  ['test/budget-fund-after-move.test.ts', 'C3 · fund months follow the workspace month start January’s set-aside, once marked, counts in January’s money flow from 25 December'],
  ['test/budget-fund-after-move.test.ts', 'C4 · Cashflow history keeps the months before the move a fund kept in an everyday account: October, November and December read as before the move, budget kept or removed'],
  ['test/budget-fund-after-move.test.ts', 'C4 · Cashflow history keeps the months before the move the bill’s own months add from January; its opening is counted in no month'],
  ['test/budget-fund-after-move.test.ts', 'C4 · Cashflow history keeps the months before the move a fund kept in a savings account takes its share of what came in, month by month, as before the move'],
  ['test/budget-fund-after-move.test.ts', 'C4 · Cashflow history keeps the months before the move a budget given a fund again after its move: the months up to the move are counted once'],
];

function unsharedPremise(): boolean {
  const { testPath, currentTestName } = expect.getState();
  if (!testPath || !currentTestName) return false;
  const name = currentTestName.replace(/ > /g, ' ');
  return UNSHARED_PREMISE.some(([file, test]) => testPath.endsWith(file) && name === test);
}

async function shareFirstBook(database: Database, workspaceId: string): Promise<void> {
  if (watched.has(database)) return;
  if (unsharedPremise()) return;
  const tables = await database.db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_books'`);
  if (tables.length === 0) return; // a database stopped before 0056 has nothing to share
  const [book] = await database.db.values<[string]>(sql`SELECT id FROM books WHERE workspace_id = ${workspaceId} AND kind = 'personal'`);
  if (!book) return;
  const bookId = book[0];
  // The harness has no engine: the stand-in device id is allowed here, and nowhere in the app (final review, I3).
  configureCapture(database, { standInDeviceId: true });
  await database.db.run(
    sql`INSERT INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${bookId}, ${`relay-${bookId}`}, 1, 'member-harness', 'active', ${new Date().toISOString()})`,
  );
  await installCaptureTriggers(database, bookId);
  // Apply's writes (§7.2) are what another device already emitted: they are marked, and only they leave the watch;
  // the change-set they apply joins the ops a later local write is judged against.
  watchPausedWrites(database);
  watched.set(database, bookId);
  // A test's own raw SQL (a fixture: "archive this row", "age this date") is not a repository write: what it writes
  // is dropped from the watch. No repository writes data through execScript; only migrations use it.
  // One that changes a watched table's columns (an older build simulated) has the table's triggers made again around it.
  const execScript = database.execScript.bind(database);
  database.execScript = async (script: string) => {
    const [mark] = await database.db.values<[number]>(sql`SELECT coalesce(max(seq), 0) FROM temp.__writes`).catch(() => [[0] as [number]]);
    const altered = await beforeSchemaChange(database, script);
    await execScript(script);
    await afterSchemaChange(database, bookId, altered);
    await database.db.run(sql`DELETE FROM temp.__writes WHERE seq > ${mark?.[0] ?? 0}`).catch(() => undefined);
  };
}

vi.mock('../../src/repos/workspaces', async (importOriginal) => {
  const real = await importOriginal<typeof Workspaces>();
  return {
    ...real,
    createWorkspace: async (database: Database, input: Parameters<typeof real.createWorkspace>[1]) => {
      const ws = await real.createWorkspace(database, input);
      await shareFirstBook(database, ws.workspaceId);
      return ws;
    },
  };
});

afterEach(async () => {
  const misses: string[] = [];
  const leaks: string[] = [];
  const failures: unknown[] = [];
  for (const [database, bookId] of watched) {
    try {
      misses.push(...(await uncapturedWrites(database, bookId)));
      leaks.push(...(await privateLeaks(database, judgedSeq.get(database) ?? 0)));
      judgedSeq.set(database, await lastSealedSeq(database));
    } catch (error) {
      // Closed, or restored into a new connection: nothing left to watch. Any other error is a check that failed, and
      // fails this test (wave 3 merge: never swallowed); the database leaves the watch so it fails no later test.
      watched.delete(database);
      judgedSeq.delete(database);
      if (!watchGone(error)) failures.push(error);
    }
  }
  if (failures.length) throw failures[0];
  if (misses.length) throw new Error(`Writes to the shared book that capture missed (spec §6.4):\n  ${misses.join('\n  ')}`);
  // Joint net worth §10 (task 6): nothing private leaves the phone, in any outbox.
  if (leaks.length) throw new Error(`Private ids in an outbox (joint-net-worth §10):\n  ${leaks.join('\n  ')}`);
});
