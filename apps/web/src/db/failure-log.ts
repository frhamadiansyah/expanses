import { describeDbHeader, describeJournalHeader, readDbHeader, readJournalHeader } from './journal';
import type { RecoveryReason } from './open';

/**
 * What the recovery screen records each time it is shown for a failure: `expanses-safety/last-failure.json`.
 *
 * The screen says what a person can act on; this says what actually happened — SQLite's or the browser's own
 * words, the build, and what was in the slot files and the safety folder at that moment — so a failure on a
 * phone with no console can be read off a screenshot. Only the recovery screen writes it, never the path to
 * first paint, and nothing here may throw into that screen.
 */

export const FAILURE_LOG = 'last-failure.json';

/** How many failures are kept, newest first. */
const KEEP = 5;

/** Where the SAH pool's own header ends and the database's first byte would be, in every slot file. */
const DATA_OFFSET = 4096;
const MAGIC = 'SQLite format 3\0';

export interface SlotSurvey {
  /** Relative to the pool folder. */
  path: string;
  bytes: number;
  /** Whether "SQLite format 3\0" sits right after the pool header. */
  sqlite: boolean;
  /** The name the pool keeps in the slot's header ('/expanses.sqlite3', '/expanses.sqlite3-journal'), '' when free. */
  name?: string;
  /** The database header, for a slot holding one: page size, page counts, change counter. */
  db?: string;
  /** The journal header, for a slot holding a rollback journal: magic, records, initial pages, page size. */
  journal?: string;
}

/** How much of a slot the survey reads: the pool's header, and the first 100 bytes after it. */
const SURVEY_BYTES = DATA_OFFSET + 100;
/** The pool header's path field. */
const SLOT_NAME_BYTES = 512;

/** What a slot's first bytes say: its pool name, and the database or journal header after it. */
export function describeSlot(head: Uint8Array, size: number): Pick<SlotSurvey, 'sqlite' | 'name' | 'db' | 'journal'> {
  const nameEnd = head.subarray(0, SLOT_NAME_BYTES).indexOf(0);
  const name = head.length >= SLOT_NAME_BYTES ? new TextDecoder().decode(head.subarray(0, nameEnd < 0 ? SLOT_NAME_BYTES : nameEnd)) : '';
  const data = head.subarray(DATA_OFFSET);
  const sqlite = data.length >= 16 && new TextDecoder().decode(data.subarray(0, 16)) === MAGIC;
  const out: Pick<SlotSurvey, 'sqlite' | 'name' | 'db' | 'journal'> = name ? { sqlite, name } : { sqlite };
  if (sqlite) out.db = describeDbHeader(readDbHeader(data, size - DATA_OFFSET));
  else if (name.endsWith('-journal') || readJournalHeader(data)?.magicOk) out.journal = describeJournalHeader(readJournalHeader(data));
  return out;
}

const slotLine = (s: SlotSurvey): string => {
  const parts = [`${s.path}${s.name ? ` (${s.name})` : ''} ${s.bytes} bytes${s.sqlite ? ', SQLite' : ''}`];
  if (s.db) parts.push(`database: ${s.db}`);
  if (s.journal) parts.push(`journal: ${s.journal}`);
  return parts.join(', ');
};

/**
 * Entries that record something the app did rather than a failure it met: the start-up look at a journal left in
 * the pool (`journal-check.ts`) and the one full data check (`data-check.ts`). They carry no slot survey.
 */
export type NoteKind = 'journal-kept' | 'journal-set-aside' | 'journal-check' | 'data-check';
const NOTE_KINDS: readonly string[] = ['journal-kept', 'journal-set-aside', 'journal-check', 'data-check'];

export interface FailureEntry {
  at: string;
  kind: RecoveryReason['kind'] | NoteKind;
  detail: string;
  midSession: boolean;
  /** The app's version and build, when the shell would say. */
  build: string | null;
  /** The newest update this build knows. */
  latestVersion: number;
  slots: SlotSurvey[];
  copies: { file: string; bytes: number }[];
}

export function appendEntry(previous: FailureEntry[], entry: FailureEntry, keep = KEEP): FailureEntry[] {
  return [entry, ...previous].slice(0, keep);
}

