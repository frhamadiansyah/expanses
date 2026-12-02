/*
 * Page-side helper for journal.spec.ts: the app's own database worker (src/db/worker.ts), one at a time, cut off with
 * terminate() the way iOS or the app's own reload cuts it off. Invented rows only.
 */
const POOL = '.expanses';
const SAFETY = 'expanses-safety';
const DATA_OFFSET = 4096;

type Reply = { id: number; result?: unknown; error?: string };

let worker: Worker | null = null;
let next = 0;
const waiters = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function start() {
  worker = new Worker(new URL('../src/db/worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const w = waiters.get(data.id);
    if (!w) return;
    waiters.delete(data.id);
    if (data.error !== undefined) w.reject(new Error(data.error));
    else w.resolve(data.result);
  };
}

function send(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<unknown> {
  const id = ++next;
  return new Promise((resolve, reject) => {
    waiters.set(id, { resolve, reject });
    worker!.postMessage({ ...message, id }, transfer);
  });
}

const all = (sql: string) => send({ op: 'query', sql, params: [], method: 'all' }) as Promise<unknown[][]>;
const script = (sql: string) => send({ op: 'script', sql });

function kill() {
  worker?.terminate();
  worker = null;
  for (const w of waiters.values()) w.reject(new Error('killed'));
  waiters.clear();
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function* filesUnder(dir: FileSystemDirectoryHandle): AsyncGenerator<FileSystemFileHandle> {
  for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (h.kind === 'file') yield h as FileSystemFileHandle;
    else yield* filesUnder(h as FileSystemDirectoryHandle);
  }
}

/**
 * Waits until no worker holds the pool's files: a sync access handle can be taken on every one of them. Reading is no
 * test of that in Chromium, which lets a file be read under another context's handle.
 */
async function released(): Promise<void> {
  const code = `onmessage = async () => {
    const root = await navigator.storage.getDirectory();
    const walk = async (dir) => {
      for await (const h of dir.values()) {
        if (h.kind === 'directory') await walk(h);
        else (await h.createSyncAccessHandle()).close();
      }
    };
    try {
      const dir = await root.getDirectoryHandle('${POOL}').catch(() => null);
      if (dir) await walk(dir);
      postMessage('ok');
    } catch (e) { postMessage(String(e)); }
  };`;
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  for (let tries = 0; tries < 200; tries += 1) {
    const helper = new Worker(url);
    const answer = await new Promise<string>((resolve) => {
      helper.onmessage = ({ data }) => resolve(String(data));
      helper.postMessage(null);
    });
    helper.terminate();
    if (answer === 'ok') return;
    await pause(50);
  }
  throw new Error('the pool files were never let go');
}

/**
 * Every slot with the name the pool keeps in its header, read with no worker holding it (retried while one lets go).
 *
 * Every file is read, not only the one wanted: `terminate()` is not instant (Chromium lets a worker in the middle of a
 * long call run on for a moment), and a worker still running holds every slot. Once all of them read, it is gone, and
 * what the pool holds is what the next start will find.
 */
async function slots(): Promise<{ name: string; bytes: number; records: number }[]> {
  await released();
  for (let tries = 0; ; tries += 1) {
    try {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(POOL).catch(() => null);
      if (!dir) return [];
      const out: { name: string; bytes: number; records: number }[] = [];
      for await (const handle of filesUnder(dir)) {
        const file = await handle.getFile();
        const head = new Uint8Array(await file.slice(0, DATA_OFFSET + 28).arrayBuffer());
        const end = head.indexOf(0);
        const records = head.length >= DATA_OFFSET + 28 ? new DataView(head.buffer).getUint32(DATA_OFFSET + 8) : -1;
        out.push({ name: new TextDecoder().decode(head.subarray(0, end < 0 ? 512 : end)), bytes: file.size, records });
      }
      return out;
    } catch (error) {
      if (tries > 200) throw error;
      await pause(50);
    }
  }
}

/** Whether a journal with something in it sits in the pool. */
async function hasJournal(): Promise<boolean> {
  return (await slots()).some((s) => s.name === '/expanses.sqlite3-journal' && s.bytes > DATA_OFFSET);
}

/** `work`, tried again while a worker that was just cut off still holds the files (OPFS lets go a moment later). */
async function retrying<T>(work: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    try {
      return await work();
    } catch (error) {
      if (tries > 60) throw error;
      await pause(50);
    }
  }
}

/** The record count in the journal's header (-1 with no journal): more than 0 once SQLite has synced records. */
async function journalRecords(): Promise<number> {
  const journal = (await slots()).find((s) => s.name === '/expanses.sqlite3-journal' && s.bytes > DATA_OFFSET);
  return journal ? journal.records : -1;
}

/**
 * What sqlite-wasm 3.53's importDb did, done by hand with no worker running: the restored bytes written over the
 * database slot after the pool header, the journal slot left exactly as it is.
 */
const restoreLike353 = async (bytes: Uint8Array) => {
  await released();
  return retrying(() => restoreLike353Once(bytes));
};
async function restoreLike353Once(bytes: Uint8Array): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(POOL);
  for await (const handle of filesUnder(dir)) {
    const file = await handle.getFile();
    const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
    const end = head.indexOf(0);
    if (new TextDecoder().decode(head.subarray(0, end)) !== '/expanses.sqlite3') continue;
    // A sync access handle, in a worker of its own: the same write importDb made.
    const code = `onmessage = async ({ data }) => {
      try {
        const root = await navigator.storage.getDirectory();
        let dir = root;
        for (const part of data.path.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
        const access = await (await dir.getFileHandle(data.path[data.path.length - 1])).createSyncAccessHandle();
        access.write(data.bytes, { at: ${DATA_OFFSET} });
        access.truncate(${DATA_OFFSET} + data.bytes.length);
        access.flush();
        access.close();
        postMessage('ok');
      } catch (e) { postMessage(String(e)); }
    };`;
    const path = (await root.resolve(handle)) ?? [];
    const writer = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const answer = await new Promise<string>((resolve) => {
      writer.onmessage = ({ data }) => resolve(String(data));
      writer.postMessage({ path, bytes });
    });
    writer.terminate();
    if (answer !== 'ok') throw new Error(answer);
    return;
  }
  throw new Error('no database slot');
}

