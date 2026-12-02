import { isoDate } from '@expanses/core';
import { LATEST_VERSION } from '@expanses/db';
import { useEffect, useState } from 'react';
import { type FailureEntry, formatFailureLog } from '../../db/failure-log';
import { refusedCopy } from '../../db/newer-database';
import { type ImportMarker, NO_SNAPSHOTS, type RecoveryReason, type SnapshotInfo, type SnapshotStore } from '../../db/open';
import { poolHoldsData, restoreBytes, salvageBytes, salvageJournal } from '../../db/salvage';
import { restoreSnapshot, writeSafetyFile } from '../../db/snapshots';
import { RestoreCancelledError, sharingGate } from '../../db/restore-sharing';
import { saveFiles, savedWhere } from '../../lib/download';
import { holdPhotosOrRefuse } from '../../photos/hold-before-restore';
import { Button, ErrorBox } from '../../ui';
import { copyReasonWords } from '../backup/backupState';
import { disabledWhileBusy, type RecoveryWork } from './busy-controls';
import { formatBytes, formatWhen, INTERRUPTED_RESTORE, recoveryCopy, restoreChoices, workingCopy } from './recovery-copy';
import { readFailureLog, recordOnDevice } from './failure-record';
import { recoveryExport } from './recovery-export';
import { StartFreshDialog } from './StartFreshDialog';

/** Dropping the query and the hash, so "Try again" leaves recovery mode instead of returning to it. */
const reopen = () => {
  window.location.href = window.location.pathname;
};

/**
 * The screen a user sees instead of a white one.
 *
 * It never opens the database. Everything it offers works on the bytes in storage directly — an export
 * reads the file, a restore hands saved bytes back to a fresh engine — so it still works on the device
 * where opening is exactly what breaks. Nothing here removes anything without two deliberate presses.
 */