const isEntry = (value: unknown): value is FailureEntry => {
  const e = value as Partial<FailureEntry> | null;
  return !!e && typeof e.at === 'string' && typeof e.kind === 'string' && typeof e.detail === 'string' && Array.isArray(e.slots) && Array.isArray(e.copies);
};

export function parseFailureLog(raw: Uint8Array | null): FailureEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(raw));
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch {
    return [];
  }
}

interface SurveyFile {
  kind: 'file';
  name: string;
  getFile(): Promise<{ size: number; slice(from: number, to: number): { arrayBuffer(): Promise<ArrayBuffer> } }>;
}
interface SurveyFolder {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<SurveyFile | SurveyFolder>;
}

/** Every file under the pool folder, however deep: its size, and whether a database starts after the header. */
export async function surveySlots(root: { getDirectoryHandle(name: string): Promise<unknown> }, folder = '.expanses'): Promise<SlotSurvey[]> {
  const top = (await root.getDirectoryHandle(folder).catch(() => null)) as SurveyFolder | null;
  if (!top) return [];
  const found: SlotSurvey[] = [];
  const walk = async (dir: SurveyFolder, prefix: string) => {
    const entries: (SurveyFile | SurveyFolder)[] = [];
    for await (const entry of dir.values()) entries.push(entry);
    for (const entry of entries) {
      if (entry.kind === 'directory') {
        await walk(entry, `${prefix}${entry.name}/`);
        continue;
      }
      const opened = await entry.getFile().catch(() => null);
      if (!opened) {
        found.push({ path: `${prefix}${entry.name}`, bytes: -1, sqlite: false });
        continue;
      }
      // The pool header and a hundred bytes, never the file: a slot can be tens of megabytes.
      const head = new Uint8Array(await opened.slice(0, Math.min(opened.size, SURVEY_BYTES)).arrayBuffer());
      found.push({ path: `${prefix}${entry.name}`, bytes: opened.size, ...describeSlot(head, opened.size) });
    }
  };
  await walk(top, '');
  return found;
}

export interface FailureLogDeps {
  now?: () => Date;
  build: () => Promise<string | null>;
  slots: () => Promise<SlotSurvey[]>;
  /** Every file in the safety folder, whole or not: the broken ones are the point. */
  copies: () => Promise<{ file: string; bytes: number }[]>;
  read: () => Promise<Uint8Array | null>;
  write: (bytes: Uint8Array) => Promise<void>;
  latestVersion?: number;
}

/** Adds this failure to the log and answers with the whole log. Never throws: each part that fails is left empty. */
export async function recordFailure(reason: RecoveryReason, deps: FailureLogDeps): Promise<FailureEntry[]> {
  const quietly = async <T>(work: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await work();
    } catch {
      return fallback;
    }
  };
  const entry: FailureEntry = {
    at: (deps.now?.() ?? new Date()).toISOString(),
    kind: reason.kind,
    detail: reason.detail,
    midSession: !!reason.midSession,
    build: await quietly(deps.build, null),
    latestVersion: deps.latestVersion ?? 0,
    slots: await quietly(deps.slots, []),
    copies: (await quietly(deps.copies, [] as { file: string; bytes: number }[])).map(({ file, bytes }) => ({ file, bytes })),
  };
  const log = appendEntry(parseFailureLog(await quietly(deps.read, null)), entry);
  await quietly(() => deps.write(new TextEncoder().encode(JSON.stringify(log, null, 2))), undefined);
  return log;
}

/** The log as plain text, for "Details": one block per failure, newest first. */
export function formatFailureLog(log: FailureEntry[]): string {
  return log
    .map((e) =>
      NOTE_KINDS.includes(e.kind)
        ? [`${e.at} · ${e.kind}`, ...(e.build ? [`Build ${e.build}`] : []), e.detail].join('\n')
        : [
            `${e.at} · ${e.kind}${e.midSession ? ' · while open' : ''}`,
            `Build ${e.build ?? 'not known'} · update ${e.latestVersion}`,
            e.detail,
            `Slot files: ${e.slots.length ? e.slots.map(slotLine).join('; ') : 'none'}`,
            `Safety copies: ${e.copies.length ? e.copies.map((c) => `${c.file} ${c.bytes} bytes`).join('; ') : 'none'}`,
          ].join('\n'),
    )
    .join('\n\n');
}
