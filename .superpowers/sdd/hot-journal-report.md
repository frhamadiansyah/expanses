# Hot-journal fix: sqlite-wasm 3.54.1 + journal handling (2 Dec 2026)

Branch `fix/sqlite-hot-journal` (worktree `.worktrees/hot-journal`), from main `3a63e7dd`. Not merged, not pushed.
Root cause: `.worktrees/corrupt-probe/.superpowers/sdd/corrupt-dec2-report.md`. Invented data only; none of the
owner's files were opened.

## Commits

| commit | what |
|---|---|
| `c5efe2a2` | `@sqlite.org/sqlite-wasm` pinned to exactly `3.54.1-build1` (apps/web/package.json + lockfile). Install options gain `preserveOnInitFailure: true`. |
| `b5cb510c` | `import` op: one read first, unlink `-journal` before each `importDb`. One-time start-up journal check (`journal.ts`, `journal-check.ts`). Failure-log slot survey names each slot and reads its db / journal header. |
| `17e97dcf` | Recovery "Download a copy of my data" also hands over `<name>.sqlite3-journal` when a journal slot exists. |
| `59897102` | One full `integrity_check` per device, at idle, recorded and shown on Settings › Backup. |
| `0fec19c2` | `npm run e2e:journal`: the probe as a Playwright regression (WebKit + Chromium). |
| `9374460a` | Hardening a: `close` op before every app-initiated reload / terminate. |
| `a8dacf08` | Hardening b: background copy holds the db once (transfer on the fallback writer, size+header read-back). |

## 1. Upgrade (c5efe2a2)

- Only one place pins it: `apps/web/package.json` (was `^3.53.4-build1`, now exact `3.54.1-build1`) and
  `package-lock.json`. There is no copy step: Vite bundles `sqlite3.wasm` from `node_modules` into `dist/assets`, and
  `cap sync` copies `dist` (the iOS `public` folder is not in git). `optimizeDeps.exclude` is unchanged.
- 3.54.1's sahpool: `xCheckReservedLock` answers from a real in-process lock table (`hasReservedLock`),
  `importDb` now truncates the slot and checks the header with `affirmIsDb`, `acquireAccessHandles` uses
  `allSettled` (waits for every acquisition, then releases all on failure), `reduceCapacity` validates `n`.
- Install-failure guard re-verified: 3.54.1 still calls `thePool.removeVfs()` on a failed install **unless** the new
  `preserveOnInitFailure` option is set, in which case it only unregisters and releases handles. The app now passes
  `preserveOnInitFailure: true`, and `guardPoolFolders` (removeEntry refusal for `.expanses` / `.opaque`) stays as a
  second line — `removeVfs()` still removes through `FileSystemDirectoryHandle.prototype.removeEntry`, which the guard
  patches. `forceReinitIfPreviouslyFailed` behaves as before (still missing from the typings, still honoured).
- Slot file format unchanged between 3.53.4 and 3.54.1 (same header size, path field, flags, digest V2, `.opaque`).

## 2. Restore / put-back (b5cb510c)

`worker.ts` `import`: `SELECT count(*) FROM sqlite_master` first (error ignored) so a hot journal is rolled back and
`previous` is whole; after `db.close()`, `pool.unlink('/expanses.sqlite3-journal')` before the restore's `importDb`
and again before the put-back of `previous`.

## 3. One-time start-up check (b5cb510c)

`journal.ts` (pure parsing + decision), `journal-check.ts` (flow, deps injected), called in `worker.ts` right after the
pool installs and before `new OpfsSAHPoolDb` — so SQLite has not seen the file yet.

Rule (from the file format; `inspect.mjs` agrees): SQLite raises the change counter (offset 24) on every commit, and a
commit's first write of page 1 carries counter + 1. The journal holds page 1 as it was. So the journal is this file's
only if **page size matches**, **page 1 is in the journal (valid checksum)**, and the db's counter is either
- equal to the journal's page-1 counter **and** db page 1 is byte-identical to the journal's copy (page 1 not yet
  written), or
- the journal's + 1 (mod 2^32) (page 1 written).

