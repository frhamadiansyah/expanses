import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecoveryReason } from './open';
import { createWorkerExecutor } from './worker-executor';

/**
 * A worker that answers `snapshot` with "busy" a set number of times before handing the bytes over, and
 * answers every other op at once. Enough of a `Worker` for the executor: a `postMessage` and an
 * `onmessage` it can be given.
 */
function busyWorker(times: number) {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  let asked = 0;
  const worker = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    postMessage(message: { id: number; op: string }) {
      const answer = (reply: Record<string, unknown>) => queueMicrotask(() => worker.onmessage?.({ data: reply } as MessageEvent<unknown>));
      if (message.op !== 'snapshot') return answer({ id: message.id, result: null });
      asked += 1;
      if (asked <= times) return answer({ id: message.id, error: 'busy' });
      return answer({ id: message.id, result: bytes });
    },
  };
  return { worker, bytes, asked: () => asked };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the safety copy the worker may refuse', () => {
  it('waits out a transaction that takes several round trips, rather than giving up after one', async () => {
    /*
     * One `setTimeout(0)` was the old wait. A transaction in this app is `BEGIN IMMEDIATE`, its statements
     * and `COMMIT` — each a separate message to the worker and a separate turn of the event loop — so a
     * single macrotask could not outlast even a short one, and the day's copy was abandoned until the next
     * page load over a write that finished milliseconds later.
     */
    vi.useFakeTimers();
    const { worker, bytes, asked } = busyWorker(4);
    const executor = createWorkerExecutor(worker as unknown as Worker);

    const copy = executor.snapshotBytes();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(Array.from(await copy)).toEqual(Array.from(bytes));
    expect(asked()).toBe(5);
  });

  it('gives up in the end rather than waiting for ever, and says why', async () => {
    vi.useFakeTimers();
    const { worker, asked } = busyWorker(Number.POSITIVE_INFINITY);
    const executor = createWorkerExecutor(worker as unknown as Worker);

    const copy = executor.snapshotBytes();
    const settled = copy.then(
      () => 'kept',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    await vi.advanceTimersByTimeAsync(60_000);

    // The caller is told, and carries on without a copy: a safety net is never a wall.
    expect(await settled).toBe('busy');
    expect(asked()).toBeGreaterThan(1);
  });

  it('never asks twice about anything but a transaction in flight', async () => {
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      calls: 0,
      postMessage(message: { id: number }) {
        worker.calls += 1;
        queueMicrotask(() => worker.onmessage?.({ data: { id: message.id, error: 'disk I/O error' } } as MessageEvent<unknown>));
      },
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);
    await expect(executor.snapshotBytes()).rejects.toThrow(/disk I\/O error/);
    expect(worker.calls).toBe(1);
  });
});

/**
 * A worker that answers every request with `answer`, and hands out its own `onmessage`/`onerror` so a test
 * can play the part of an engine that has stopped being one.
 */
function scriptedWorker(answer: (message: { id: number; op: string }) => Record<string, unknown>) {
  const worker = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    sent: [] as { id: number; op: string }[],
    terminated: 0,
    postMessage(message: { id: number; op: string }) {
      worker.sent.push(message);
      queueMicrotask(() => worker.onmessage?.({ data: answer(message) } as MessageEvent<unknown>));
    },
    terminate() {
      worker.terminated += 1;
    },
  };
  return worker;
}

