import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { engineStartError, guardPoolFolders, probeSlots, retryable, trackStarts, withRetries } from './engine-start';
import { fatalKind, messageOf } from './fatal';
import { checkLeftJournalSafely, dropJournalKeepingACopy, safetyFolderDeps } from './journal-check';
import { JOURNAL_FILE } from './journal';
import { liveProblem } from './live-health';
import { NEWER_DATABASE } from './newer-database';
import { sqliteErrorFields } from './sqlite-error';

type Method = 'run' | 'all' | 'values' | 'get';
type Request =
  | { id: number; op: 'query'; sql: string; params: unknown[]; method: Method }
  | { id: number; op: 'script'; sql: string }
  | { id: number; op: 'export' }
  | { id: number; op: 'snapshot' }
  /**
   * The copy taken as the app leaves the foreground (`background-copy.ts`). `since` is the connection's change
   * count at the last such copy: an unchanged count answers at once with no bytes, and otherwise the file is
   * checked before it is read. One message, so the count, the checks and the bytes all describe the same file.
   */
  | { id: number; op: 'checked-snapshot'; since: number }
  /**
   * `latestVersion` is the highest migration the *asking* build knows. It rides in on the request because
   * `LATEST_VERSION` lives in `@expanses/db`, which this worker deliberately does not bundle. A caller
   * that leaves it out gets no version check — never a silent adoption of a newer file, because every
   * caller in the app passes it.
   */
  | { id: number; op: 'import'; bytes: Uint8Array; latestVersion?: number }
  /** The one full `integrity_check` per device (`data-check.ts`). Never fatal: what it finds is recorded, nothing more. */
  | { id: number; op: 'integrity-check' }
  | { id: number; op: 'wipe' }
  /**
   * Asked for before the app reloads itself or terminates this worker: answered after every message posted before it
   * has run, with the database closed, so nothing is cut off part way through a commit. Everything after it is
   * dropped unanswered — the page is going.
   */
  | { id: number; op: 'close' };

const FILE = '/expanses.sqlite3';
/** SQLite's rollback journal for FILE, a pool file of its own while a write transaction is open (or was cut off). */
const JOURNAL = JOURNAL_FILE;

// Before anything else in this worker can touch OPFS: see `guardPoolFolders` for what it stops.
guardPoolFolders((globalThis as { FileSystemDirectoryHandle?: { prototype: Parameters<typeof guardPoolFolders>[0] } }).FileSystemDirectoryHandle?.prototype);

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type Pool = Awaited<ReturnType<Sqlite3['installOpfsSAHPoolVfs']>>;

const loadModule = retryable(() => sqlite3InitModule());
/** sqlite-wasm's name for a result code ('SQLITE_CONSTRAINT_CHECK' for 275), once the module has loaded. */
let rcName: ((rc: number) => string | undefined) | undefined;
/** The installed pool, once an install has worked. Never installed twice: its handles are this worker's for life. */
let installed: Pool | null = null;

async function startOnce() {
  const sqlite3 = await loadModule();
  rcName ??= (rc) => sqlite3.capi.sqlite3_js_rc_str(rc);
  if (!installed) {
    // Looked at first, so a slot the app's previous process still holds is a retry rather than a torn-down pool.
    await probeSlots(await navigator.storage.getDirectory());
    // `forceReinitIfPreviouslyFailed` is real (sqlite-wasm documents it) but missing from its typings: without
    // it the library hands every later install the first failure again. `preserveOnInitFailure` (3.54+) makes a
    // failed install let go of its handles instead of calling `removeVfs()`, which deletes the pool's folders;
    // `guardPoolFolders` above still refuses that removal, for a build of the library that ignores the option.
    const options = { name: 'expanses', forceReinitIfPreviouslyFailed: true, preserveOnInitFailure: true } as Parameters<Sqlite3['installOpfsSAHPoolVfs']>[0];
    installed = await sqlite3.installOpfsSAHPoolVfs(options);
    /*
     * Before SQLite first opens the file: a journal 3.53 left in the pool is kept only if it is this file's, and
     * set aside (copied to the safety folder) otherwise — rolled back onto a file a Restore put there since, it would
     * corrupt it. Once per device; see `journal-check.ts`. Never throws.
     */
    const pool = installed;
    try {
      const root = await navigator.storage.getDirectory().catch(() => null);
      if (root) {
        const result = await checkLeftJournalSafely({
          names: () => pool.getFileNames(),
          read: (name) => pool.exportFile(name),
          unlink: (name) => {
            pool.unlink(name);
          },
          ...safetyFolderDeps(root as unknown as Parameters<typeof safetyFolderDeps>[0]),
        });
        if (result.outcome === 'kept' || result.outcome === 'set-aside') console.warn(`Journal left in the pool: ${result.outcome} (${result.reason})`);
      }
    } catch (error) {
      // Nothing in the look at a journal may stand between the app and its database.
      console.warn('The look at a journal left in the pool failed; the database opens all the same', error);
    }
  }
  const pool = installed;
  const open = () => {
    const db = new pool.OpfsSAHPoolDb(FILE);
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  };
  // `sqlite3` is kept so the snapshot op can reach `capi` for the autocommit guard.
  return { sqlite3, pool, open, db: open() };
}

