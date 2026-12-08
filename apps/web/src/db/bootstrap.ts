import { CATALOG } from '@expanses/catalog';
import { isoDate } from '@expanses/core';
import {
  activeBookId,
  contextOf,
  createDatabase,
  createWorkspace,
  type Database,
  ensureCategoryKeys,
  ensureDefaultCategorySets,
  fixBillFirstMonthsOnce,
  retireTypedFundMonthlies,
  moveBudgetFundsOnOpen,
  stampSetAsideTicks,
  reserveGoalMonths,
  retireDefaultSetCategories,
  linkFundInstitutionsOnce,
  moveHeldAtToInstitutions,
  pairBeforeAppFees,
  pairPastIncomeTrades,
  inBook,
  listWorkspaces,
  migrate,
  type Migration,
  resendGoalSummaries,
  syncLinkedPrograms,
  type KeyStore,
  upgradeCalculatorGoals,
  type WorkspaceContext,
} from '@expanses/db';
import { upkeepWaitsForPull } from '../lib/goal-upkeep';
import { deviceSyncLog, noteSkippedCopy } from '../sync/sync-log-device';
import { SyncService } from '../sync/sync-service';
import { SelfService } from '../sync/self-service';
import { standbyStep } from '../sync/standby-step';
import { photos } from '../photos/store';
import { hydratePrefs, setPrefDatabase } from '../lib/synced-prefs';
import { type OpenResult, type OpenStage, openSafely, type RecoveryReason, type Safety, say } from './open';
import { buildName, recordNote } from '../features/recovery/failure-record';
import { DATA_CHECK_FILE, runDataCheckOnce, whenQuiet } from './data-check';
import { setEngineCloser } from './engine-close';
import { opfsSnapshots, readSafetyFile, writeSafetyFile } from './snapshots';
import { createWorkerExecutor } from './worker-executor';

/** What the open did to the schema on the way in, and what it chose not to do. Read by the card above the page. */
export interface UpdateOutcome {
  /** Versions applied during this open. Empty on an ordinary launch. */
  applied: number[];
  /** The version the file was at before. 0 means this device had no data: a first run is not an update. */
  from: number;
  /** An update that failed once and is being skipped, or null. Non-null means the app is deliberately behind. */
  blocked: number | null;
}

export interface AppDb {
  database: Database;
  ws: WorkspaceContext;
  workspaceName: string;
  /**
   * The app's sync service (household sharing spec §9.4), readied before the open's first write: a device holding a
   * shared book has its engine — and so its device id, the one seam of §5.1 — before ensureCategoryKeys or anything
   * else can write into that book, and a restored backup is caught (§8.7) before anything syncs (final review, I3).
   */
  sync: SyncService;
  /** Link my devices: the owner's own devices as one group (spec §3.5). Readied before `sync`. */
  self: SelfService;
  /** Where this app's safety copies go. Absent only where a caller opened a database without a store. */
  safety?: Safety;
  /** Absent only where a caller opened a database without going through `openSafely`. */
  update?: UpdateOutcome;
  /**
   * Registers the handler for a failure the *running* app cannot carry on past — spec §3.4.
   *
   * Absent for a database opened without a worker (the Node-backed tests), because there is then no engine
   * that can die underneath the app. Called at most once, with a typed reason; everything after it is
   * rejected rather than left to hang.
   */
  onFatal?: (handler: (reason: RecoveryReason) => void) => void;
  /**
   * Lets go of the engine on purpose, so the files it holds can be written by something else.
   *
   * Absent for a database opened without a worker, and never called on an ordinary path: the app holds its
   * engine for the life of the tab. It exists for the React error boundary, which replaces the whole app
   * with the recovery screen after a render throws — with the worker still alive and still holding a sync
   * access handle on every slot file the SAH pool owns. Restore and Start fresh both write to those files,
   * and both fail with "Access Handles cannot be created" until this is called. Nothing is written and
   * nothing is deleted by it; whatever was still reading is rejected with a sentence saying why.
   *
   * `letGo` says when the engine has really gone, which is the moment the caller may promise the two
   * buttons that write. Synchronous — called before this returns — on every ordinary path. It is deferred
   * only while a restore this app started is still rewriting the live slot, because terminating the worker
   * there would leave a torn file and throw away the bytes it was holding to undo it. Safe to call twice.
   */
  release?: (letGo?: () => void) => void;
}

