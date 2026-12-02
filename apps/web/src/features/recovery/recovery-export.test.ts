import { describe, expect, it } from 'vitest';
import { recoveryExport } from './recovery-export';

/** Invented page 1 and a one-record journal holding page 1 as it was (counter `was`). */
const PAGE = 4096;
function page1(counter: number, pages = 2): Uint8Array {
  const page = new Uint8Array(PAGE).fill(5);
  page.set(new TextEncoder().encode('SQLite format 3\0'), 0);
  const v = new DataView(page.buffer);
  v.setUint16(16, PAGE);
  v.setUint32(24, counter);
  v.setUint32(28, pages);
  v.setUint32(92, counter);
  return page;
}
function journalOf(first: Uint8Array): Uint8Array {
  const out = new Uint8Array(4096 + 4 + PAGE + 4);
  out.set([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7], 0);
  const v = new DataView(out.buffer);
  v.setUint32(8, 1);
  v.setUint32(12, 77);
  v.setUint32(16, 2);
  v.setUint32(20, 4096);
  v.setUint32(24, PAGE);
  v.setUint32(4096, 1);
  out.set(first, 4100);
  let sum = 77;
  for (let i = PAGE - 200; i > 0; i -= 200) sum = (sum + first[i]!) >>> 0;
  v.setUint32(4100 + PAGE, sum);
  return out;
}
const db = (counter: number) => {
  const bytes = new Uint8Array(PAGE * 2);
  bytes.set(page1(counter), 0);
  return bytes;
};

describe('what the recovery screen hands over (I1)', () => {
  it('is the data alone when there is no journal', () => {
    const out = recoveryExport(db(9), null, 'x.sqlite3');
    expect(out.files.map((f) => f.filename)).toEqual(['x.sqlite3']);
    expect(out.leftOut).toBeNull();
  });

  it('pairs the journal with the data only when it is that data’s own', () => {
    const out = recoveryExport(db(10), journalOf(page1(9)), 'x.sqlite3');
    expect(out.files.map((f) => f.filename)).toEqual(['x.sqlite3', 'x.sqlite3-journal']);
    expect(out.leftOut).toBeNull();
  });

  it('leaves out a journal that is not that data’s, which SQLite on a computer would roll onto it', () => {
    const journal = journalOf(page1(500));
    const out = recoveryExport(db(10), journal, 'x.sqlite3');
    expect(out.files.map((f) => f.filename)).toEqual(['x.sqlite3']);
    expect(out.leftOut).toBe(journal);
    expect(out.reason).toContain('change counter');
  });
});
