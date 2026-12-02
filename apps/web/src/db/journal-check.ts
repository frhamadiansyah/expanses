import { appendEntry, type FailureEntry, FAILURE_LOG, parseFailureLog } from './failure-log';
import { DB_FILE, describeDbHeader, describeJournalHeader, JOURNAL_FILE, judgeJournal, readDbHeader, readJournalHeader } from './journal';
import { writeWithSyncHandle } from './safety-write';

/**
 * The one-time look at a journal left in the pool by sqlite-wasm 3.53, run in the database worker after the pool is
 * installed and before SQLite first opens the database (see `journal.ts` for why).
 *
 * Once per device: a marker in the safety folder says it has been done. After that a journal in the pool is one the
 * fixed build left, and SQLite's own rollback is right for it — including one that holds no copy of page 1, which a
 * commit larger than the page cache can leave and which this check would set aside.
 *
 * Dependency-light: the worker imports it. The file operations come in as `deps` so the decision is unit-tested.
 */

/** Must equal `SAFETY_DIR` in snapshots.ts (a test holds them together); not imported, as the worker cannot. */
export const SAFETY_FOLDER = 'expanses-safety';
export const JOURNAL_CHECK_MARKER = 'journal-check.json';

export type JournalCheckOutcome = 'skipped' | 'none' | 'kept' | 'set-aside';

export interface JournalCheckDeps {
  /** The pool's file names (`pool.getFileNames()`). */
  names(): string[];
  /** A pool file's bytes (`pool.exportFile`). */
  read(name: string): Uint8Array;
  /** Removes a pool file (`pool.unlink`). */
  unlink(name: string): void;
  /** Whether the marker is there. A marker that cannot be read counts as not there: the check is then run again. */
  done(): Promise<boolean>;
  markDone(note: { at: string; outcome: JournalCheckOutcome; reason: string }): Promise<void>;
  /** Writes `bytes` into the safety folder as `file`. */
  keepAside(file: string, bytes: Uint8Array): Promise<void>;
  /** Adds an entry to the failure log. */
  record(entry: FailureEntry): Promise<void>;
  now?: () => Date;
}

const compact = (at: string) => at.slice(0, 19).replace(/[-:]/g, '');

/**
 * Never throws: a step that fails is said in the log, and the database opens all the same.
 *
 * Two rules. The first time on a device (no marker): a journal is kept only when it can be shown to be this file's
 * (`judgeJournal`'s `keep`), and the device is marked. Every start after that: a journal is set aside only when it is
 * definitely another file's (`foreign`) — the gap a downgrade leaves (fixed build, older build, a Restore there, fixed
 * build again with the marker already down). One the rule cannot match, such as a large commit's journal without page
 * 1, is left for SQLite to roll back.
 */
export async function checkLeftJournal(deps: JournalCheckDeps): Promise<{ outcome: JournalCheckOutcome; reason: string }> {
  const first = !(await deps.done().catch(() => false));
  const at = (deps.now?.() ?? new Date()).toISOString();
  const note = async (outcome: JournalCheckOutcome, reason: string) => {
    if (first) await deps.markDone({ at, outcome, reason }).catch(() => undefined);
    return { outcome: first ? outcome : outcome === 'set-aside' ? outcome : 'skipped', reason };
  };
  let names: string[];
  try {
    names = deps.names();
  } catch (error) {
    return { outcome: 'none', reason: `the pool's files could not be listed: ${String(error)}` };
  }
  if (!names.includes(JOURNAL_FILE)) return note('none', 'no journal in the pool');

  let journal: Uint8Array;
  let db: Uint8Array;
  try {
    journal = deps.read(JOURNAL_FILE);
    db = names.includes(DB_FILE) ? deps.read(DB_FILE) : new Uint8Array(0);
  } catch (error) {
    // Not decided, so not marked: the next start looks again (if SQLite has not rolled it back by then).
    return { outcome: 'none', reason: `the journal could not be read: ${String(error)}` };
  }
  const verdict = judgeJournal(db, journal);
  const headers = `Database: ${describeDbHeader(readDbHeader(db))}. Journal (${journal.length} bytes): ${describeJournalHeader(readJournalHeader(journal))}.`;
  const entry = (kind: FailureEntry['kind'], detail: string): FailureEntry => ({ at, kind, detail, midSession: false, build: null, latestVersion: 0, slots: [], copies: [] });

  if (first ? verdict.keep : !verdict.foreign) {
    if (first) await deps.record(entry('journal-kept', `A commit cut off part way is rolled back: the journal left in the pool is this database's (${verdict.reason}). ${headers}`)).catch(() => undefined);
    return note('kept', verdict.reason);
  }

  const file = `journal-set-aside-${compact(at)}Z.sqlite3-journal`;
  let kept = `kept as ${file} in ${SAFETY_FOLDER}`;
  try {
    await deps.keepAside(file, journal);
  } catch (error) {
    // Still removed: rolled back onto this file it would write another file's pages over it. Said in the log.
    kept = `NOT kept, the copy failed: ${String(error)}`;
  }
  try {
    deps.unlink(JOURNAL_FILE);
  } catch (error) {
    await deps.record(entry('journal-set-aside', `A journal that is not this database's could not be removed (${verdict.reason}): ${String(error)}. ${headers}`)).catch(() => undefined);
    return { outcome: 'none', reason: `the journal could not be removed: ${String(error)}` };
  }
  await deps.record(entry('journal-set-aside', `A journal left in the pool was set aside and not rolled back: ${verdict.reason}. It is ${kept}. ${headers}`)).catch(() => undefined);
  return note('set-aside', verdict.reason);
}