/**
 * Runs `task` once the app has drawn its first screen: two animation frames, then the next turn, where there are frames
 * at all (a test has none, and gets the next turn).
 */
export function afterFirstPaint(task: () => Promise<void>): void {
  const run = () => setTimeout(() => void task(), 0);
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(run));
  else run();
}

/**
 * A rate or a price moves the amounts a shared goal counts without anyone touching it: its summary is sent again once
 * a day, and only when it changed (shared goals §8.5). Upkeep after the open, never waited for (final review M6): it
 * recomputes every shared goal's figures, which must not hold the first screen. A failure tries again at the next open.
 */
async function resendGoalSummariesDaily(database: Database): Promise<void> {
  try {
    const today = isoDate();
    if (localStorage.getItem('goal.summaries.resent') === today) return;
    await resendGoalSummaries(database, today);
    localStorage.setItem('goal.summaries.resent', today);
  } catch (error) {
    console.warn('Shared goal summaries could not be resent; trying again at the next open', error);
  }
}

export async function openAppDb(
  database: Database,
  migrations?: Migration[],
  options: { keyStore?: KeyStore; afterOpen?: (task: () => Promise<void>) => void } = {},
): Promise<AppDb> {
  // The same list the opener was allowed to run: a blocked update must not be slipped in through the back door.
  await migrate(database, migrations);
  /*
   * Sync gets ready between the migration and the first write (final review, I3): with a shared book here, every
   * change captured from now on carries this device's own id, and a restored backup goes to needs_invite before any
   * of it. Local only — the keys and the database, never the relay — and a failure never stops the app opening; a
   * write into a shared book would then refuse (`localDeviceId`) rather than stamp a stand-in id.
   */
  // Sharing failures are kept on the device (expanses-safety/sync-log.json), outside the database: never synced.
  // Link my devices first (spec §4.2): a copy that just replaced this device's data is made this device's own before
  // anything reads it — household sharing then sees which device keeps shared workspaces in step.
  const self = new SelfService({ database, photos, ...(options.keyStore ? { keyStore: options.keyStore } : {}) });
  await self.prepare().catch((error: unknown) => console.warn('Linking could not finish', error));
  const sync = new SyncService({ database, log: deviceSyncLog(), ...(options.keyStore ? { keyStore: options.keyStore } : {}) });
  // A copy not yet made this device's own runs as nobody: household sharing stays off until an open finishes the link.
  if (self.joinOutcome === 'incomplete') sync.holdOff();
  else await sync.prepare().catch((error: unknown) => console.warn('Sharing could not get ready', error));
  // Link my devices, Drop 5: the owner's devices stand by in shared workspaces, and one takes over if the seat is lost.
  self.connect({ afterRun: (engine) => standbyStep(sync, engine, self.info.name, self.info.name), takeOver: (lost) => sync.takeOver(lost) });
  // The choices kept on the device that also go to the owner's other devices (lib/synced-prefs.ts).
  setPrefDatabase(database);
  await hydratePrefs(database).catch((error: unknown) => console.warn('Choices could not be read across devices', error));
  // `window.__expansesSync` for Safari's Web Inspector (src/sync/sync-console.ts): reads only, loaded aside, off the
  // open. Diagnostic builds only (CICIS_INSPECTABLE=1, capacitor.config.ts); any other build has none of it.
  if (import.meta.env.VITE_INSPECTABLE === '1') {
    void import('../sync/sync-console').then((loaded) => loaded.installSyncConsole(database, sync)).catch(() => undefined);
  }
  let [workspace] = await listWorkspaces(database);
  if (!workspace) {
    await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
    [workspace] = await listWorkspaces(database);
  }
  const ws = contextOf(workspace!);
  // Keys first, so catalogue exclusions map to categories when linked programs re-apply. Upkeep, not the open: a
  // failure here leaves the categories as they were until the next open, and the app opens all the same.
  try {
    await ensureCategoryKeys(database, ws);
  } catch (error) {
    console.warn('Default categories could not be brought up to date; trying again at the next open', error);
  }
  // Then the sets, which a workspace of any age can be missing: they arrive with the feature, not with the workspace.
  // Upkeep too: the sets are given in one transaction, so a failure leaves none half-made and the next open tries again.
  try {
    await ensureDefaultCategorySets(database, ws);
    await retireDefaultSetCategories(database, ws);
    // Funds and bonds held at a bank account from before: those links become names. A link to a broker's cash stays.
    await moveHeldAtToInstitutions(database, ws);
    // Once after 0131: a typed Institution naming exactly one broker's cash is linked to it (owner, 25 Nov 2026).
    await linkFundInstitutionsOnce(database);
  } catch (error) {
    console.warn('Default category sets could not be added; trying again at the next open', error);
  }
  // Goals worked out before stages were kept in today's money are stated again once, in every workspace — a workspace
  // switched to later must not keep its double-inflated figures. One workspace failing stops neither the others nor the app.
  const linked = await upkeepWaitsForPull(database);
  for (const each of await listWorkspaces(database)) {
    try {
      await upgradeCalculatorGoals(database, contextOf(each), isoDate());
    } catch (error) {
      console.warn(`Upgrading worked-out goals in ${each.name} failed`, error);
    }
    // A fee reversed before the app gets its fee row beside it, once (owner, 22 Nov 2026). Asking again makes nothing;
    // a failure leaves the card as it was and the next open tries again.
    try {
      await pairBeforeAppFees(database, contextOf(each), isoDate());
    } catch (error) {
      console.warn(`Adding the fee rows beside fees reversed before the app in ${each.name} failed`, error);
    }
    // A coupon or a dividend dated before its bank's start day keeps the bank still (owner, 8 Dec 2026): one recorded
    // before then gets its balancing pair. Asking again makes nothing; with the owner's devices linked it waits for the
    // first pull instead (App, `whenSynced`), so it pairs what the other devices hold too, under the same ids.
    try {
      if (!linked) await pairPastIncomeTrades(database, contextOf(each));
    } catch (error) {
      console.warn(`Keeping banks still beside coupons from before their start in ${each.name} failed`, error);
    }
    // Once (owner, 26 Nov 2026): an every-few-months bill first owed a year late starts at its next occurrence, and a
    // purchase from before a yearly or every-few-months bill began moves off that bill's first month to its own.
    try {
      await fixBillFirstMonthsOnce(database, contextOf(each), isoDate());
    } catch (error) {
      console.warn(`Putting bills' first months right in ${each.name} failed`, error);
    }
    // A bill's fund is worked out only now (owner, 27 Nov 2026): one that kept a typed Each month goes to the worked-out
    // figure. Asking again changes nothing; a failure leaves the fund as it was and the next open tries again.
    try {
      await retireTypedFundMonthlies(database, contextOf(each), isoDate());
    } catch (error) {
      console.warn(`Working out bills' funds again in ${each.name} failed`, error);
    }
    // A sinking fund is set on a bill only (owner, 4 Dec 2026, 1A/4A): a budget's fund from before moves to its bill, or
    // becomes a goal — nothing lost, its record kept (0149). Asking again changes nothing; with the owner's devices linked
    // it waits for the first pull instead (App, `whenSynced`), as goals' months do. adoptBillFundsOnOpen is retired.
    try {
      if (!linked) await moveBudgetFundsOnOpen(database, contextOf(each), isoDate());
    } catch (error) {
      console.warn(`Moving budgets' sinking funds to their bills in ${each.name} failed`, error);
    }
    // b1 (owner, 5 Dec 2026): each fund's first month that needs a tick, stamped once — next month, so nothing moves the
    // day this version arrives. With the owner's devices linked it waits for the first pull (App, `whenSynced`).
    try {
      if (!linked) await stampSetAsideTicks(database, contextOf(each), isoDate());
    } catch (error) {
      console.warn(`Stamping bills' set-aside months in ${each.name} failed`, error);
    }
    // A goal's Monthly reserves by itself on its day (owner, 28 Nov 2026): the months come since the last open are
    // reserved now, each once (one row a goal-month). With the owner's devices linked it waits for the first pull
    // instead (App, `whenSynced`), so it never reserves on figures the other devices have moved since.
    try {
      if (!linked) await reserveGoalMonths(database, contextOf(each), isoDate());
    } catch (error) {
      console.warn(`Reserving goals' months in ${each.name} failed`, error);
    }
  }
  // Shared goals' daily resend waits for the first screen, and the open does not wait for it.
  (options.afterOpen ?? afterFirstPaint)(() => resendGoalSummariesDaily(database));
  try {
    await syncLinkedPrograms(database, ws, CATALOG, isoDate());
  } catch (error) {
    // A bad bundled entry must not stop the app opening; linked cards keep their current terms until the next open.
    console.warn('Catalogue sync failed', error);
  }
  // The set of books last open, or Personal. Owner-level screens ignore it; book-scoped ones read it.
  const opened = inBook(ws, await activeBookId(database, ws));
  return { database, ws: opened, workspaceName: workspace!.name, sync, self };
}