Everything else is set aside: copied to `expanses-safety/journal-set-aside-<UTC stamp>Z.sqlite3-journal` (never pruned:
not a snapshot name), then unlinked. If the copy cannot be written it is still unlinked (rolled back onto this file it
would corrupt it) and the log says "NOT kept". A journal without page 1 (a cache-spill journal can lack it), with no
records, or without the magic is set aside too — that is what 3.53 effectively did with every journal.

Why the counter rule is sound on 3.53 devices: any write transaction on 3.53 reused the journal slot and deleted it at
commit, so a journal can only survive alongside a *different* file if a Restore (importDb) or nothing at all happened
since. A restored copy has an unrelated counter.

Once per device: marker `expanses-safety/journal-check.json` (`{at, outcome, reason}`). Must be once — on the fixed
build a journal left by a kill is genuine, and a spill journal without page 1 would wrongly be set aside if this ran
every start. No marker when the journal could not be read (next start looks again). Cheap: `getFileNames()` only,
unless a journal exists. Every kept / set-aside decision is appended to `last-failure.json` (kinds `journal-kept` /
`journal-set-aside`, with both headers), so it shows in "Recorded on this device".

Owner's phone: the 2 Dec restore left the 27-record journal from before the restore (if no commit has happened since —
any commit on 3.53 would already have removed it). Its page-1 counter belongs to the torn file's lineage, the
restored copy's counter is older → set aside, copied to the safety folder, restored file untouched. Covered by the e2e
case "sets aside a journal 3.53 left from before a restore".

Unit tests: `src/db/journal.test.ts` (17 cases, invented headers: equal/+1/wrap, page-1 differs, older/newer counter,
page-size mismatch, no page 1, no records, bad magic, bad checksum, multi-segment, the flow with fake deps incl.
idempotence and copy failure, `SAFETY_FOLDER === SAFETY_DIR`, slot survey lines).

## 4. Recovery export + failure log (b5cb510c, 17e97dcf)

- `salvageJournal()` (salvage.ts) finds the slot whose pool header names `/expanses.sqlite3-journal` and returns the
  bytes after the 4096-byte pool header. The recovery screen's Download hands over both files under matching names
  (`expanses-recovery-<date>.sqlite3` + `…sqlite3-journal`): one share sheet with two files on iOS (`shareFiles` in
  native/backup.ts), two downloads in a browser. With no journal, exactly the old single-file path (`saveBytes`).
  Note text: "Saved as two files: the data, and a change that did not finish. … Keep the two together, with their
  names as they are."
- `surveySlots` now reads the pool header + 100 bytes per slot: slot name, and the db header (page size, header pages,
  file pages, "header beyond the file", change counter) or the journal header (magic ok, nRec, initial pages, page
  size). Recorded for every failure entry (corrupt included).

## 5. Full integrity check once per device (59897102)

Worker op `integrity-check` (`PRAGMA integrity_check(100)`, between transactions, never tagged fatal) →
`executor.dataCheck()` → `runDataCheckOnce` (data-check.ts), scheduled by `bootstrap` after a successful open: 60 s,
then page visible, then `requestIdleCallback`. Result in `expanses-safety/data-check.json` and the failure log
(`data-check`). Settings › Backup shows one footnote line: "Data check: no problems found · 2 Dec 2026" or
"Data check: problems found · 2 Dec 2026 · see Details" with a Details disclosure listing SQLite's lines. A busy or
closing engine is asked again next open; SQLite's "malformed/corrupt" is recorded as the answer. No dialog, no repair.

## 6. Hardening

a. (9374460a) Worker op `close`: answered after everything posted before it, closes the db, drops everything after.
   `executor.closeQuietly(ms = 2000)` (outside the strike/release gates; immediate for a dead worker).
   `reloadAfterClosing()` (db/engine-close.ts) replaces `location.reload()` in BackupPage (restore),
   JoinLinkSheet (device link), AfterUpdateCard (retry update). `bootstrap` closes before every terminate (release,
   strike, failed open). `salvage.ts askWorker` was left alone: it terminates only after its one op answered.
   Release/strike terminate is now async (≤ 2 s); bootstrap tests updated, new executor tests, new e2e case.