/**
 * `checkLeftJournal` behind a catch of its own, for the worker's start: whatever throws in there — a dependency, a
 * file the browser will not hand over — is noted in the failure log and the database opens all the same.
 */
export async function checkLeftJournalSafely(deps: JournalCheckDeps): Promise<{ outcome: JournalCheckOutcome; reason: string }> {
  try {
    return await checkLeftJournal(deps);
  } catch (error) {
    const reason = `the look at a journal left in the pool failed: ${error instanceof Error ? error.message : String(error)}`;
    const at = (deps.now?.() ?? new Date()).toISOString();
    try {
      await deps.record({ at, kind: 'journal-check', detail: `${reason}. The database was opened all the same.`, midSession: false, build: null, latestVersion: 0, slots: [], copies: [] });
    } catch {
      // the log is a nicety; the open is not
    }
    return { outcome: 'none', reason };
  }
}

/**
 * Unlinks the journal, keeping a copy of it in the safety folder first: for the restore, which must leave no journal
 * beside the bytes it puts in, but must not lose one either. If the read the restore makes first could not roll it
 * back, the file being replaced is torn and this journal is what would mend it. Resolves with the copy's name, or null
 * when there was no journal or the copy could not be written (it is unlinked all the same, and the log says so).
 * Throws only if the unlink itself does.
 */
export async function dropJournalKeepingACopy(deps: Pick<JournalCheckDeps, 'names' | 'read' | 'unlink' | 'keepAside' | 'record' | 'now'>, why: string): Promise<string | null> {
  let names: string[] = [];
  try {
    names = deps.names();
  } catch {
    // not listed: unlinked below all the same
  }
  if (!names.includes(JOURNAL_FILE)) {
    deps.unlink(JOURNAL_FILE);
    return null;
  }
  const at = (deps.now?.() ?? new Date()).toISOString();
  const file = `journal-before-restore-${compact(at)}Z.sqlite3-journal`;
  let kept: string | null = null;
  let detail: string;
  try {
    const bytes = deps.read(JOURNAL_FILE);
    await deps.keepAside(file, bytes);
    kept = file;
    detail = `A journal left in the pool was removed ${why} and kept as ${file} in ${SAFETY_FOLDER} (${describeJournalHeader(readJournalHeader(bytes))}).`;
  } catch (error) {
    detail = `A journal left in the pool was removed ${why}; it was NOT kept, the copy failed: ${String(error)}.`;
  }
  deps.unlink(JOURNAL_FILE);
  await deps.record({ at, kind: 'journal-set-aside', detail, midSession: false, build: null, latestVersion: 0, slots: [], copies: [] }).catch(() => undefined);
  return kept;
}

type Root = Parameters<typeof writeWithSyncHandle>[0] & {
  getDirectoryHandle(name: string, options?: { create: boolean }): Promise<{ getFileHandle(name: string, options?: { create: boolean }): Promise<unknown> }>;
};

/** A file of the safety folder read from a worker, or null. */
async function readSafety(root: Root, file: string): Promise<Uint8Array | null> {
  const dir = await root.getDirectoryHandle(SAFETY_FOLDER).catch(() => null);
  const handle = (await dir?.getFileHandle(file).catch(() => null)) as { getFile(): Promise<Blob> } | null | undefined;
  const found = await handle?.getFile().catch(() => null);
  return found ? new Uint8Array(await found.arrayBuffer()) : null;
}

/** The safety-folder half of the deps, for the worker: OPFS reads, and writes through a sync access handle. */
export function safetyFolderDeps(root: Root): Pick<JournalCheckDeps, 'done' | 'markDone' | 'keepAside' | 'record'> {
  const write = (file: string, bytes: Uint8Array) => writeWithSyncHandle(root, SAFETY_FOLDER, file, bytes);
  return {
    done: async () => (await readSafety(root, JOURNAL_CHECK_MARKER)) !== null,
    markDone: (note) => write(JOURNAL_CHECK_MARKER, new TextEncoder().encode(JSON.stringify(note, null, 2))),
    keepAside: write,
    record: (e) => appendToFailureLog(root, e),
  };
}

/** Adds `entry` to `last-failure.json` from a worker. */
export async function appendToFailureLog(root: Root, entry: FailureEntry): Promise<void> {
  const log = appendEntry(parseFailureLog(await readSafety(root, FAILURE_LOG)), entry);
  await writeWithSyncHandle(root, SAFETY_FOLDER, FAILURE_LOG, new TextEncoder().encode(JSON.stringify(log, null, 2)));
}
