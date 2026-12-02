import type { FailureEntry } from './failure-log';

/**
 * One full `PRAGMA integrity_check` per device, after the move to sqlite-wasm 3.54.1.
 *
 * 3.53 never rolled back a commit cut off by a kill (see `journal.ts`). One that grew the file ended in SQLITE_CORRUPT
 * at the next open; one that did not left rows half old and half new, which the first read never notices and
 * `quick_check` — the background copy's gate — does not look for (it does not compare indexes with their tables). So
 * a file can be torn already and work. This asks once, at a quiet moment well after the first screen, in the
 * database worker; the answer goes into the failure log and one line on Settings › Backup. No dialog, no repair.
 */

export const DATA_CHECK_FILE = 'data-check.json';

/** How long after the open the check waits, so it never competes with the first screens. */
export const DATA_CHECK_DELAY_MS = 60_000;

export interface DataCheckResult {
  ok: boolean;
  /** SQLite's own lines: 'ok', or up to the first hundred problems. */
  lines: string[];
}

export interface DataCheckRecord extends DataCheckResult {
  at: string;
  build: string | null;
}

export function parseDataCheck(raw: Uint8Array | null): DataCheckRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(raw)) as Partial<DataCheckRecord>;
    if (typeof parsed.at !== 'string' || typeof parsed.ok !== 'boolean' || !Array.isArray(parsed.lines)) return null;
    return { at: parsed.at, ok: parsed.ok, lines: parsed.lines.map(String), build: typeof parsed.build === 'string' ? parsed.build : null };
  } catch {
    return null;
  }
}

/** The one line Settings › Backup shows. Impersonal, and no alarm: the details are a tap away. */
export function dataCheckLine(record: DataCheckRecord | null, formatDate: (iso: string) => string): string | null {
  if (!record) return null;
  return record.ok ? `Data check: no problems found · ${formatDate(record.at)}` : `Data check: problems found · ${formatDate(record.at)} · see Details`;
}

/** SQLite's words for a file it cannot read: recorded as the check's answer. Anything else is tried again later. */
const DAMAGE = /malformed|corrupt|SQLITE_CORRUPT|SQLITE_NOTADB|not a database/i;

export interface DataCheckDeps {
  /** Runs the check in the database worker. */
  run(): Promise<DataCheckResult>;
  read(): Promise<Uint8Array | null>;
  write(bytes: Uint8Array): Promise<void>;
  record(entry: FailureEntry): Promise<void>;
  build(): Promise<string | null>;
  now?: () => Date;
}

/**
 * Runs the check unless this device already has an answer. Resolves with the new record, or null when there was
 * nothing to do or it could not be finished (the engine was busy or closing: the next open tries again). Never throws.
 */
export async function runDataCheckOnce(deps: DataCheckDeps): Promise<DataCheckRecord | null> {
  try {
    if (parseDataCheck(await deps.read().catch(() => null))) return null;
    let result: DataCheckResult;
    try {
      result = await deps.run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!DAMAGE.test(message)) return null;
      result = { ok: false, lines: [message] };
    }
    const record: DataCheckRecord = { at: (deps.now?.() ?? new Date()).toISOString(), ok: result.ok, lines: result.lines.slice(0, 100), build: await deps.build().catch(() => null) };
    await deps.write(new TextEncoder().encode(JSON.stringify(record, null, 2)));
    await deps
      .record({
        at: record.at,
        kind: 'data-check',
        detail: record.ok ? 'Full data check (integrity_check): no problems found.' : `Full data check (integrity_check) found problems:\n${record.lines.join('\n')}`,
        midSession: false,
        build: record.build,
        latestVersion: 0,
        slots: [],
        copies: [],
      })
      .catch(() => undefined);
    return record;
  } catch {
    return null;
  }
}

/**
 * Waits `delay`, then for the page to be in front and the browser idle, then runs `work` once. The check reads the
 * whole file, so it waits for a moment nobody is in the middle of something.
 */
export function whenQuiet(work: () => Promise<unknown>, delay = DATA_CHECK_DELAY_MS): void {
  const idle = () =>
    new Promise<void>((resolve) => {
      const ric = (globalThis as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
      if (ric) ric(() => resolve(), { timeout: 10_000 });
      else setTimeout(resolve, 0);
    });
  const visible = () =>
    new Promise<void>((resolve) => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') return resolve();
      const on = () => {
        if (document.visibilityState !== 'visible') return;
        document.removeEventListener('visibilitychange', on);
        resolve();
      };
      document.addEventListener('visibilitychange', on);
    });
  const timer = setTimeout(() => {
    void visible()
      .then(idle)
      .then(work)
      .catch(() => undefined);
  }, delay);
  (timer as unknown as { unref?: () => void }).unref?.();
}