b. (a8dacf08) Background copy: the store's read-back was only ever compared on size + header, so it now probes size
   + first 32 bytes instead of reading the whole file (same refusals: wrong size, too short, no magic, shorter than its
   header — all existing snapshot tests pass). The background copy passes `{ consume: true }`; on the
   sync-access-handle fallback writer (no `createWritable`) its bytes are transferred instead of structured-copied.
   Every other caller still copies.
c. **Not done — follow-up.** `beginBackgroundTask` on `didEnterBackground`: a local Capacitor plugin is easy to add
   (pattern: `AppViewController.registerPluginInstance`, four pbxproj entries), but (1) whether a UIKit background task
   in the app process keeps WebKit's separate WebContent process (where the worker runs) from being suspended is not
   something I could verify here — WebKit throttles that process on its own assertions; (2) it cannot be tested
   without a device and an archive. Proposed shape: `BackgroundTime` plugin, begin on
   `didEnterBackgroundNotification`, end on `willEnterForeground`, on the expiration handler, or when JS calls
   `idle()` after the background copy and `flushRecords` settle; verify on device with a long commit loop + Home.

## Tests

- Unit: apps/web `npx vitest run` — see the summary line below. packages/db, packages/core — see below.
- `npm run e2e:journal` (KILLS=40, both engines): see below. Proof the suite bites: on 3.53.4 the kill test failed
  52/60 torn (WebKit); with the import and start-up fixes disabled the restore case fails ("That copy did not check
  out") and the stale-journal case fails (SQLITE_CORRUPT).
- E2E (main config, `E2E_PORT=5297 E2E_RELAY_PORT=8897 --workers=1`): see below.

### Results

- apps/web vitest: 378 files, 4013 tests, all pass. One run while another session's e2e was loading the machine had 8 timeouts; the rerun passed everything. `tsc` clean.
- packages/core vitest: 167 files, 2363 tests, all pass. packages/db vitest: 9 failures, all outside this branch
  (`git diff 3a63e7dd -- packages` is empty): the known database / income-categories / self-link ones, plus
  `budget-funds.test.ts` "marks money in the account on the 1st…", which looks date-dependent (run on 2 Dec).
- `npm run e2e:journal` (KILLS=40): **10/10 passed** on WebKit and Chromium. 40 kills each: WebKit left 32 cut-off journals, Chromium 29, **0 torn** on either. The close-op, restore-over-journal, stale-3.53-journal and own-journal cases all passed. Run time 2.9 min
- Main e2e (`E2E_PORT=5297 E2E_RELAY_PORT=8897 --workers=1`; recovery, recovery-diagnostics, phone-recovery, backup,
  background-copy, safety-copy-fallback, newer-database, icloud-welcome, backup-reminders, phone-backup-reminders,
  critical-path, add-transaction, sharing on both projects, workspaces, photos): **106 passed, 3 failed, 2 flaky.**
  - Failed: add-transaction 615 and 789 (known pre-existing), and recovery.spec.ts:468 "a database that goes wrong
    while the app is open…". That last one is **pre-existing too**: it fails the same way with main's own source
    (3a63e7dd) on sqlite-wasm 3.53.4. The app reaches the corrupt recovery screen on /backup before the test clicks
    Transactions. It is not in the brief's known-failure list, so it needs its own look.
  - Flaky (passed on retry): sharing.spec.ts:1441 on chromium and phone (totals briefly unequal while syncing).

## Version gate / Mac / older builds

- No migration, no schema change: no version-gate bump is needed. The Mac app has the same bug (same web code,
  same pool) and should get a build from this branch at the same version as iOS (memory: gated iOS ↔ Mac); nothing
  here blocks a Mac build that is behind, since each device has its own OPFS.
- An older build (3.53.4) opening a database 3.54.1 touched: safe in format terms — SQLite 3.54 writes the same file
  format (rollback journal, write/read version 1, page size unchanged), and the SAH pool slot format (header layout,
  digest V2, `.opaque`) is byte-identical between the two. The older build only brings back the old bug: a journal
  left by a kill is ignored (torn reads) and its next commit overwrites it. One sharp edge: fixed build → older build
  → Restore → fixed build again would skip the start-up check (marker already present) and could roll a stale journal
  onto the restored file. Avoid downgrades on a device; if one is needed, delete `journal-check.json` from the safety
  folder via a diagnostic build, or bump the marker name.
- Data-check and journal-check markers live in `expanses-safety/` and go with Start fresh (`wipeEverything`).

## Open items

1. Device smoke on iPhone (TestFlight) and Mac: open, kill from the app switcher during capture/sync, reopen;
   Settings › Backup shows the data-check line after a minute.
2. 6c `beginBackgroundTask` (above).
3. The set-aside journal sits in `expanses-safety/` with no UI to take it out; for the owner's offline recovery of the
   17 h it belongs with the torn file from the before-restore copy. A "Download" for it (or including set-aside
   journals in the recovery export) is a small follow-up.
4. The data check records "problems found" but nothing offers a repair; a guided "restore the last good copy" or a
   `VACUUM INTO` rebuild would be the next step if devices report problems.

## Review fixes (after the first report)

| commit | item | what |
|---|---|---|
| `7ec4ecd5` | M2 | One past the counter is kept only if page 1's settled header bytes match the journal's copy: 16-23 and 44-91. The schema cookie (40-43) and the library version (96-99) are left out on purpose: a migration's commit moves the first, the first commit after this upgrade moves the second, and counting them would set aside genuine journals from exactly those commits. The verdict gains `foreign` (definitely another file's). |
| `b4c8acab` | I4 | Every start after the once-per-device check (only when a journal exists): set aside a journal that is definitely foreign (page sizes differ; page 1 present and counter neither equal nor one past; counter equal with page 1 changed; settled bytes differ). One with no page 1, no magic, or no db header is left to SQLite. The first-start rule is unchanged. Closes the downgrade gap. |
| `41b722c0` | M3 | `checkLeftJournalSafely` catches anything thrown inside the look and logs it as `journal-check`; the worker wraps the step in its own try/catch. Nothing there can block the open. |
| `c66cad57` | I3 | `trackStarts`: the close op waits only for the start a request made (null if it failed or none was made) and never calls `engine()` itself. |
| `7471cc1e` | I2 | The import op copies any journal it removes to `expanses-safety/journal-before-restore-*.sqlite3-journal` before unlinking, on the restore and on the put-back of previous, and logs it. A failed copy still unlinks (and says so); the put-back never waits on it. |
| `7c45df7e` | I1 | `recoveryExport` (features/recovery/recovery-export.ts) runs `judgeJournal` on the salvaged data + journal: the journal goes with the download only when it is that data's own. Otherwise it is left out, a copy is written to `expanses-safety/journal-left-out-*.sqlite3-journal`, and the note says "A change that did not finish does not match this data, so it was left out; a copy of it stays on this device." |
| `ca9e73b2` | spec 468 | **Stale test, not a recovery bug.** The trace shows SQLITE_CORRUPT in `select entries.account_id, sum(entries.amount_minor) … group by account_id` while the app sits on /backup: the running app now reads every account's balance from the ledger on any screen, so the mid-session strike arrives moments after the open, before the test waited for "Download backup" and clicked Transactions. Same failure on main with 3.53.4. The recovery path itself is right (mid-session wording, the export holds the data). The test now expects the corrupt recovery screen straight from /backup and keeps every other assertion. |

Open from the review: `salvageBytes` still picks the longest slot that starts like a database; with I1 a journal is
never paired with a slot it does not belong to, but which slot is salvaged is unchanged.
| `12c573d8` | test | e2e:journal: each cut-off round waits for the new worker to answer before queueing commits. With I4 a start that finds a journal reads it first, so a kill timed from the post fell inside the start and WebKit failed to leave a synced journal in 60 rounds. |

### Results after the review fixes

- apps/web vitest: 379 files, 4030 tests, all pass. `tsc` clean.
- `npm run e2e:journal` (KILLS=40): 10/10. WebKit left 31 cut-off journals, Chromium 25; 0 torn on either.
- recovery + recovery-diagnostics + phone-recovery + backup + background-copy + safety-copy-fallback (`E2E_PORT=5297`,
  `--workers=1`): 17/17 passed, 468 included. In one earlier run, while another session's e2e had the machine at
  load ~13, recovery.spec 186 failed twice and three specs passed only on retry. Run alone and then as the whole set
  again, everything passed: I read that as load, not a regression.
