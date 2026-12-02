import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type BrowserContext, chromium, expect, type Page, test, webkit } from '@playwright/test';

/*
 * The 2 Dec 2026 root cause, as a regression test: sqlite-wasm's SAH pool must roll back a commit cut off by a kill,
 * a restore must never roll an old journal onto the restored file, and the first start of the fixed build must set
 * aside a journal 3.53 left from before a restore. Invented data only.
 *
 *   npm run e2e:journal            (KILLS=40 by default; JOURNAL_ENGINES=webkit to run one engine)
 */

const KILLS = Number(process.env.KILLS ?? 40);
const ENGINES = { webkit, chromium };
const chosen = (process.env.JOURNAL_ENGINES ?? 'webkit,chromium').split(',') as (keyof typeof ENGINES)[];

type Probe = {
  start(): void;
  kill(): void;
  setup(): Promise<unknown>;
  grow(times: number): Promise<unknown>;
  check(): Promise<{ ok: boolean; first?: string; integrity?: string[]; n?: number; rows?: number; sumOk?: boolean }>;
  hasJournal(): Promise<boolean>;
  journalRecords(): Promise<number>;
  killDuringCommits(afterMs: number, count: number, kind: 'grow' | 'mixed' | 'big'): Promise<void>;
  trim(maxRows: number): Promise<void>;
  closeThenKill(count: number): Promise<void>;
  exportBytes(): Promise<Uint8Array>;
  importBytes(bytes: Uint8Array): Promise<unknown>;
  restoreLike353(bytes: Uint8Array): Promise<void>;
  safetyFiles(): Promise<Record<string, string>>;
  removeSafetyFile(name: string): Promise<void>;
  wipe(): Promise<void>;
  all(sql: string): Promise<unknown[][]>;
};
declare global {
  interface Window {
    probe: Probe;
    kept?: Uint8Array;
  }
}

