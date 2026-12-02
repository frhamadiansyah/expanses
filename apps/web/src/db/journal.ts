/**
 * Reading a SQLite database header and its rollback journal, and deciding whether a journal left in the pool
 * belongs to the database beside it.
 *
 * Dependency-free: the database worker imports it, and so do the failure log and the unit tests.
 *
 * Why it exists (root cause, 2 Dec 2026): sqlite-wasm 3.53's SAH pool answered every `xCheckReservedLock` with
 * "locked", so SQLite never treated a left-over journal as hot and never rolled back a commit cut off by a kill. A
 * journal could then sit in the pool for days while the database beside it was replaced by a Restore. From 3.54.1
 * SQLite rolls such a journal back on the first read — onto whatever file is there now. A journal from before a
 * Restore would write old pages over the restored file and corrupt it, so the first start of the fixed build looks
 * at any journal it finds and keeps it only when it can be shown to be this file's.
 *
 * The file format (sqlite.org/fileformat.html):
 * - Database header: page size at 16 (2 bytes, 1 = 65536), file change counter at 24, page count at 28, and the
 *   change counter the page count is valid for at 92. All big-endian.
 * - Journal: segments, each a header at a sector boundary — magic d9d505f920a163d7, record count, checksum nonce,
 *   the database's page count when the transaction began, sector size, page size — then records of a 4-byte page
 *   number, the page as it was, and a checksum (nonce plus every 200th byte of the page, from the end).
 */

export const DB_FILE = '/expanses.sqlite3';
export const JOURNAL_FILE = `${DB_FILE}-journal`;

const DB_MAGIC = 'SQLite format 3\0';
const JOURNAL_MAGIC = [0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7];
/** What SQLite's journal header takes before its padding: magic, nRec, nonce, initial pages, sector, page size. */
const JOURNAL_HEADER = 28;

export interface DbHeader {
  pageSize: number;
  /** The page count the header claims. */
  headerPages: number;
  /** Whole pages in the bytes it was read from, or in `fileBytes` when given. */
  filePages: number;
  changeCounter: number;
  /** Whether SQLite trusts the header's page count (its "valid for" counter equals the change counter). */
  headerPagesTrusted: boolean;
}

export interface JournalHeader {
  magicOk: boolean;
  /** Records in the first segment, as its header says. 0xffffffff means "as many as the file holds". */
  nRec: number;
  /** The database's page count when the transaction began. SQLite truncates the file back to it on rollback. */
  initialPages: number;
  sectorSize: number;
  pageSize: number;
}