export function RecoveryScreen({
  reason,
  requested = false,
  snapshots = NO_SNAPSHOTS,
}: {
  reason: RecoveryReason;
  /** True when the user asked for this screen with `?recover`, rather than being sent here by a failure. */
  requested?: boolean;
  snapshots?: SnapshotStore;
}) {
  const [kept, setKept] = useState<SnapshotInfo[]>([]);
  // The note a restore cut off half way left behind, naming the copy of what it was replacing.
  const [marker, setMarker] = useState<ImportMarker | null>(null);
  // What happened, kept on the device: this failure and the four before it, for "Details".
  const [log, setLog] = useState<FailureEntry[]>([]);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  // What is in flight, not merely that something is: which controls stay pressable depends on it, and so
  // does what the screen says it is doing. See `busy-controls.ts`.
  const [busy, setBusy] = useState<RecoveryWork | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [fresh, setFresh] = useState(false);

  useEffect(() => {
    let live = true;
    // Both reads are "what is actually on this device", which is what turns the reassurance in the copy
    // into something the user can see: a size, and the dates of the copies we hold.
    void snapshots
      .list()
      .then((list) => live && setKept([...list].sort((a, b) => b.takenAt.localeCompare(a.takenAt))))
      .catch(() => undefined);
    void snapshots.importMarker?.().then((found) => live && setMarker(found)).catch(() => undefined);
    if (reason.exportable) void salvageBytes().then((found) => live && setBytes(found)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [snapshots, reason.exportable]);

  useEffect(() => {
    let live = true;
    // A screen asked for, or a second tab, is not a failure: the log is shown, not added to.
    const pending = requested || reason.kind === 'locked' ? readFailureLog() : recordOnDevice(reason);
    void pending.then((found) => live && setLog(found)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [reason, requested]);

  const copy = recoveryCopy(reason, { hasSnapshot: kept.length > 0, requested });
  // The one the button promises, and the rest, which the user can go through themselves. A copy taken
  // before a restore is never the first of those, but it is always among the second.
  const { interrupted, lastGood, others } = restoreChoices(kept, marker);
  const canRestore = copy.actions.includes('restore');

  /** Puts `chosen` back, keeping a copy of what is on the device now so this is itself undoable. */
  const putBack = (chosen: SnapshotInfo) =>
    run('restore', 'Restore', async () => {
      // What is on the device now is kept first, so restoring the wrong copy is an undo and
      // not the end of everything entered since that copy was taken. The pictures cannot be copied — they
      // have no second copy anywhere — so they are held out of the app-start sweep's reach instead: the
      // copy being put back may predate them, and to it every one of them would read as an orphan.
      await holdPhotosOrRefuse();
      await restoreSnapshot({
        snapshots,
        file: chosen.file,
        // None found, with something in the VFS's files, is a database here that cannot be read: thrown, so the
        // sharing check says it cannot check rather than taking it for a new phone. Never a gate either way.
        live: async () => {
          const found = bytes ?? (await salvageBytes());
          if (found) return found;
          if (await poolHoldsData()) throw new Error('The data on this device cannot be read.');
          return null;
        },
        source: 'recovery screen',
        restore: restoreBytes,
        // A copy from before a workspace was shared disconnects it: named first, or said that it cannot be checked.
        checkSharing: sharingGate(),
      });
      reopen();
    });

  async function run(work: RecoveryWork, what: string, action: () => Promise<void>) {
    setError(null);
    setNote(null);
    setBusy(work);
    try {
      await action();
    } catch (e) {
      // Called off at the sharing warning: nothing was replaced, and there is nothing to say.
      if (e instanceof RestoreCancelledError) return;
      // A copy written by a newer build is refused by the engine rather than put back; that refusal
      // arrives as a marker, and is the one failure here with words of its own.
      setError(refusedCopy(e, LATEST_VERSION) ?? e);
      console.warn(`${what} failed`, e);
    } finally {
      setBusy(null);
    }
  }

  const onExport = async () => {
    const found = bytes ?? (await salvageBytes());
    if (!found) throw new Error('We could not find the data file on this device. Try again, or reopen Expanses in the browser last used.');
    setBytes(found);
    // A commit cut off part way leaves its journal in the pool: handed over beside the data, under the matching name,
    // so SQLite on a computer can roll it back — only when it is this data's own, as SQLite would roll any journal
    // named that way onto the file (recovery-export.ts). Without one, the one file as before.
    const journal = await salvageJournal().catch(() => null);
    const { files, leftOut } = recoveryExport(found, journal, `expanses-recovery-${isoDate()}.sqlite3`);
    if (leftOut) {
      // Not handed over, and not lost: a copy stays in the safety folder.
      await writeSafetyFile(`journal-left-out-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '')}Z.sqlite3-journal`, leftOut).catch(() => undefined);
    }
    const to = await saveFiles(files);
    if (files.length > 1) setNote(`Saved as two files: the data, and a change that did not finish. ${savedWhere(to)} Keep the two together, with their names as they are.`);
    else if (leftOut) setNote(`Saved. ${savedWhere(to)} A change that did not finish does not match this data, so it was left out; a copy of it stays on this device.`);
    else setNote(`Saved. ${savedWhere(to)} It is all of the data.`);
  };

  return (
    <div className="mx-auto max-w-md p-4">
      <div className="py-6">
        <h1 className="text-xl font-semibold text-balance text-slate-900">{copy.headline}</h1>
        <p className="mt-3 text-subheadline leading-relaxed text-slate-600">{copy.body}</p>
        {bytes && <p className="mt-2 text-subheadline text-slate-500">Data on this device: {formatBytes(bytes.length)}.</p>}
      </div>

      {/* Stacked and 44px tall: on a phone this is the one screen where a missed tap costs the most. */}
      <div className="space-y-2">
        {canRestore && interrupted && (
          <Button variant="primary" className="min-h-11 w-full flex-col gap-0 py-2" disabled={disabledWhileBusy('restore', busy)} onClick={() => void putBack(interrupted)}>
            <span className="block">{INTERRUPTED_RESTORE.title}</span>
            <span className="mt-0.5 block text-footnote font-normal opacity-80">
              Kept {formatWhen(interrupted.takenAt)} · {formatBytes(interrupted.bytes)}
            </span>
          </Button>
        )}
        {canRestore && interrupted && <p className="text-footnote text-slate-500">{INTERRUPTED_RESTORE.note}</p>}
        {canRestore && lastGood && (
          <Button variant={interrupted ? 'secondary' : 'primary'} className="min-h-11 w-full flex-col gap-0 py-2" disabled={disabledWhileBusy('restore', busy)} onClick={() => void putBack(lastGood)}>
            <span className="block">Restore the last good copy</span>
            {/* What is actually being put back, so nobody presses this without knowing what they lose. */}
            <span className="mt-0.5 block text-footnote font-normal opacity-80">
              From {formatWhen(lastGood.takenAt)} · {formatBytes(lastGood.bytes)}
            </span>
          </Button>
        )}
        {copy.actions.includes('export') && (
          <Button variant="secondary" className="min-h-11 w-full" disabled={disabledWhileBusy('export', busy)} onClick={() => run('export', 'Export', onExport)}>
            Download a copy of my data
          </Button>
        )}
        {copy.actions.includes('retry') && (
          <Button variant={copy.actions.includes('restore') ? 'secondary' : 'primary'} className="min-h-11 w-full" disabled={disabledWhileBusy('retry', busy)} onClick={reopen}>
            Try again
          </Button>
        )}
      </div>

      {/*
        What is happening, while it happens. Without it the screen is still and silent through a restore
        that can take tens of seconds, which reads as a second hang — and the buttons greyed out around it
        read as a broken screen rather than a busy one. `role="status"` because it appears under a reader
        that has already moved past the heading. No bar: `askWorker` sends one message and hears one
        answer, so there is no fraction to draw and none is faked. See `workingCopy`.
      */}
      {busy && (
        <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-subheadline" role="status" aria-live="polite">
          <p className="font-medium text-slate-900">{workingCopy(busy).title}</p>
          <p className="mt-0.5 text-slate-600">{workingCopy(busy).body}</p>
        </div>
      )}

      {/*
        Every other copy the device holds, with the date, the size and why it was taken — because the newest
        is not always the one the user wants. Someone who has just put back a copy from last week needs the
        one taken before that restore; someone whose data went wrong this morning needs yesterday's. Shut by
        default, so the screen still has one obvious thing to press.
      */}
      {canRestore && others.length > 0 && (
        <details className="mt-3 rounded-lg bg-slate-50 px-3 py-2">
          <summary className="cursor-pointer py-1 text-subheadline text-slate-700">{lastGood ? 'Choose a different copy' : 'Choose a copy to put back'}</summary>
          <ul className="mt-1 divide-y divide-slate-200">
            {others.map((candidate) => (
              <li key={candidate.file} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block text-subheadline text-slate-900">{formatWhen(candidate.takenAt)}</span>
                  <span className="block text-footnote text-slate-500">
                    {copyReasonWords(candidate.reason)} · {formatBytes(candidate.bytes)}
                  </span>
                </span>
                <Button variant="secondary" className="min-h-11" disabled={disabledWhileBusy('restore', busy)} onClick={() => void putBack(candidate)}>
                  Restore this one
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {note && (
        <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-subheadline text-emerald-800" role="status">
          {note}
        </p>
      )}
      <div className="mt-3">
        <ErrorBox error={error} />
      </div>

      {kept[0] && !canRestore && <p className="mt-3 text-footnote text-slate-500">The last copy we hold was taken on {formatWhen(kept[0].takenAt)}.</p>}

      <details className="mt-6 text-footnote text-slate-500">
        <summary className="cursor-pointer py-2">Details</summary>
        <p className="mt-1 break-words">{reason.kind}</p>
        <p className="mt-1 break-words whitespace-pre-wrap">{reason.detail}</p>
        {log.length > 0 && (
          <>
            <p className="mt-3 font-medium text-slate-600">Recorded on this device</p>
            <pre className="mt-1 font-mono text-smallest break-words whitespace-pre-wrap select-text">{formatFailureLog(log)}</pre>
          </>
        )}
      </details>

      {copy.actions.includes('start-fresh') && (
        <div className="mt-6 border-t border-slate-200 pt-4">
          <Button variant="ghost" onClick={() => setFresh(true)} disabled={disabledWhileBusy('start-fresh', busy)} className="px-0 text-footnote font-normal text-red-700 underline underline-offset-2 hover:bg-transparent">
            Start fresh on this device
          </Button>
        </div>
      )}

      {fresh && (
        <StartFreshDialog sizeOnDevice={bytes?.length ?? null} snapshots={kept} onExport={onExport} onClose={() => setFresh(false)} />
      )}
    </div>
  );
}