describe('a failure the session cannot carry on past', () => {
  it('tells the one listener, rejects what was in flight, and never asks the engine anything again', async () => {
    // A worker that answers the first query with a corrupt page and then never answers anything.
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      sent: [] as { id: number; op: string }[],
      postMessage(message: { id: number; op: string }) {
        worker.sent.push(message);
        if (worker.sent.length > 1) return; // the other query is left hanging, as a dead engine leaves it
        queueMicrotask(() =>
          worker.onmessage?.({ data: { id: message.id, error: 'database disk image is malformed', fatal: 'corrupt' } } as MessageEvent<unknown>),
        );
      },
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);
    // Armed, the way `bootstrap` arms it the moment an open succeeds and the app is handed the engine.
    // Before that the opener still owns the engine — see "a strike during the open" below.
    executor.arm();
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));

    const first = executor.query('select 1', [], 'all');
    const alongside = executor.query('select 2', [], 'all');

    await expect(first).rejects.toThrow(/malformed/);
    // The query that was in flight when the engine gave up is rejected too, rather than waiting for ever:
    // a promise nobody will ever settle is the permanent spinner this whole branch exists to abolish.
    await expect(alongside).rejects.toThrow(/malformed/);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ kind: 'corrupt', midSession: true, exportable: true });

    // And nothing else is posted to it: every later call is refused here, on this side of the boundary.
    const sentBefore = worker.sent.length;
    await expect(executor.query('select 3', [], 'all')).rejects.toThrow(/malformed/);
    await expect(executor.execScript('vacuum')).rejects.toThrow(/malformed/);
    expect(worker.sent).toHaveLength(sentBefore);
    // Still only the first one: the failures after it are the same failure arriving through other queries.
    expect(heard).toHaveLength(1);
  });

  it('reads the engine’s own words when the reply carries no tag, for the ops the worker would have tagged', async () => {
    const worker = scriptedWorker((message) => ({ id: message.id, error: 'disk I/O error' }));
    const executor = createWorkerExecutor(worker as unknown as Worker);
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));

    await expect(executor.query('select 1', [], 'all')).rejects.toThrow(/disk I\/O error/);
    expect(heard).toHaveLength(1);
    expect(heard[0]?.kind).toBe('unreadable');
  });

  it('never takes the app away over a safety copy or a refused restore', async () => {
    /*
     * The same disk I/O error, from the ops that already have an answer for it: a copy that could not be
     * taken is a copy that is not taken, and a file the engine refuses leaves the database exactly where
     * it was. Neither is a reason to replace a working app with a recovery screen.
     */
    const worker = scriptedWorker((message) => ({ id: message.id, error: 'disk I/O error' }));
    const executor = createWorkerExecutor(worker as unknown as Worker);
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));

    await expect(executor.snapshotBytes()).rejects.toThrow(/disk I\/O error/);
    await expect(executor.importBytes(new Uint8Array([1, 2, 3]))).rejects.toThrow(/disk I\/O error/);
    expect(heard).toEqual([]);
    // And the engine is still being asked things, because as far as this app is concerned it still works.
    await expect(executor.exportBytes()).rejects.toThrow(/disk I\/O error/);
  });

  it('never takes the app away over the copy on leaving the app, even one refused as malformed', async () => {
    const worker = scriptedWorker((message) => ({ id: message.id, error: 'No copy was taken: the live database did not check out: database disk image is malformed' }));
    const executor = createWorkerExecutor(worker as unknown as Worker);
    executor.arm();
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));

    await expect(executor.checkedSnapshot(3)).rejects.toThrow(/malformed/);
    expect(heard).toEqual([]);
    expect(worker.sent.map((m) => [m.op, (m as { since?: number }).since])).toEqual([['checked-snapshot', 3]]);
  });

  it('leaves an ordinary failure ordinary', async () => {
    const worker = scriptedWorker((message) => ({ id: message.id, error: 'UNIQUE constraint failed: accounts.id' }));
    const executor = createWorkerExecutor(worker as unknown as Worker);
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));

    await expect(executor.query('insert into accounts values (1)', [], 'run')).rejects.toThrow(/UNIQUE/);
    expect(heard).toEqual([]);
    // The next query goes out as usual: one rejected write is not the end of a session.
    await expect(executor.query('select 1', [], 'all')).rejects.toThrow(/UNIQUE/);
    expect(worker.sent).toHaveLength(2);
  });

  /**
   * Spec §5.3's rollback, and the reason the strike is not armed until the open has succeeded.
   *
   * A post-migration `integrity_check` that answers "malformed" is a fatal by every rule in `fatal.ts` —
   * and it is also the one moment the bytes taken before the update have to go back. The worker's `import`
   * op byte-replaces the file and needs no readable database at all, so a strike armed from the first
   * message refused, on this side of the boundary, the one call that could still have saved the user:
   * `rolledBack: false` on a half-updated file with a good copy sitting right there.
   */
  it('lets the opener put the bytes back after a strike, and closes the engine only once the app holds it', async () => {
    const worker = scriptedWorker((message) =>
      message.op === 'query' ? { id: message.id, error: 'database disk image is malformed', fatal: 'corrupt' } : { id: message.id, result: null },
    );
    const executor = createWorkerExecutor(worker as unknown as Worker);

    await expect(executor.query('PRAGMA integrity_check(1)', [], 'get')).rejects.toThrow(/malformed/);

    // The rollback reaches the worker, because `openSafely` still owns every failure until the open returns.
    await expect(executor.importBytes(new Uint8Array([1, 2, 3]))).resolves.toBeUndefined();
    expect(worker.sent.some((message) => message.op === 'import')).toBe(true);

    // And once the app is holding the engine, §3.4 applies and nothing more is posted to it.
    executor.arm();
    const sentBefore = worker.sent.length;
    await expect(executor.query('select 1', [], 'all')).rejects.toThrow(/malformed/);
    await expect(executor.importBytes(new Uint8Array([1, 2, 3]))).rejects.toThrow(/malformed/);
    expect(worker.sent).toHaveLength(sentBefore);
  });

  /**
   * The one path on which the swap itself could damage data. A strike ends with `bootstrap` terminating the
   * worker, and `importDb` is the only op that is rewriting the live slot while it runs — cut off half-way
   * it leaves a torn file and loses the previous bytes the worker was holding for its own rollback.
   */
  it('waits for a restore that is already writing the file before it hands the failure over', async () => {
    vi.useFakeTimers();
    let answer: ((reply: Record<string, unknown>) => void) | undefined;
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      postMessage(message: { id: number; op: string }) {
        // The restore is accepted and left in flight: the worker is inside `importDb`.
        answer = (reply) => worker.onmessage?.({ data: { id: message.id, ...reply } } as MessageEvent<unknown>);
      },
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);
    executor.arm();
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));

    const restore = executor.importBytes(new Uint8Array([1, 2, 3]));
    await vi.advanceTimersByTimeAsync(0);
    worker.onerror?.({ message: 'SQLite worker failed' } as ErrorEvent);
    await vi.advanceTimersByTimeAsync(0);

    // Not yet: terminating here is what leaves a half-written slot behind.
    expect(heard).toEqual([]);
    // The worker finishes putting bytes somewhere — its own `catch` restores the previous ones — and only
    // then is the screen swapped.
    answer?.({ result: null });
    await expect(restore).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(heard).toHaveLength(1);
    expect(heard[0]?.kind).toBe('unreadable');
  });

  it('gives a restore that never answers up rather than leaving the screen as it was', async () => {
    vi.useFakeTimers();
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      postMessage: () => undefined,
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);
    executor.arm();
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));

    const restore = executor.importBytes(new Uint8Array([1, 2, 3]));
    const settled = restore.then(
      () => 'done',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    await vi.advanceTimersByTimeAsync(0);
    worker.onerror?.({ message: 'SQLite worker failed' } as ErrorEvent);

    // The bound: a torn file must not be traded for a screen that never changes.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(heard).toHaveLength(1);
    expect(await settled).toMatch(/SQLite worker failed/);
  });

  /**
   * What the wait defers, and what it must not.
   *
   * It defers the hand-over — when the *screen* swaps — and nothing else. The refusal is not part of it:
   * `fatal` is set synchronously, before `closeDown` is entered, so the gate in `call()` refuses from the
   * first instant rather than from the end of the grace. Tie the gate to `handOverReady` instead and the
   * app spends up to fifteen seconds happily posting queries to a database already known to be corrupt,
   * with every answer coming back through an engine that has given up. The screen may lag the failure; the
   * engine never may.
   */
  it('refuses new work from the instant the database is known to be bad, not from the end of the grace', async () => {
    vi.useFakeTimers();
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      sent: [] as { id: number; op: string }[],
      postMessage(message: { id: number; op: string }) {
        worker.sent.push(message);
        // The restore is accepted and left in flight; every query is answered with the corrupt page.
        if (message.op === 'import') return;
        queueMicrotask(() =>
          worker.onmessage?.({ data: { id: message.id, error: 'database disk image is malformed', fatal: 'corrupt' } } as MessageEvent<unknown>),
        );
      },
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);
    executor.arm();
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));

    // A restore in flight, so the hand-over is deferred for the whole of the grace below.
    const restore = executor.importBytes(new Uint8Array([1, 2, 3]));
    const settled = restore.then(
      () => 'done',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    await vi.advanceTimersByTimeAsync(0);
    await expect(executor.query('select 1', [], 'all')).rejects.toThrow(/malformed/);

    // The screen has not swapped — the restore is still writing — and yet nothing else reaches the engine.
    expect(heard).toEqual([]);
    const sentBefore = worker.sent.length;
    await expect(executor.query('select 2', [], 'all')).rejects.toThrow(/malformed/);
    await expect(executor.execScript('vacuum')).rejects.toThrow(/malformed/);
    expect(worker.sent).toHaveLength(sentBefore);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(heard).toHaveLength(1);
    expect(await settled).toMatch(/malformed/);
  });

  /**
   * The other half of finding A, and the reason `gone` is not the whole answer.
   *
   * `worker.onerror` is a signal the browser has to send. A worker that starts, installs nothing and then
   * simply never answers — a VFS install that hangs rather than rejecting, a message lost between the two
   * sides — raises no event at all, and the open would then wait on it for the life of the tab. The
   * handshake is bounded instead, and the silence is named.
   */
  it('stops waiting on an engine that has never said anything at all, and names the silence', async () => {
    vi.useFakeTimers();
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      posts: 0,
      postMessage() {
        worker.posts += 1;
      },
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));
    const first = executor.query('select 1', [], 'all').then(
      () => 'answered',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );

    // Comfortably past `HANDSHAKE_MS`, whatever it is set to: the assertion is that the silence ends, not
    // where the constant sits this week.
    await vi.advanceTimersByTimeAsync(90_000);

    expect(await first).toMatch(/did not answer/);
    expect(heard).toHaveLength(1);
    expect(heard[0]?.kind).toBe('unreadable');
    // And nothing is posted into the silence afterwards, however long the caller keeps asking.
    await expect(executor.query('select 1', [], 'all')).rejects.toThrow(/did not answer/);
    expect(worker.posts).toBe(1);
  });

  it('judges an engine that has answered once by what it says, never by the clock', async () => {
    vi.useFakeTimers();
    // A migration over a large database is one message with no reply for as long as it takes; a blanket
    // timeout would terminate the worker in the middle of writing it. The handshake stops at the first reply.
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      held: [] as number[],
      postMessage(message: { id: number }) {
        // The first is answered at once; the long write afterwards is left in flight.
        if (message.id === 1) return queueMicrotask(() => worker.onmessage?.({ data: { id: message.id, result: [] } } as MessageEvent<unknown>));
        worker.held.push(message.id);
      },
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));
    await executor.query('select 1', [], 'all');

    const slow = executor.execScript('a migration that takes a while');
    await vi.advanceTimersByTimeAsync(120_000);

    // Two minutes of silence from an engine that has spoken once is a long write, not a dead worker.
    expect(heard).toEqual([]);
    worker.onmessage?.({ data: { id: worker.held[0]!, result: null } } as MessageEvent<unknown>);
    await expect(slow).resolves.toBeUndefined();
  });

  /**
   * Letting go on purpose, which is not a failure and must not be dressed as one.
   *
   * The React error boundary asks for this: the engine never complained, so nothing struck and nothing
   * terminated the worker, and the screen replacing the app needs the slot files free before it can offer
   * to put a copy back. Nothing is diagnosed, nothing is handed to `onFatal`, and nothing more is posted.
   */
  it('closes the engine when the app asks it to, without inventing a failure', async () => {
    const worker = scriptedWorker((message) => ({ id: message.id, result: [] }));
    const executor = createWorkerExecutor(worker as unknown as Worker);
    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));
    await executor.query('select 1', [], 'all');
    const sentBefore = worker.sent.length;

    executor.release();

    // Nothing failed, so nobody is told a screen has to change: the caller has already drawn one.
    expect(heard).toEqual([]);
    await expect(executor.query('select 1', [], 'all')).rejects.toThrow(/let go of the database/);
    // Not armed, and still refused: this is the gate `worker.onerror` uses, and it does not ask about `arm()`.
    await expect(executor.importBytes(new Uint8Array([1, 2, 3]))).rejects.toThrow(/let go of the database/);
    expect(worker.sent).toHaveLength(sentBefore);
    // Safe to call twice: the boundary that asks for this is already handling one crash.
    expect(() => executor.release()).not.toThrow();
  });

  /**
   * Letting go is the other way a session ends, and it ends the same way: `bootstrap` terminates the worker.
   * So it has the same one thing it must not interrupt. `strike()` was taught to wait out a restore already
   * inside `importDb` — cut off there it leaves a torn slot file and throws away the previous bytes the
   * worker is holding for its own rollback — and `release()` had none of that, though `BackupPage` does put
   * an import on this very executor. A safety mechanism must never destroy data on its own, whichever of
   * the two asked for it.
   */
  it('waits for a restore that is already writing the file before it lets the caller terminate', async () => {
    vi.useFakeTimers();
    let answer: ((reply: Record<string, unknown>) => void) | undefined;
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      postMessage(message: { id: number; op: string }) {
        answer = (reply) => worker.onmessage?.({ data: { id: message.id, ...reply } } as MessageEvent<unknown>);
      },
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);

    const restore = executor.importBytes(new Uint8Array([1, 2, 3]));
    await vi.advanceTimersByTimeAsync(0);

    let terminated = 0;
    executor.release(() => {
      terminated += 1;
    });
    await vi.advanceTimersByTimeAsync(0);

    // Not yet: terminating here is what leaves a half-written slot behind.
    expect(terminated).toBe(0);
    // The engine is closed to everything else all the same — nothing new is posted, and the screen that
    // asked for this is already drawn.
    await expect(executor.query('select 1', [], 'all')).rejects.toThrow(/let go of the database/);

    answer?.({ result: null });
    await expect(restore).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(terminated).toBe(1);
  });

  it('gives a restore that never answers up rather than holding the files for ever', async () => {
    vi.useFakeTimers();
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      postMessage: () => undefined,
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);

    const restore = executor.importBytes(new Uint8Array([1, 2, 3]));
    const settled = restore.then(
      () => 'done',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    let terminated = 0;
    executor.release(() => {
      terminated += 1;
    });

    // The bound: a torn file must not be traded for a screen whose buttons can never come true.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(terminated).toBe(1);
    expect(await settled).toMatch(/let go of the database/);
  });

  /**
   * A restore that ends badly has still ended, and the wait is for one that is *writing*.
   *
   * The engine refuses a copy written by a newer build, and OPFS or the pool can refuse one for reasons of
   * their own; each comes back as a rejection, and after it the worker is idle. Cleared only on success,
   * the marker would survive every one of them — and then every later `release()` sits through the full
   * fifteen seconds over nothing, drawing the recovery screen without Restore or Start fresh for a quarter
   * of a minute because the app believes a restore is still running that failed long ago.
   */
  it('lets go at once after a restore the engine refused, rather than waiting on one that has ended', async () => {
    const worker = scriptedWorker((message) => ({ id: message.id, error: 'file is not a database' }));
    const executor = createWorkerExecutor(worker as unknown as Worker);

    await expect(executor.importBytes(new Uint8Array([1, 2, 3]))).rejects.toThrow(/not a database/);

    let terminated = 0;
    executor.release(() => {
      terminated += 1;
    });
    // Synchronously: there is nothing left writing the file to wait for.
    expect(terminated).toBe(1);
  });

  it('tells the caller to terminate at once when nothing is in flight, and again if it is asked twice', async () => {
    const worker = scriptedWorker((message) => ({ id: message.id, result: [] }));
    const executor = createWorkerExecutor(worker as unknown as Worker);
    await executor.query('select 1', [], 'all');

    let terminated = 0;
    const letGo = () => {
      terminated += 1;
    };
    executor.release(letGo);
    // Synchronously, which is what keeps the boundary able to promise Restore and Start fresh.
    expect(terminated).toBe(1);
    executor.release(letGo);
    expect(terminated).toBe(2);
  });

  it('rejects what a screen was still reading rather than leaving it hanging on an engine nobody holds', async () => {
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      postMessage: () => undefined,
    };
    const executor = createWorkerExecutor(worker as unknown as Worker);
    const reading = executor.query('select * from transactions', [], 'all');

    executor.release();

    await expect(reading).rejects.toThrow(/let go of the database/);
  });

  it('counts the engine dying as the same thing, and hands it to a listener that arrives late', async () => {
    const worker = scriptedWorker((message) => ({ id: message.id, result: [] }));
    const executor = createWorkerExecutor(worker as unknown as Worker);
    executor.arm();

    worker.onerror?.({ message: 'SQLite worker failed' } as ErrorEvent);

    const heard: RecoveryReason[] = [];
    executor.onFatal((reason) => heard.push(reason));
    // Registered after the fact and still told: a failure between the open finishing and the app being
    // wired up must not be dropped, or the user is left looking at a screen that cannot load anything.
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ kind: 'unreadable', midSession: true });
    await expect(executor.query('select 1', [], 'all')).rejects.toThrow(/SQLite worker failed/);
  });
});