export interface JournalScan extends JournalHeader {
  /** Records whose checksum holds, across every segment: what a rollback would write back. */
  records: number;
  /** The journal's copy of page 1 as it was before the transaction, or null when page 1 is not in it. */
  page1: Uint8Array | null;
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The database header, or null when `bytes` do not start like a SQLite database. */
export function readDbHeader(bytes: Uint8Array, fileBytes = bytes.length): DbHeader | null {
  if (bytes.length < 100) return null;
  for (let i = 0; i < 16; i += 1) if (bytes[i] !== DB_MAGIC.charCodeAt(i)) return null;
  const v = view(bytes);
  const declared = v.getUint16(16);
  const pageSize = declared === 1 ? 65536 : declared;
  if (pageSize < 512 || (pageSize & (pageSize - 1)) !== 0) return null;
  const changeCounter = v.getUint32(24);
  return {
    pageSize,
    headerPages: v.getUint32(28),
    filePages: Math.floor(fileBytes / pageSize),
    changeCounter,
    headerPagesTrusted: changeCounter === v.getUint32(92),
  };
}

const hasJournalMagic = (bytes: Uint8Array, at = 0): boolean => JOURNAL_MAGIC.every((b, i) => bytes[at + i] === b);

/** The first segment's header, or null when there are not even 28 bytes. */
export function readJournalHeader(bytes: Uint8Array): JournalHeader | null {
  if (bytes.length < JOURNAL_HEADER) return null;
  const v = view(bytes);
  return { magicOk: hasJournalMagic(bytes), nRec: v.getUint32(8), initialPages: v.getUint32(16), sectorSize: v.getUint32(20), pageSize: v.getUint32(24) };
}

const roundUp = (n: number, to: number) => Math.ceil(n / to) * to;

/**
 * Every record a rollback would play, segment by segment, stopping where SQLite's own playback stops: a header
 * without the magic, or a record whose checksum does not hold.
 */
export function scanJournal(bytes: Uint8Array): JournalScan | null {
  const header = readJournalHeader(bytes);
  if (!header) return null;
  const scan: JournalScan = { ...header, records: 0, page1: null };
  const { sectorSize, pageSize } = header;
  if (!header.magicOk || sectorSize < 512 || sectorSize > 65536 || pageSize < 512 || pageSize > 65536) return scan;
  const v = view(bytes);
  const recordSize = 4 + pageSize + 4;
  let at = 0;
  while (at + JOURNAL_HEADER <= bytes.length && hasJournalMagic(bytes, at)) {
    let nRec = v.getUint32(at + 8);
    const nonce = v.getUint32(at + 12);
    let off = at + sectorSize;
    if (nRec === 0xffffffff) nRec = Math.floor((bytes.length - off) / recordSize);
    for (let n = 0; n < nRec; n += 1, off += recordSize) {
      if (off + recordSize > bytes.length) return scan;
      const pgno = v.getUint32(off);
      const page = bytes.subarray(off + 4, off + 4 + pageSize);
      let sum = nonce;
      for (let i = pageSize - 200; i > 0; i -= 200) sum = (sum + page[i]!) >>> 0;
      if (pgno === 0 || sum !== v.getUint32(off + 4 + pageSize)) return scan;
      scan.records += 1;
      if (pgno === 1 && !scan.page1) scan.page1 = page;
    }
    // The next segment starts at the next sector boundary; one with no records still leads to the one after it.
    at = roundUp(off, sectorSize);
  }
  return scan;
}

export interface JournalVerdict {
  /** True: leave it, SQLite rolls it back onto this database. False: set it aside before SQLite sees it. */
  keep: boolean;
  /**
   * True only when the journal is definitely another file's: the page sizes differ, or page 1 is in it and does not
   * fit the database (counter neither equal nor one past, page 1 changed with the counter equal, or page 1's settled
   * header bytes differ). The rule run at every start sets aside only these; one it cannot match is left to SQLite.
   */
  foreign: boolean;
  /** Plain words for the failure log. */
  reason: string;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Page 1's header bytes no commit of this app moves: page size, file format versions, reserved space and payload
 * fractions (16-23), and schema format, default cache size, largest root page, text encoding, user version,
 * incremental vacuum, application id and the reserved zeros (44-91).
 *
 * Left out on purpose: the change counter (24-27), page count (28-31), freelist (32-39) and version-valid-for (92-95),
 * which a commit moves; the schema cookie (40-43), which a migration's commit moves; and the library version (96-99),
 * which changes when the first commit after this very upgrade writes page 1 — counting either of those last two would
 * set aside a genuine journal from exactly the commits most worth rolling back.
 */
const SETTLED_HEADER: [number, number][] = [
  [16, 24],
  [44, 92],
];

const settledHeaderMatches = (a: Uint8Array, b: Uint8Array) => SETTLED_HEADER.every(([from, to]) => sameBytes(a.subarray(from, to), b.subarray(from, to)));

/**
 * Whether a journal left in the pool is the database's own, from a commit cut off part way, and so safe — and
 * right — for SQLite to roll back. `db` needs at least the database's first page.
 *
 * SQLite raises the change counter in page 1 on every commit, and a commit's first write of page 1 carries the new
 * value. The journal holds page 1 as it was. So the database's counter is the journal's (page 1 not written yet —
 * and then page 1 is still byte for byte the journal's copy) or the journal's plus one (page 1 written, and its
 * settled header bytes unchanged). Any other counter means the file was replaced after the journal was left: on 3.53
 * any later commit rewrote the journal, so only a Restore can have done it, and rolling the journal back would
 * corrupt the restored file.
 *
 * Kept only when that can be shown. A journal without page 1, of another page size, or with no records is not kept
 * (the copy is kept, nothing is lost), which is what 3.53 did with every journal anyway. `foreign` says which of the
 * ones not kept are certainly another file's.
 */
export function judgeJournal(db: Uint8Array, journal: Uint8Array): JournalVerdict {
  const header = readDbHeader(db);
  if (!header) return { keep: false, foreign: false, reason: 'the database beside it has no readable header' };
  const scan = scanJournal(journal);
  if (!scan?.magicOk) return { keep: false, foreign: false, reason: 'it does not start like a rollback journal' };
  if (scan.pageSize !== header.pageSize) return { keep: false, foreign: true, reason: `its pages are ${scan.pageSize} bytes, the database's ${header.pageSize}` };
  if (!scan.page1) return { keep: false, foreign: false, reason: `it holds no copy of page 1 (${scan.records} records), so it cannot be matched to the database` };
  const was = view(scan.page1).getUint32(24);
  const now = header.changeCounter;
  if (now === was) {
    if (db.length >= header.pageSize && sameBytes(db.subarray(0, header.pageSize), scan.page1)) return { keep: true, foreign: false, reason: `change counter ${now}, page 1 not yet written` };
    return { keep: false, foreign: true, reason: `change counter ${now} matches but page 1 differs` };
  }
  if (now === ((was + 1) >>> 0)) {
    if (settledHeaderMatches(db, scan.page1)) return { keep: true, foreign: false, reason: `change counter ${now}, one past the journal's ${was}` };
    return { keep: false, foreign: true, reason: `change counter ${now} is one past the journal's, but page 1's settled header bytes differ` };
  }
  return { keep: false, foreign: true, reason: `the database's change counter is ${now}, the journal's ${was}: the database was replaced after the journal was left` };
}

/** One line for the failure log: what the database header says. */
export function describeDbHeader(h: DbHeader | null): string {
  if (!h) return 'no database header';
  const beyond = h.headerPagesTrusted && h.headerPages > h.filePages ? ' (header beyond the file)' : '';
  return `page size ${h.pageSize}, ${h.headerPages} pages in the header, ${h.filePages} in the file${beyond}, change counter ${h.changeCounter}`;
}

/** One line for the failure log: what the journal header says. */
export function describeJournalHeader(h: JournalHeader | null): string {
  if (!h) return 'no journal header';
  return `magic ${h.magicOk ? 'ok' : 'wrong'}, ${h.nRec} records, ${h.initialPages} pages at the start, page size ${h.pageSize}`;
}