async function safetyFiles(): Promise<Record<string, string>> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(SAFETY).catch(() => null);
  if (!dir) return {};
  const out: Record<string, string> = {};
  for await (const handle of filesUnder(dir)) {
    const file = await handle.getFile();
    out[handle.name] = handle.name.endsWith('.json') ? await file.text() : `${file.size} bytes`;
  }
  return out;
}

async function removeSafetyFile(name: string): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(SAFETY).catch(() => null);
  await dir?.removeEntry(name).catch(() => undefined);
}

async function wipe(): Promise<void> {
  const root = await navigator.storage.getDirectory();
  for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true });
}

/** The invented ledger: a counter row and batches of 8 rows, one batch per commit, with an index on the payload. */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY);
  INSERT OR IGNORE INTO schema_migrations VALUES (1);
  CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY, n INTEGER NOT NULL, added INTEGER NOT NULL, deleted INTEGER NOT NULL);
  INSERT OR IGNORE INTO meta VALUES (1, 0, 0, 0);
  CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, batch INTEGER NOT NULL, v TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS t_v ON t(v);
  CREATE INDEX IF NOT EXISTS t_batch ON t(batch);
`;
const EIGHT = `(SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8)`;
const GROW = `BEGIN; INSERT INTO t(batch, v) SELECT (SELECT n FROM meta) + 1, hex(randomblob(120)) FROM ${EIGHT}; UPDATE meta SET n = n + 1, added = added + 8; COMMIT;`;
/** One commit of 512 rows: many pages, so a cut-off lands inside it more often (Chromium lets a short one finish). */
const BIG = `BEGIN; INSERT INTO t(batch, v) SELECT (SELECT n FROM meta) + 1, hex(randomblob(120)) FROM ${EIGHT} a, ${EIGHT} b, ${EIGHT} c; UPDATE meta SET n = n + 1, added = added + 512; COMMIT;`;
const TOUCH = `BEGIN; UPDATE t SET v = hex(randomblob(120)) WHERE id % 17 = abs(random()) % 17; COMMIT;`;

/** integrity_check, the first read and the ledger's own sum, or the error the first read gave. */
async function check(): Promise<{ ok: boolean; first?: string; integrity?: string[]; n?: number; rows?: number; sumOk?: boolean }> {
  try {
    await all('SELECT count(*) FROM sqlite_master');
  } catch (error) {
    return { ok: false, first: String(error) };
  }
  const integrity = (await all('PRAGMA integrity_check')).map((r) => String(r[0]));
  const [[n, added, deleted]] = (await all('SELECT n, added, deleted FROM meta')) as [[number, number, number]];
  const [[rows]] = (await all('SELECT count(*) FROM t')) as [[number]];
  const sumOk = rows === added - deleted;
  return { ok: integrity.length === 1 && integrity[0] === 'ok' && sumOk, integrity, n, rows, sumOk };
}

/** Queues `count` commits (growing, mixed with touching, or big) and cuts the worker off `afterMs` later. */
async function killDuringCommits(afterMs: number, count: number, kind: 'grow' | 'mixed' | 'big'): Promise<void> {
  const sql = (i: number) => (kind === 'big' ? BIG : kind === 'grow' || i % 3 ? GROW : TOUCH);
  for (let i = 0; i < count; i += 1) void script(sql(i)).catch(() => undefined);
  await pause(afterMs);
  kill();
}

/** Queues `count` big commits, then the close the app now sends before a reload or a terminate, then terminates. */
async function closeThenKill(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) void script(BIG).catch(() => undefined);
  await send({ op: 'close' });
  kill();
}

/** Keeps the file from growing for ever across rounds: one commit, never cut off. */
async function trim(maxRows: number): Promise<void> {
  const [[rows]] = (await all('SELECT count(*) FROM t')) as [[number]];
  if (rows > maxRows) await script(`BEGIN; DELETE FROM t WHERE id <= (SELECT max(id) FROM t) - ${Math.floor(maxRows / 2)}; UPDATE meta SET deleted = deleted + changes(); COMMIT;`);
}

const probe = {
  start,
  kill,
  send,
  all,
  script,
  check,
  slots,
  hasJournal,
  journalRecords,
  restoreLike353,
  safetyFiles,
  removeSafetyFile,
  wipe,
  killDuringCommits,
  closeThenKill,
  trim,
  setup: () => script(SCHEMA),
  grow: (times: number) => script(Array.from({ length: times }, () => GROW).join('\n')),
  exportBytes: () => send({ op: 'export' }) as Promise<Uint8Array>,
  importBytes: (bytes: Uint8Array) => send({ op: 'import', bytes, latestVersion: 1 }),
};

(window as unknown as { probe: typeof probe }).probe = probe;
document.body.dataset.ready = '1';
