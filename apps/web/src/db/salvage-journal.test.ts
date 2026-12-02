import { afterEach, describe, expect, it, vi } from 'vitest';
import { salvageJournal } from './salvage';

/** A slot file: the pool's header naming it, then `data` from byte 4096. Invented bytes only. */
function slot(name: string, data: Uint8Array) {
  const bytes = new Uint8Array(4096 + data.length);
  bytes.set(new TextEncoder().encode(name), 0);
  bytes.set(data, 4096);
  const blob = new Blob([bytes]);
  return { kind: 'file' as const, name: Math.random().toString(36).slice(2), getFile: async () => blob };
}
function folder(entries: unknown[]) {
  return {
    kind: 'directory' as const,
    async *values() {
      yield* entries;
    },
  };
}
const onDevice = (slots: unknown[]) =>
  vi.stubGlobal('navigator', {
    storage: { getDirectory: async () => ({ getDirectoryHandle: async () => folder([folder(slots)]) }) },
  });

afterEach(() => vi.unstubAllGlobals());

describe('the journal handed over with the data', () => {
  it('is the bytes after the pool header of the slot named for the journal', async () => {
    const journal = new Uint8Array([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7, 1, 2, 3]);
    onDevice([slot('/expanses.sqlite3', new Uint8Array(512).fill(1)), slot('/expanses.sqlite3-journal', journal), slot('', new Uint8Array(0))]);
    expect(await salvageJournal()).toEqual(journal);
  });

  it('is nothing when no slot holds one, or the slot is empty', async () => {
    onDevice([slot('/expanses.sqlite3', new Uint8Array(512).fill(1)), slot('/expanses.sqlite3-journal', new Uint8Array(0))]);
    expect(await salvageJournal()).toBeNull();
  });
});
