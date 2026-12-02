import { describe, expect, it } from 'vitest';
import { describeSlot, type FailureEntry, formatFailureLog } from './failure-log';
import { DB_FILE, JOURNAL_FILE, judgeJournal, readDbHeader, scanJournal } from './journal';
import { checkLeftJournal, checkLeftJournalSafely, dropJournalKeepingACopy, type JournalCheckDeps, SAFETY_FOLDER } from './journal-check';
import { SAFETY_DIR } from './snapshots';

/*
 * Invented files only: headers written by hand to the SQLite file format, never a real database.
 */

const PAGE = 8192;
const SECTOR = 4096;

/** Page 1 of a database: the header with `counter` and `pages`, and a byte pattern standing for the schema page. */
function page1(counter: number, pages: number, pageSize = PAGE, fill = 7): Uint8Array {
  const page = new Uint8Array(pageSize).fill(fill);
  page.set(new TextEncoder().encode('SQLite format 3\0'), 0);
  const v = new DataView(page.buffer);
  v.setUint16(16, pageSize === 65536 ? 1 : pageSize);
  v.setUint32(24, counter);
  v.setUint32(28, pages);
  v.setUint32(92, counter);
  return page;
}

/** A database of `pages` pages whose first page is `first`. */
function database(first: Uint8Array, pages = 3): Uint8Array {
  const db = new Uint8Array(first.length * pages).fill(3);
  db.set(first, 0);
  return db;
}

interface Segment {
  records: { pgno: number; data: Uint8Array; badSum?: boolean }[];
  nRec?: number;
}