describe('closing before a reload or a terminate', () => {
  /** A worker that holds every reply until `flush`, so a test can see what is still running when the close is asked. */
  function heldWorker() {
    const posted: { id: number; op: string }[] = [];
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      postMessage(message: { id: number; op: string }) {
        posted.push(message);
      },
    };
    // The worker answers in the order it was asked, as the real one does.
    const flush = () => {
      for (const m of posted.splice(0)) worker.onmessage?.({ data: { id: m.id, result: m.op === 'query' ? [] : null } } as MessageEvent<unknown>);
    };
    return { worker, posted, flush };
  }

  it('waits for the worker to answer the close, which it does after what was posted before it', async () => {
    const { worker, posted, flush } = heldWorker();
    const executor = createWorkerExecutor(worker as unknown as Worker);
    const write = executor.execScript('BEGIN; COMMIT;');
    let closed = false;
    const closing = executor.closeQuietly().then(() => {
      closed = true;
    });
    expect(posted.map((m) => m.op)).toEqual(['script', 'close']);
    await Promise.resolve();
    expect(closed).toBe(false);
    flush();
    await closing;
    await write;
    expect(closed).toBe(true);
  });

  it('is answered even after a release, which rejected what the app was waiting on', async () => {
    const { worker, flush } = heldWorker();
    const executor = createWorkerExecutor(worker as unknown as Worker);
    void executor.execScript('BEGIN; COMMIT;').catch(() => undefined);
    executor.release();
    const closing = executor.closeQuietly();
    flush();
    await expect(closing).resolves.toBeUndefined();
  });

  it('gives up after the grace, and at once on a worker that died', async () => {
    vi.useFakeTimers();
    const { worker } = heldWorker();
    const executor = createWorkerExecutor(worker as unknown as Worker);
    let closed = false;
    void executor.closeQuietly(2_000).then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(closed).toBe(true);
    worker.onerror?.({ message: 'gone' } as ErrorEvent);
    await expect(executor.closeQuietly(60_000)).resolves.toBeUndefined();
  });
});
