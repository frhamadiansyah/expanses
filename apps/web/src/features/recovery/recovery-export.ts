import { judgeJournal } from '../../db/journal';

export interface ExportFile {
  bytes: Uint8Array;
  filename: string;
  type?: string;
}

/**
 * What "Download a copy of my data" hands over: the data, and beside it under the matching name the journal of a
 * commit cut off part way — but only when that journal is this data's own (`judgeJournal`). Any SQLite on a computer
 * rolls a journal named that way back onto the file on its first read, so a stale one (left from before a restore, or
 * beside a different slot than the one salvaged) would corrupt the very copy being saved. One that is not this data's
 * is left out and handed back as `leftOut`, for the caller to keep on the device.
 */
export function recoveryExport(db: Uint8Array, journal: Uint8Array | null, filename: string): { files: ExportFile[]; leftOut: Uint8Array | null; reason: string | null } {
  const data: ExportFile = { bytes: db, filename, type: 'application/vnd.sqlite3' };
  if (!journal) return { files: [data], leftOut: null, reason: null };
  const verdict = judgeJournal(db, journal);
  if (verdict.keep) return { files: [data, { bytes: journal, filename: `${filename}-journal` }], leftOut: null, reason: verdict.reason };
  return { files: [data], leftOut: journal, reason: verdict.reason };
}