async function open(engine: keyof typeof ENGINES, baseURL: string): Promise<{ context: BrowserContext; page: Page; done: () => Promise<void> }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `expanses-journal-${engine}-`));
  const context = await ENGINES[engine].launchPersistentContext(dir, { headless: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`[${engine} page] ${e.message}`));
  await page.goto(`${baseURL}/e2e-journal/probe.html`);
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate(() => window.probe.wipe());
  return {
    context,
    page,
    done: async () => {
      await context.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Kills the worker mid-commit until a journal with synced records is left in the pool — a commit cut off after SQLite
 * may have started writing the file — at most `tries` times.
 */
async function cutOffACommit(page: Page, tries = 60): Promise<boolean> {
  for (let i = 0; i < tries; i += 1) {
    await page.evaluate((delay) => window.probe.killDuringCommits(delay, 40, 'big'), 20 + Math.floor(Math.random() * 150));
    if ((await page.evaluate(() => window.probe.journalRecords())) > 0) return true;
    // Started and answering before the next round: the kill's delay must count from the commits, not from a start
    // (which now also reads any journal the last round left, and is slower for it).
    await page.evaluate(async () => {
      window.probe.start();
      await window.probe.all('SELECT 1');
    });
  }
  return false;
}

for (const engine of chosen) {
  test.describe(engine, () => {
    test(`${KILLS} kills part way through commits leave no torn file`, async ({ baseURL }) => {
      const { page, done } = await open(engine, baseURL!);
      try {
        await page.evaluate(async () => {
          window.probe.start();
          await window.probe.setup();
          await window.probe.grow(60);
        });
        const torn: unknown[] = [];
        let journals = 0;
        for (let i = 0; i < KILLS; i += 1) {
          const delay = Math.floor(Math.random() * 300);
          await page.evaluate(({ delay, kind }) => window.probe.killDuringCommits(delay, 300, kind), { delay, kind: (['grow', 'mixed', 'big'] as const)[i % 3]! });
          if (await page.evaluate(() => window.probe.hasJournal())) journals += 1;
          const result = await page.evaluate(async () => {
            window.probe.start();
            const checked = await window.probe.check();
            if (checked.ok) await window.probe.trim(6000);
            return checked;
          });
          if (!result.ok) torn.push({ round: i, delay, ...result });
        }
        console.log(`[${engine}] ${KILLS} kills, ${journals} left a journal behind (a commit cut off), ${torn.length} torn`);
        expect(torn).toEqual([]);
        // The kills did land inside commits, or this test proves nothing.
        expect(journals).toBeGreaterThan(0);
        expect(Object.keys(await page.evaluate(() => window.probe.safetyFiles()))).toContain('journal-check.json');
      } finally {
        await done();
      }
    });

    test('a terminate after the close op finds every queued commit done and no journal left', async ({ baseURL }) => {
      const { page, done } = await open(engine, baseURL!);
      try {
        const before = await page.evaluate(async () => {
          window.probe.start();
          await window.probe.setup();
          const [[n]] = (await window.probe.all('SELECT n FROM meta')) as [[number]];
          await window.probe.closeThenKill(20);
          return n;
        });
        expect(await page.evaluate(() => window.probe.journalRecords())).toBe(-1);
        const after = await page.evaluate(async () => {
          window.probe.start();
          return window.probe.check();
        });
        expect(after).toMatchObject({ ok: true, n: before + 20 });
      } finally {
        await done();
      }
    });

    test('a restore over a journal a cut-off commit left comes out clean', async ({ baseURL }) => {
      const { page, done } = await open(engine, baseURL!);
      try {
        const copyN = await page.evaluate(async () => {
          window.probe.start();
          await window.probe.setup();
          await window.probe.grow(40);
          window.kept = await window.probe.exportBytes();
          const [[n]] = (await window.probe.all('SELECT n FROM meta')) as [[number]];
          await window.probe.grow(80);
          return n;
        });
        expect(await cutOffACommit(page)).toBe(true);
        const after = await page.evaluate(async () => {
          window.probe.start();
          // The app's own import op, first thing on a pool holding a hot journal from a later state.
          await window.probe.importBytes(window.kept!.slice());
          window.probe.kill();
          window.probe.start();
          const checked = await window.probe.check();
          window.probe.kill();
          return checked;
        });
        expect(after).toMatchObject({ ok: true, n: copyN });
        expect(await page.evaluate(() => window.probe.hasJournal())).toBe(false);
      } finally {
        await done();
      }
    });

    test('the first start of the fixed build sets aside a journal 3.53 left from before a restore', async ({ baseURL }) => {
      const { page, done } = await open(engine, baseURL!);
      try {
        const copyN = await page.evaluate(async () => {
          window.probe.start();
          await window.probe.setup();
          await window.probe.grow(40);
          window.kept = await window.probe.exportBytes();
          const [[n]] = (await window.probe.all('SELECT n FROM meta')) as [[number]];
          await window.probe.grow(80);
          return n;
        });
        expect(await cutOffACommit(page)).toBe(true);
        // What the owner's phone holds: 3.53 restored a copy over the file and left the journal where it was, and
        // the fixed build has never started here.
        await page.evaluate(async () => {
          await window.probe.restoreLike353(window.kept!.slice());
          await window.probe.removeSafetyFile('journal-check.json');
          await window.probe.removeSafetyFile('last-failure.json');
        });
        const after = await page.evaluate(async () => {
          window.probe.start();
          return window.probe.check();
        });
        expect(after).toMatchObject({ ok: true, n: copyN });
        const files = await page.evaluate(() => window.probe.safetyFiles());
        expect(Object.keys(files).some((f) => /^journal-set-aside-.*\.sqlite3-journal$/.test(f))).toBe(true);
        expect(JSON.parse(files['journal-check.json']!).outcome).toBe('set-aside');
        expect(JSON.parse(files['last-failure.json']!)[0].kind).toBe('journal-set-aside');
      } finally {
        await done();
      }
    });

    test('the first start of the fixed build keeps the file’s own journal and rolls the cut-off commit back', async ({ baseURL }) => {
      const { page, done } = await open(engine, baseURL!);
      try {
        await page.evaluate(async () => {
          window.probe.start();
          await window.probe.setup();
          await window.probe.grow(40);
        });
        expect(await cutOffACommit(page)).toBe(true);
        await page.evaluate(() => window.probe.removeSafetyFile('journal-check.json'));
        const after = await page.evaluate(async () => {
          window.probe.start();
          return window.probe.check();
        });
        expect(after.ok).toBe(true);
        const files = await page.evaluate(() => window.probe.safetyFiles());
        expect(JSON.parse(files['journal-check.json']!).outcome).toBe('kept');
        expect(Object.keys(files).some((f) => f.startsWith('journal-set-aside-'))).toBe(false);
      } finally {
        await done();
      }
    });
  });
}
