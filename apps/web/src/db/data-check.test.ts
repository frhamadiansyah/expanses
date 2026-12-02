import { describe, expect, it } from 'vitest';
import { dataCheckLine, type DataCheckDeps, parseDataCheck, runDataCheckOnce } from './data-check';
import type { FailureEntry } from './failure-log';

function deps(run: DataCheckDeps['run'], stored: Uint8Array | null = null) {
  const files: { saved: Uint8Array | null } = { saved: stored };
  const log: FailureEntry[] = [];
  const d: DataCheckDeps = {
    run,
    read: async () => files.saved,
    write: async (bytes) => {
      files.saved = bytes;
    },
    record: async (entry) => void log.push(entry),
    build: async () => '0.5.18 (242)',
    now: () => new Date('2026-12-02T10:00:00.000Z'),
  };
  return { d, files, log };
}

describe('the one full data check', () => {
  it('records a clean answer once, and never runs again on the device', async () => {
    let runs = 0;
    const { d, files, log } = deps(async () => {
      runs += 1;
      return { ok: true, lines: ['ok'] };
    });
    const first = await runDataCheckOnce(d);
    expect(first).toEqual({ at: '2026-12-02T10:00:00.000Z', ok: true, lines: ['ok'], build: '0.5.18 (242)' });
    expect(parseDataCheck(files.saved)).toEqual(first);
    expect(log.map((e) => [e.kind, e.detail])).toEqual([['data-check', 'Full data check (integrity_check): no problems found.']]);
    expect(await runDataCheckOnce(d)).toBeNull();
    expect(runs).toBe(1);
  });

  it('records the problems SQLite names', async () => {
    const { d, log } = deps(async () => ({ ok: false, lines: ['row 12 missing from index idx_tx_date', 'wrong # of entries in index idx_tx_date'] }));
    const record = await runDataCheckOnce(d);
    expect(record?.ok).toBe(false);
    expect(log[0]!.detail).toContain('row 12 missing from index idx_tx_date');
  });

  it('takes a file SQLite cannot read as the answer, but tries again later when the engine was only busy', async () => {
    const damaged = deps(async () => Promise.reject(new Error('SQLITE_CORRUPT: database disk image is malformed')));
    expect((await runDataCheckOnce(damaged.d))?.lines).toEqual(['SQLITE_CORRUPT: database disk image is malformed']);
    const busy = deps(async () => Promise.reject(new Error('busy')));
    expect(await runDataCheckOnce(busy.d)).toBeNull();
    expect(busy.files.saved).toBeNull();
  });

  it('says it in one plain line', () => {
    const date = () => '2 Dec 2026';
    expect(dataCheckLine(null, date)).toBeNull();
    expect(dataCheckLine({ at: 'x', ok: true, lines: ['ok'], build: null }, date)).toBe('Data check: no problems found · 2 Dec 2026');
    expect(dataCheckLine({ at: 'x', ok: false, lines: ['bad'], build: null }, date)).toBe('Data check: problems found · 2 Dec 2026 · see Details');
    expect(dataCheckLine({ at: 'x', ok: false, lines: ['bad'], build: null }, date)).not.toMatch(/\byou/i);
  });
});