/*
 * Started on the first request, tried again after a wait, and — unlike the one start this worker used to
 * cache for life — forgotten when it fails, so a later request starts again. What a request is told when it
 * does fail carries `ENGINE_START`, so the opener can say "could not start" and not "damaged".
 */
/** Set by `close`: the worker answers nothing more. */
let closed = false;

const engine = retryable(() =>
  withRetries(startOnce).catch((error: unknown) => {
    throw engineStartError(error);
  }),
);
/** Requests start the engine through this; a `close` only ever waits for what they started (see `trackStarts`). */
const starts = trackStarts(engine);

const reply = (message: unknown, transfer: Transferable[] = []) => postMessage(message, { transfer });

self.onmessage = async (event: MessageEvent<Request>) => {
  const req = event.data;
  if (closed) return;
  if (req.op === 'close') {
    closed = true;
    // Behind the start a request made, if one is running, so it lands after every request already waiting for it.
    // Never a start of its own: after a failed start there is nothing to close, and the page is about to go.
    const running = await starts.forClose();
    try {
      running?.db.close();
    } catch {
      // already closed, or never opened
    }
    reply({ id: req.id, result: null });
    return;
  }
  try {
    const state = await starts.start();
    if (req.op === 'query') {
      const bind = req.params.length ? (req.params as never) : undefined;
      if (req.method === 'run') {
        state.db.exec({ sql: req.sql, bind });
        reply({ id: req.id, result: [] });
      } else {
        const rows = state.db.exec({ sql: req.sql, bind, rowMode: 'array', returnValue: 'resultRows' }) as unknown[];
        reply({ id: req.id, result: req.method === 'get' ? rows[0] : rows });
      }
    } else if (req.op === 'script') {
      state.db.exec(req.sql);
      reply({ id: req.id, result: null });
    } else if (req.op === 'export') {
      const bytes = await state.pool.exportFile(FILE);
      reply({ id: req.id, result: bytes }, [bytes.buffer]);
    } else if (req.op === 'snapshot') {
      /*
       * A file copy, taken between statements. The SAH pool has no WAL (importDb even rewrites the header
       * to force it off), so the file is complete and self-consistent whenever no transaction is open.
       *
       * Note what does *not* protect this: `snapshotBytes` goes straight to the worker and never through
       * `createDatabase`'s mutex, so a copy can be asked for in the middle of a transaction another caller
       * has open. What makes the guard sufficient is that `exportFile` is synchronous — once autocommit has
       * answered 1, nothing can start a transaction before the bytes are read, because the worker is single
       * threaded and yields to nobody in between. The check is therefore the whole guard, not a belt on a
       * mutex: 0 means a transaction is in flight and the bytes would be a torn read.
       */
      if (!state.sqlite3.capi.sqlite3_get_autocommit(state.db)) throw new Error('busy');
      const bytes = await state.pool.exportFile(FILE);
      reply({ id: req.id, result: bytes }, [bytes.buffer]);
    } else if (req.op === 'checked-snapshot') {
      /*
       * `total_changes()` counts every row this connection has inserted, updated or deleted since it opened, so
       * an unchanged count means nothing has been written since the last copy and there is nothing to keep. A
       * restore or a wipe reopens the connection and starts the count again, which the caller reads as a
       * change (it compares for equality, not size).
       *
       * Then the same guard as `snapshot`, and two questions before a byte is read: a file with no
       * `schema_migrations` is not one of ours, and one that does not pass `quick_check` must never become the
       * newest copy on the device. A no here throws, and this op is never tagged fatal (see below): the copy
       * is skipped and the session carries on.
       */
      const changes = Number(state.db.selectValue('SELECT total_changes()') ?? 0);
      if (changes === req.since) {
        reply({ id: req.id, result: { changes, bytes: null } });
      } else {
        if (!state.sqlite3.capi.sqlite3_get_autocommit(state.db)) throw new Error('busy');
        const hasSchema = Boolean(state.db.selectValue("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'"));
        const problem = liveProblem({ hasSchema, structure: hasSchema ? state.db.selectValue('PRAGMA quick_check(1)') : null });
        if (problem) throw new Error(`No copy was taken: ${problem}`);
        const bytes = await state.pool.exportFile(FILE);
        reply({ id: req.id, result: { changes, bytes } }, [bytes.buffer]);
      }
    } else if (req.op === 'import') {
      /*
       * One read first: a journal a cut-off commit left is rolled back by it, so `previous` is a whole file and not
       * the torn one. An error is not fatal here — a file that will not read is still the one to put back — and in
       * that case the journal that could not be rolled back is the one thing that can still mend `previous`, so the
       * unlink below keeps a copy of it in the safety folder first (I2).
       */
      try {
        state.db.selectValue('SELECT count(*) FROM sqlite_master');
      } catch {
        // the file the restore is replacing does not read; it is still kept as it is
      }
      // Keep the current database so a failed or foreign file restores the previous state instead of an empty one.
      const previous = await state.pool.exportFile(FILE);
      state.db.close();
      /*
       * And no journal may be left beside the bytes about to go in: SQLite would roll it back onto them on the first
       * read and write the old file's pages over the restored one. With the database closed there is no transaction
       * a journal could belong to. Before each `importDb`, the put-back of `previous` below included.
       */
      const root = await navigator.storage.getDirectory().catch(() => null);
      const dropJournal = async (why: string) => {
        if (!root) {
          state.pool.unlink(JOURNAL);
          return;
        }
        await dropJournalKeepingACopy(
          {
            names: () => state.pool.getFileNames(),
            read: (name) => state.pool.exportFile(name),
            unlink: (name) => {
              state.pool.unlink(name);
            },
            ...safetyFolderDeps(root as unknown as Parameters<typeof safetyFolderDeps>[0]),
          },
          why,
        );
      };
      try {
        await dropJournal('before a restore');
        await state.pool.importDb(FILE, req.bytes);
        state.db = state.open();
        const hasSchema = state.db.selectValue("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'");
        if (!hasSchema) throw new Error('That file is not an Expanses backup.');
        /*
         * And ask SQLite what it makes of the pages, not just of the schema. The rollback window is
         * already open and still holds `previous`, so this is the one moment where "these bytes do not
         * check out" costs the user nothing: it throws into the catch below and the database they had is
         * put straight back. Without it the only question asked of a restored file is whether one table
         * name exists in it, and a file whose b-trees are broken replaces a file that was merely old.
         */
        const structure = state.db.selectValue('PRAGMA quick_check(1)');
        if (structure !== 'ok') throw new Error(`That copy did not check out: ${String(structure)}`);
        /*
         * And last, the one question that cannot be asked after adopting: was this written by a build that
         * knows more than we do? An older app on a newer schema writes rows the new columns do not
         * describe and drops the ones it has never heard of — the file survives and the ledger does not.
         * Asked here, inside the rollback window, it costs the user nothing: the throw lands in the catch
         * below and the database they already had goes straight back.
         */
        if (req.latestVersion !== undefined) {
          const highest = Number(state.db.selectValue('SELECT max(version) FROM schema_migrations') ?? 0);
          if (highest > req.latestVersion) throw new Error(`${NEWER_DATABASE}${highest}`);
        }
      } catch (error) {
        try {
          state.db.close();
        } catch {
          // already closed
        }
        // Never in the way of putting the old file back.
        await dropJournal('before the replaced file was put back').catch(() => undefined);
        await state.pool.importDb(FILE, previous);
        state.db = state.open();
        throw error;
      }
      reply({ id: req.id, result: null });
    } else if (req.op === 'integrity-check') {
      // Between transactions, like a copy: inside one it would judge a file half way through a change.
      if (!state.sqlite3.capi.sqlite3_get_autocommit(state.db)) throw new Error('busy');
      const rows = state.db.exec({ sql: 'PRAGMA integrity_check(100)', rowMode: 'array', returnValue: 'resultRows' }) as unknown[][];
      const lines = rows.map((row) => String(row[0]));
      reply({ id: req.id, result: { ok: lines.length === 1 && lines[0] === 'ok', lines } });
    } else if (req.op === 'wipe') {
      // Only ever reached from "Start fresh", after the user has said so twice. Every slot the pool owns
      // goes, not just the database file, so what opens next is a device that has never run Expanses.
      try {
        state.db.close();
      } catch {
        // already closed
      }
      await state.pool.wipeFiles();
      state.db = state.open();
      reply({ id: req.id, result: null });
    }
  } catch (error) {
    const message = messageOf(error);
    /*
     * A failure the session cannot carry on past is tagged here, where SQLite's own words are still intact
     * (spec §3.4). Only the app's own reads and writes are tagged, and that is the point of the narrowing:
     *
     * - `import` already has an answer for a file it does not like — it puts the previous bytes straight
     *   back — so a rejected restore must leave the app standing, not replace it with a recovery screen.
     * - `snapshot` and `checked-snapshot` are allowed to fail: the open carries on without a copy and says
     *   so, and a background copy is skipped. A safety copy that could not be taken — even one refused because
     *   `quick_check` did not answer ok — is not a reason to take the app away from someone using it.
     * - `export` and `wipe` are pressed on screens that show their own errors.
     *
     * What is left is `query` and `script`: the ordinary traffic of a running app, which is exactly where
     * §3.4 says a corrupt page or a vanished file surfaces hours after the open.
     */
    const fatal = req.op === 'query' || req.op === 'script' ? fatalKind(message) : null;
    /*
     * SQLite's code goes with its words. sqlite-wasm's error has a `resultCode` and no `code`, and a reply is a
     * structured clone that keeps only plain data, so it is named here (`sqlite-error.ts`): without it sync apply on a
     * phone could not tell a CHECK every phone refuses alike from a UNIQUE that depends on this phone's rows, and its
     * pull stopped at the CHECK for good.
     */
    const fields = sqliteErrorFields(error, rcName);
    reply(fatal ? { id: req.id, error: message, ...fields, fatal } : { id: req.id, error: message, ...fields });
  }
};