export function createWorker(): Worker {
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
}

/**
 * The seams the unit test needs. The app never passes either: it starts a real worker and runs the real
 * opener. They exist so that "a failed open releases the worker" can be asserted without OPFS.
 */
export interface BootstrapDeps {
  spawn?: () => Worker;
  open?: typeof openSafely;
}

/**
 * The one entry point the app starts from. Starting the engine is the only step outside `openSafely`,
 * because it is the one failure with nothing to export: there is no database yet to hand back.
 */
export async function bootstrap(onStage: (stage: OpenStage) => void, deps: BootstrapDeps = {}): Promise<OpenResult> {
  const spawn = deps.spawn ?? createWorker;
  const open = deps.open ?? openSafely;
  let worker: Worker;
  let executor: ReturnType<typeof createWorkerExecutor>;
  let database: Database;
  try {
    worker = spawn();
    executor = createWorkerExecutor(worker);
    database = createDatabase(executor);
  } catch (error) {
    return {
      ok: false,
      reason: {
        kind: 'cannot-open',
        headline: 'We could not start the database engine on this device.',
        detail: say(error),
        exportable: false,
      },
    };
  }

  /*
   * Anything but a working app ends with the worker terminated, and this is not tidiness.
   *
   * The SAH pool takes a *sync access handle* on every slot file it owns and holds it for the life of the
   * worker. A worker that is alive but useless — its database corrupt, its migration half-done — still
   * holds them, and OPFS then refuses every write to those files from anywhere else. That is what made
   * "Delete everything on this device" fail with "modifications are not allowed" when it was pressed from
   * `/` rather than from `?recover`, and it would have made Restore fail the same way. Terminating the
   * worker drops the handles, so the fresh worker that the recovery screen borrows can take them.
   *
   * The `finally` is the point: `openSafely` does not only *return* failures. The version read, the
   * future check, the pending list and the post-update check all issue raw queries outside any `try`, so
   * a file that answers one of them with an exception leaves this function by throwing. `main.tsx` then
   * renders the same recovery screen — and its Restore and Start fresh would meet exactly the handles
   * this releases. Released on every exit that is not a working app, thrown or returned.
   */
  /*
   * Every terminate below asks the worker to close first (bounded by CLOSE_GRACE_MS): a worker terminated part way
   * through a commit leaves it half applied until the next open rolls it back. Whatever it was already running was
   * posted before the terminate was decided on, so it is let finish.
   */
  const closeThenTerminate = (then?: () => void) => {
    void executor.closeQuietly().then(() => {
      worker.terminate();
      then?.();
    });
  };
  let result: OpenResult | undefined;
  try {
    result = await open({
      database,
      // A copy skipped for want of room goes into the sync log, where Share › Details shows it.
      snapshots: opfsSnapshots({ onSkipped: noteSkippedCopy }),
      snapshotBytes: () => executor.snapshotBytes(),
      checkedSnapshot: (since) => executor.checkedSnapshot(since),
      onStage,
    });
    if (result.ok) {
      /*
       * The other half of layer 1 (spec §3.4). The app is about to be handed over and used for hours; from
       * here on, the engine reporting a corrupt page or a file that has gone away is not one broken screen
       * but the end of the session — so it has to reach the same recovery screen the open path builds.
       *
       * The worker is terminated first, before the caller is told, for the reason the `finally` below
       * exists: it holds a sync access handle on every slot file the pool owns, and the recovery screen's
       * Restore and Start fresh cannot touch those files until it lets go. Nothing is reloaded — a reload
       * would race the failure and could land back on the same broken query — the screen is simply swapped.
       *
       * The strike is armed *here*, and not when the executor was made. Armed earlier it closes the engine
       * to the opener as well, and the opener is the one caller that still has work to do after a fatal:
       * spec §5.3's rollback puts the pre-update bytes back through the worker's own `import` op, which
       * needs no readable database at all. A post-migration `integrity_check` answering "malformed" is both
       * a fatal and the moment that rollback matters most, and an executor armed from the first message
       * refused it on this side of the boundary — `rolledBack: false` on a half-updated file with a good
       * copy sitting right there. Until this line every failure belongs to `openSafely`, which has a typed
       * answer for each of them; from this line the app is holding the engine, and §3.4 applies.
       */
      executor.arm();
      /*
       * Once per device, long after the first screen and only when the page is in front and idle: the full
       * `integrity_check` that `quick_check` is not (data-check.ts). The answer is a note in the failure log and a
       * line on Settings › Backup; a busy engine is asked again at the next open.
       */
      if (!deps.spawn) {
        whenQuiet(() =>
          runDataCheckOnce({
            run: () => executor.dataCheck(),
            read: () => readSafetyFile(DATA_CHECK_FILE),
            write: (bytes) => writeSafetyFile(DATA_CHECK_FILE, bytes),
            record: recordNote,
            build: buildName,
          }),
        );
      }
      /*
       * The same terminate the strike does, asked for rather than triggered.
       *
       * A render that throws reaches the React error boundary, not `onFatal`: the engine never complained,
       * so nothing strikes and nothing terminates, and the recovery screen the boundary draws would offer
       * Restore and Start fresh over a worker still holding a sync access handle on every slot file. Both
       * would fail with "Access Handles cannot be created", which is precisely what the `locked` screen
       * withholds those two buttons to avoid. So the boundary is given the same way out the strike takes —
       * including the one thing the strike waits for. The terminate is the executor's to schedule: a
       * restore already inside `importDb` is rewriting the live slot, and cutting it off here would leave a
       * torn file and lose the previous bytes the worker holds to put back. Immediate when nothing is in
       * flight, which is every ordinary crash; behind the restore, bounded, when something is.
       */
      result.app.release = (letGo) => {
        executor.release(() => closeThenTerminate(letGo));
      };
      result.app.onFatal = (handler) => executor.onFatal((reason) => closeThenTerminate(() => handler(reason)));
      // The app's own reloads (after a restore, a device link, a retried update) close the engine first too.
      setEngineCloser(() => executor.closeQuietly());
    }
    return result;
  } finally {
    if (!result?.ok) closeThenTerminate();
  }
}