/** A rollback journal: one header per segment at a sector boundary, then the records with their checksums. */
function journal(segments: Segment[], { pageSize = PAGE, nonce = 0x1234_5678, initialPages = 3, magic = true } = {}): Uint8Array {
  const recordSize = 4 + pageSize + 4;
  const parts: Uint8Array[] = [];
  for (const segment of segments) {
    const header = new Uint8Array(SECTOR);
    if (magic) header.set([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7], 0);
    const hv = new DataView(header.buffer);
    hv.setUint32(8, segment.nRec ?? segment.records.length);
    hv.setUint32(12, nonce);
    hv.setUint32(16, initialPages);
    hv.setUint32(20, SECTOR);
    hv.setUint32(24, pageSize);
    parts.push(header);
    const body = new Uint8Array(Math.ceil((segment.records.length * recordSize) / SECTOR) * SECTOR);
    const bv = new DataView(body.buffer);
    segment.records.forEach(({ pgno, data, badSum }, i) => {
      const at = i * recordSize;
      bv.setUint32(at, pgno);
      body.set(data, at + 4);
      let sum = nonce;
      for (let k = pageSize - 200; k > 0; k -= 200) sum = (sum + data[k]!) >>> 0;
      bv.setUint32(at + 4 + pageSize, badSum ? sum + 1 : sum);
    });
    parts.push(body);
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const otherPage = (fill: number) => new Uint8Array(PAGE).fill(fill);

describe('reading the headers', () => {
  it('reads page size, page counts and change counter', () => {
    expect(readDbHeader(database(page1(41, 3)))).toEqual({ pageSize: PAGE, headerPages: 3, filePages: 3, changeCounter: 41, headerPagesTrusted: true });
    expect(readDbHeader(database(page1(41, 4)))?.headerPages).toBe(4);
    expect(readDbHeader(new Uint8Array(200))).toBeNull();
  });

  it('finds page 1 in any segment, and stops at a bad checksum as SQLite does', () => {
    const one = page1(9, 3);
    const two = journal([{ records: [{ pgno: 3, data: otherPage(1) }] }, { records: [{ pgno: 2, data: otherPage(2) }, { pgno: 1, data: one }] }]);
    const scan = scanJournal(two)!;
    expect(scan.records).toBe(3);
    expect(scan.page1).toEqual(one);
    const bad = scanJournal(journal([{ records: [{ pgno: 2, data: otherPage(2) }, { pgno: 1, data: one, badSum: true }] }]))!;
    expect(bad.records).toBe(1);
    expect(bad.page1).toBeNull();
  });
});

describe('a journal that is definitely another file’s (the rule run at every start)', () => {
  const p1 = page1(41, 3);
  const one = (data: Uint8Array) => journal([{ records: [{ pgno: 1, data }] }]);

  it('is foreign when the counter is neither equal nor one past, or the page sizes differ', () => {
    expect(judgeJournal(database(page1(380, 3)), one(page1(500, 3))).foreign).toBe(true);
    expect(judgeJournal(database(page1(42, 3)), journal([{ records: [{ pgno: 1, data: page1(41, 3, 4096) }] }], { pageSize: 4096 })).foreign).toBe(true);
  });

  it('is foreign when the counter matches but page 1 differs', () => {
    expect(judgeJournal(database(page1(41, 3, PAGE, 8)), one(p1)).foreign).toBe(true);
  });

  it('is foreign one past the counter when page 1’s settled header bytes differ (M2)', () => {
    const later = page1(42, 4);
    later[21] = 32; // max embedded payload fraction: never moves for one file
    const verdict = judgeJournal(database(later), one(p1));
    expect(verdict.keep).toBe(false);
    expect(verdict.foreign).toBe(true);
    const textEncoding = page1(42, 4);
    new DataView(textEncoding.buffer).setUint32(56, 2);
    expect(judgeJournal(database(textEncoding), one(p1)).foreign).toBe(true);
  });

  it('one past keeps a journal whose page 1 only moved in the fields a commit moves', () => {
    const later = page1(42, 4);
    const v = new DataView(later.buffer);
    v.setUint32(32, 7); // freelist trunk
    v.setUint32(36, 2); // freelist count
    v.setUint32(40, 9); // schema cookie: a migration's commit moves it
    v.setUint32(96, 3054001); // the library that wrote it: 3.54 after 3.53
    expect(judgeJournal(database(later), one(p1))).toMatchObject({ keep: true, foreign: false });
  });

  it('is not called foreign when it cannot be matched at all: no page 1, no magic, no database header', () => {
    expect(judgeJournal(database(page1(42, 3)), journal([{ records: [{ pgno: 2, data: otherPage(2) }] }])).foreign).toBe(false);
    expect(judgeJournal(database(page1(42, 3)), one(p1).fill(0, 0, 8)).foreign).toBe(false);
    expect(judgeJournal(new Uint8Array(0), one(p1)).foreign).toBe(false);
  });
});

describe('whether a journal left in the pool is the database’s own', () => {
  it('keeps one cut off after page 1 was written: the database is one change past the journal', () => {
    const before = page1(41, 3);
    const db = database(page1(42, 4));
    expect(judgeJournal(db, journal([{ records: [{ pgno: 3, data: otherPage(1) }, { pgno: 1, data: before }] }])).keep).toBe(true);
  });

  it('keeps one cut off before page 1 was written, when page 1 is still the journal’s copy', () => {
    const before = page1(41, 3);
    expect(judgeJournal(database(before), journal([{ records: [{ pgno: 1, data: before }] }])).keep).toBe(true);
  });

  it('sets aside one with the same counter but a different page 1', () => {
    const verdict = judgeJournal(database(page1(41, 3, PAGE, 8)), journal([{ records: [{ pgno: 1, data: page1(41, 3) }] }]));
    expect(verdict).toEqual({ keep: false, foreign: true, reason: 'change counter 41 matches but page 1 differs' });
  });

  it('sets aside one left before a Restore put an older or newer file there', () => {
    const left = journal([{ records: [{ pgno: 2, data: otherPage(2) }, { pgno: 1, data: page1(500, 3) }] }]);
    const older = judgeJournal(database(page1(380, 3)), left);
    expect(older.keep).toBe(false);
    expect(older.reason).toContain('replaced after the journal was left');
    expect(judgeJournal(database(page1(502, 3)), left).keep).toBe(false);
  });

  it('wraps the counter at 2^32', () => {
    expect(judgeJournal(database(page1(0, 3)), journal([{ records: [{ pgno: 1, data: page1(0xffffffff, 3) }] }])).keep).toBe(true);
  });

  it('sets aside what cannot be matched: another page size, no page 1, no records, no magic, no database', () => {
    const p1 = page1(41, 3);
    expect(judgeJournal(database(page1(42, 3)), journal([{ records: [{ pgno: 1, data: p1 }] }], { pageSize: PAGE }).subarray(0, 28)).keep).toBe(false);
    const small = page1(41, 3, 4096);
    expect(judgeJournal(database(page1(42, 3)), journal([{ records: [{ pgno: 1, data: small }] }], { pageSize: 4096 })).reason).toContain('4096 bytes');
    expect(judgeJournal(database(page1(42, 3)), journal([{ records: [{ pgno: 2, data: otherPage(2) }] }])).reason).toContain('no copy of page 1');
    expect(judgeJournal(database(page1(42, 3)), journal([{ records: [], nRec: 0 }])).keep).toBe(false);
    expect(judgeJournal(database(page1(42, 3)), journal([{ records: [{ pgno: 1, data: p1 }] }], { magic: false })).reason).toContain('does not start like');
    expect(judgeJournal(new Uint8Array(0), journal([{ records: [{ pgno: 1, data: p1 }] }])).reason).toContain('no readable header');
  });
});

function fakeDeps(files: Map<string, Uint8Array>, overrides: Partial<JournalCheckDeps> = {}) {
  const safety = new Map<string, Uint8Array>();
  const log: FailureEntry[] = [];
  const marks: { outcome: string }[] = [];
  const deps: JournalCheckDeps = {
    names: () => [...files.keys()],
    read: (name) => files.get(name) ?? (() => { throw new Error(`File not found: ${name}`); })(),
    unlink: (name) => void files.delete(name),
    done: async () => marks.length > 0,
    markDone: async (note) => void marks.push(note),
    keepAside: async (file, bytes) => void safety.set(file, bytes),
    record: async (entry) => void log.push(entry),
    now: () => new Date('2026-12-02T09:30:00.000Z'),
    ...overrides,
  };
  return { deps, safety, log, marks };
}

describe('the start-up look at a journal 3.53 left', () => {
  const left = journal([{ records: [{ pgno: 2, data: otherPage(2) }, { pgno: 1, data: page1(500, 3) }] }]);

  it('copies a journal that is not the database’s to the safety folder, removes it, logs it and marks the device', async () => {
    const files = new Map([
      [DB_FILE, database(page1(380, 3))],
      [JOURNAL_FILE, left],
    ]);
    const { deps, safety, log, marks } = fakeDeps(files);
    expect((await checkLeftJournal(deps)).outcome).toBe('set-aside');
    expect(files.has(JOURNAL_FILE)).toBe(false);
    expect([...safety.keys()]).toEqual(['journal-set-aside-20261202T093000Z.sqlite3-journal']);
    expect(safety.get('journal-set-aside-20261202T093000Z.sqlite3-journal')).toEqual(left);
    expect(log.map((e) => e.kind)).toEqual(['journal-set-aside']);
    expect(log[0]!.detail).toContain('change counter 380');
    expect(log[0]!.detail).toContain('magic ok, 2 records, 3 pages at the start, page size 8192');
    expect(marks.map((m) => m.outcome)).toEqual(['set-aside']);
    // The device is marked once; a later start with no journal reads nothing and marks nothing again.
    expect((await checkLeftJournal(deps)).outcome).toBe('skipped');
    expect(marks.map((m) => m.outcome)).toEqual(['set-aside']);
  });

  it('leaves the database’s own journal for SQLite to roll back, and notes it', async () => {
    const files = new Map([
      [DB_FILE, database(page1(501, 4))],
      [JOURNAL_FILE, left],
    ]);
    const { deps, safety, log, marks } = fakeDeps(files);
    expect((await checkLeftJournal(deps)).outcome).toBe('kept');
    expect(files.has(JOURNAL_FILE)).toBe(true);
    expect(safety.size).toBe(0);
    expect(log.map((e) => e.kind)).toEqual(['journal-kept']);
    expect(marks.map((m) => m.outcome)).toEqual(['kept']);
  });

  it('marks a device with no journal, so the check is never run there again', async () => {
    const { deps, log, marks } = fakeDeps(new Map([[DB_FILE, database(page1(1, 3))]]));
    expect((await checkLeftJournal(deps)).outcome).toBe('none');
    expect(marks.map((m) => m.outcome)).toEqual(['none']);
    expect(log).toEqual([]);
  });

  it('still removes a journal that is not the database’s when the copy cannot be written, and says so', async () => {
    const files = new Map([
      [DB_FILE, database(page1(380, 3))],
      [JOURNAL_FILE, left],
    ]);
    const { deps, log } = fakeDeps(files, { keepAside: async () => Promise.reject(new Error('QuotaExceededError')) });
    expect((await checkLeftJournal(deps)).outcome).toBe('set-aside');
    expect(files.has(JOURNAL_FILE)).toBe(false);
    expect(log[0]!.detail).toContain('NOT kept, the copy failed');
  });

  it('decides nothing and marks nothing when the journal cannot be read', async () => {
    const files = new Map([[JOURNAL_FILE, left]]);
    const { deps, marks } = fakeDeps(files, { read: () => { throw new Error('gone'); } });
    expect((await checkLeftJournal(deps)).outcome).toBe('none');
    expect(marks).toEqual([]);
    expect(files.has(JOURNAL_FILE)).toBe(true);
  });

  describe('after the once-per-device check (marker there): the every-start rule', () => {
    it('still sets aside a journal that is definitely another file’s — a downgrade and a restore since', async () => {
      const files = new Map([
        [DB_FILE, database(page1(380, 3))],
        [JOURNAL_FILE, left],
      ]);
      const { deps, safety, log, marks } = fakeDeps(files, { done: async () => true });
      expect((await checkLeftJournal(deps)).outcome).toBe('set-aside');
      expect(files.has(JOURNAL_FILE)).toBe(false);
      expect(safety.size).toBe(1);
      expect(log.map((e) => e.kind)).toEqual(['journal-set-aside']);
      expect(marks).toEqual([]);
    });

    it('leaves alone a journal it cannot match (no page 1): SQLite rolls it back', async () => {
      const spill = journal([{ records: [{ pgno: 2, data: otherPage(2) }] }]);
      const files = new Map([
        [DB_FILE, database(page1(380, 3))],
        [JOURNAL_FILE, spill],
      ]);
      const { deps, safety, log } = fakeDeps(files, { done: async () => true });
      expect((await checkLeftJournal(deps)).outcome).toBe('skipped');
      expect(files.has(JOURNAL_FILE)).toBe(true);
      expect(safety.size).toBe(0);
      expect(log).toEqual([]);
    });

    it('leaves alone the file’s own journal, and reads nothing when there is none', async () => {
      const files = new Map([
        [DB_FILE, database(page1(501, 4))],
        [JOURNAL_FILE, left],
      ]);
      expect((await checkLeftJournal(fakeDeps(files, { done: async () => true }).deps)).outcome).toBe('skipped');
      expect(files.has(JOURNAL_FILE)).toBe(true);
      let reads = 0;
      const none = fakeDeps(new Map([[DB_FILE, database(page1(1, 3))]]), { done: async () => true, read: () => ((reads += 1), new Uint8Array(0)) });
      expect((await checkLeftJournal(none.deps)).outcome).toBe('skipped');
      expect(reads).toBe(0);
    });
  });

  it('never stands between the worker and the database: anything that throws is logged, and the open goes on (M3)', async () => {
    const { deps, log } = fakeDeps(new Map(), {
      done: () => {
        throw new Error('the safety folder went away');
      },
    });
    expect((await checkLeftJournalSafely(deps)).outcome).toBe('none');
    expect(log.map((e) => e.kind)).toEqual(['journal-check']);
    expect(log[0]!.detail).toContain('the safety folder went away');
  });

  it('writes to the same safety folder as the copies', () => {
    expect(SAFETY_FOLDER).toBe(SAFETY_DIR);
  });
});

describe('the failure log’s look at a slot', () => {
  const slot = (name: string, data: Uint8Array) => {
    const head = new Uint8Array(4096 + 100);
    head.set(new TextEncoder().encode(name), 0);
    head.set(data.subarray(0, 100), 4096);
    return head;
  };

  it('names the slot and reads the database header', () => {
    const found = describeSlot(slot(DB_FILE, page1(42, 4)), 4096 + 3 * PAGE);
    expect(found).toEqual({ sqlite: true, name: DB_FILE, db: 'page size 8192, 4 pages in the header, 3 in the file (header beyond the file), change counter 42' });
  });

  it('reads the journal header', () => {
    const found = describeSlot(slot(JOURNAL_FILE, journal([{ records: [{ pgno: 1, data: page1(41, 3) }] }])), 4096 + 2 * SECTOR + PAGE);
    expect(found).toEqual({ sqlite: false, name: JOURNAL_FILE, journal: 'magic ok, 1 records, 3 pages at the start, page size 8192' });
  });

  it('prints notes without a slot survey', () => {
    const note: FailureEntry = { at: '2026-12-02T09:30:00.000Z', kind: 'journal-set-aside', detail: 'set aside', midSession: false, build: null, latestVersion: 0, slots: [], copies: [] };
    expect(formatFailureLog([note])).toBe('2026-12-02T09:30:00.000Z · journal-set-aside\nset aside');
  });
});

describe('the journal a restore removes (I2)', () => {
  const left = journal([{ records: [{ pgno: 2, data: otherPage(2) }, { pgno: 1, data: page1(500, 3) }] }]);

  it('is copied to the safety folder before it is unlinked, and the copy is noted', async () => {
    const files = new Map([
      [DB_FILE, database(page1(501, 4))],
      [JOURNAL_FILE, left],
    ]);
    const { deps, safety, log } = fakeDeps(files);
    expect(await dropJournalKeepingACopy(deps, 'before a restore')).toBe('journal-before-restore-20261202T093000Z.sqlite3-journal');
    expect(files.has(JOURNAL_FILE)).toBe(false);
    expect(safety.get('journal-before-restore-20261202T093000Z.sqlite3-journal')).toEqual(left);
    expect(log.map((e) => e.kind)).toEqual(['journal-set-aside']);
    expect(log[0]!.detail).toContain('before a restore');
  });

  it('is still unlinked when the copy cannot be written, and says so', async () => {
    const files = new Map([[JOURNAL_FILE, left]]);
    const { deps, log } = fakeDeps(files, { keepAside: async () => Promise.reject(new Error('QuotaExceededError')) });
    expect(await dropJournalKeepingACopy(deps, 'before a restore')).toBeNull();
    expect(files.has(JOURNAL_FILE)).toBe(false);
    expect(log[0]!.detail).toContain('NOT kept');
  });

  it('does nothing when there is no journal', async () => {
    const files = new Map([[DB_FILE, database(page1(1, 3))]]);
    const { deps, safety, log } = fakeDeps(files);
    expect(await dropJournalKeepingACopy(deps, 'before a restore')).toBeNull();
    expect(safety.size).toBe(0);
    expect(log).toEqual([]);
  });
});
