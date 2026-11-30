import { type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { bootstrap } from './db/bootstrap';
import { guardMount } from './db/fatal-gate';
import type { OpenStage } from './db/open';
import { opfsSnapshots } from './db/snapshots';
import { ICloudWelcome, welcomeCopy } from './features/backup/icloud/ICloudWelcome';
import { startChartColours } from './features/categories/palette-choice';
import { ErrorBoundary } from './features/recovery/ErrorBoundary';
import { OpeningScreen } from './features/recovery/OpeningScreen';
import { paceStages } from './features/recovery/opening-copy';
import { RecoveryScreen } from './features/recovery/RecoveryScreen';
import { isMacApp, isPhoneApp } from './lib/mac';
import { installPress } from './lib/press';
import { registerServiceWorker } from './lib/pwa';
import { lockPortrait } from './native/orientation';
import { installTabKey } from './native/tab-key';
import { noteSkippedCopy } from './sync/sync-log-device';
import './styles.css';

installPress();

// The charts' colours follow the palette this device picked in Settings › Categories › Colours.
startChartColours();

// Upright from the first frame in the iPhone app: Info.plist lists landscape only so Cashflow can unlock it
// (native/orientation.ts). A Mac window has no way up, so the Mac app is left alone.
if (isPhoneApp()) void lockPortrait();
// The Mac app draws its sidebar under the window's buttons (styles: `.mac-app`).
if (isMacApp()) document.documentElement.classList.add('mac-app');
// The Mac app's web view hands Tab to the page but never moves focus for it, so the page does (native/tab-key.ts). The
// end-to-end tests turn the same code on in Chromium (`__cicisTabKey`, e2e/mac-tab-key.spec.ts) to walk the Mac's order.
if (isMacApp() || (globalThis as { __cicisTabKey?: unknown }).__cicisTabKey === true) installTabKey();

registerServiceWorker();

/*
 * Development only: a live edit can land half-made — one file changed before the file that uses it — and the page
 * that loads that moment breaks, then stays blank, because hot updates patch a running page and cannot mend one that
 * has already failed. So a page that has broken reloads itself at the next update that builds, which by then is the
 * finished edit. Nothing of this exists outside the dev server.
 */
if (import.meta.hot) {
  let broken = false;
  const mark = () => {
    broken = true;
  };
  window.addEventListener('error', mark);
  window.addEventListener('unhandledrejection', mark);
  // The simulator has no console to read, so what breaks is printed by the dev server too.
  const tell = (kind: string, message: string, stack?: string) =>
    import.meta.hot?.send('cicis:client-error', { kind, message, stack: stack?.split('\n').slice(0, 8).join('\n'), url: window.location.pathname });
  window.addEventListener('error', (event) => tell('error', String(event.message), event.error?.stack));
  window.addEventListener('unhandledrejection', (event) => tell('rejection', String(event.reason?.message ?? event.reason), event.reason?.stack));
  import.meta.hot.on('vite:error', mark);
  // An edit this file cannot take in place — one whose update reaches here because no component took it — would
  // otherwise run this file again and start a second app on the same page, which tears the first one down to white.
  // So an update that reaches this file reloads the page instead.
  import.meta.hot.accept(() => window.location.reload());
  import.meta.hot.on('vite:afterUpdate', () => {
    if (broken) window.location.reload();
    // However it broke, an update that leaves nothing drawn is a broken page: a render that threw with no boundary
    // above it unmounts the whole app without a word. Looked at once the update has settled.
    else
      window.setTimeout(() => {
        if (document.getElementById('root')?.childElementCount === 0) window.location.reload();
      }, 1500);
  });
  // React names a render that threw this way — as an error or, for one no boundary caught, as a warning.
  const failed = /The above error occurred|An error occurred in the|Failed to reload|Importing a module script failed/;
  for (const level of ['error', 'warn'] as const) {
    const report = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      if (args.some((arg) => typeof arg === 'string' && failed.test(arg))) mark();
      if (level === 'error') tell('console', args.map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack ?? ''}` : String(arg))).join(' ').slice(0, 2000));
      report(...args);
    };
  }
}

// One store for the whole page: the recovery screen reads it on every path, whether it was reached by a
// failure or asked for on purpose.
const snapshots = opfsSnapshots({ onSkipped: noteSkippedCopy });

const root = createRoot(document.getElementById('root')!);

const params = new URLSearchParams(window.location.search);
const recoveryMode = params.has('recover') || window.location.hash === '#recover';

function Message({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-md p-8 text-center">
      <h1 className="text-body font-semibold">{title}</h1>
      <p className="mt-2 text-subheadline text-slate-600">{body}</p>
      {children}
    </div>
  );
}

async function start() {
  // Something is on screen before the engine is even asked for, so a slow device never shows a blank page.
  // This first paint is not a flash: there is nothing underneath it to flash over.
  const firstPaint: OpenStage = { stage: 'opening' };
  root.render(<OpeningScreen stage={firstPaint} />);
  /*
   * Every stage after it goes through the pacer, which holds the short ones back so an ordinary launch
   * does not stutter through three headings on its way to the app, and paints an update at once. `stop`
   * is the other half of it: a stage still waiting when the app appears must never paint over the top of
   * it, so nothing below returns without stopping the pacer first. It is told what the paint above put on
   * screen, so the opener's own first `opening` is not scheduled as a repaint of the screen already there.
   */
  const paced = paceStages((stage) => root.render(<OpeningScreen stage={stage} />), { showing: firstPaint });
  try {
    const result = await bootstrap(paced.onStage);
    paced.stop();
    if (!result.ok) {
      root.render(<RecoveryScreen reason={result.reason} snapshots={snapshots} />);
      return;
    }
    const app = result.app;
    /*
     * From here the app is open and the user is in it. A corrupt page, a disk that stops answering or a
     * file the browser has taken back can all still turn up — hours later, from an ordinary query — and
     * spec §3.4 says what happens then: the app is replaced by the same recovery screen a failed open
     * builds, with the same typed reason and the same buttons.
     *
     * Registered before the app is rendered so there is no gap where a failure has nowhere to go, and it
     * swaps the tree rather than reloading: a reload would race the failure, and could just as easily land
     * on the same broken query again with nothing on screen to press.
     */
    const gate = guardMount(app.onFatal, (reason) => root.render(<RecoveryScreen reason={reason} snapshots={snapshots} />));
    /*
     * Asked, rather than assumed. A fatal already recorded by the time the handler registers is handed over
     * inside `guardMount` — the swallowed catalogue sync of spec §5.2 is one real way to get there — and the
     * unconditional render below would then paint the app straight over the recovery screen it had just
     * drawn, on a terminated worker, with no second chance at the swap. Asked again after the `await` too:
     * a fatal that lands while the dev sample module loads must win the same way.
     */
    if (!gate.mountable()) return;
    if (import.meta.env.DEV) {
      const { loadSample, loadSampleOnRoute, pushOverBudget, wantsOverBudget, wantsSample } = await import('./db/dev-sample');
      loadSampleOnRoute(app.database);
      if (wantsSample()) {
        root.render(<Message title="Loading sample data…" body="Replacing the data in this browser with the sample household." />);
        await loadSample(app.database);
        return;
      }
      if (wantsOverBudget()) await pushOverBudget(app.database, app.ws);
    }
    /*
     * An empty app on an iPhone with a copy in iCloud — a new phone, or a reinstall — opens on the offer to restore it
     * instead. Asked for with a ceiling of a few seconds, so a slow network never holds the app back.
     */
    const welcome = await welcomeCopy(app.database);
    if (!gate.mountable()) return;
    // Sync was readied inside the open, before its first write (`openAppDb`, spec §5.1, §8.7): the app takes it from there.
    const sync = app.sync;
    const renderApp = () => root.render(
      <StrictMode>
        {/*
          The floor under every screen: a render that throws draws the recovery screen, never a white page.
          `release` is the engine itself, handed over so that screen's Restore and Start fresh can touch
          files this app's worker is still holding open — nothing strikes on this path, so nothing else lets go.
        */}
        <ErrorBoundary snapshots={snapshots} release={app.release}>
          <App app={app} sync={sync} />
        </ErrorBoundary>
      </StrictMode>,
    );
    if (welcome) root.render(<ICloudWelcome copy={welcome} database={app.database} safety={app.safety} sync={app.sync} onDone={renderApp} />);
    else renderApp();
  } catch (error) {
    // openSafely names every failure it knows about; anything that still lands here is unnamed, so it is
    // shown the same way as the rest rather than as a blank page.
    paced.stop();
    root.render(
      <RecoveryScreen
        reason={{
          kind: 'cannot-open',
          headline: 'We could not finish opening the data.',
          detail: error instanceof Error ? error.message : String(error),
          exportable: true,
        }}
        snapshots={snapshots}
      />,
    );
  }
}

if (recoveryMode) {
  // Recovery mode never opens the database, and never waits for the single-tab lock either: the VFS keeps
  // no handles, so a user (or a test) can export, restore and start fresh even when opening is what breaks.
  root.render(
    <RecoveryScreen
      reason={{ kind: 'cannot-open', headline: 'Recovery', detail: 'Opened in recovery mode. Nothing has failed.', exportable: true }}
      requested
      snapshots={snapshots}
    />,
  );
} else if ('locks' in navigator) {
  /*
   * opfs-sahpool allows one connection; a second tab must not open the database. A page that reloads itself (after
   * Link to another device, after an update, the Mac app reopened at once) can find the page it replaces still
   * letting go of the data for a moment, so it waits a few seconds for it before saying another tab has it
   * (owner, 22 Nov 2026: the Mac app showed "already open in another tab" with no other tab open).
   */
  const LOCK_WAIT_MS = 3_000;
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), LOCK_WAIT_MS);
  void navigator.locks
    .request('expanses-db', { signal: giveUp.signal }, async () => {
      clearTimeout(timer);
      await start();
      await new Promise(() => undefined);
    })
    .catch((failure: unknown) => {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) throw failure;
      /*
       * The tab that got here first holds every one of the database's files open, so this one can read
       * them and write none of them. That is why it is the `locked` screen and not the recovery tools:
       * export works here and is offered, while Restore and Start fresh would both fail on those held
       * files — and a button that cannot succeed is worse on this screen than anywhere else in the app.
       */
      root.render(
        <RecoveryScreen
          reason={{
            kind: 'locked',
            headline: 'Expanses is already open in another tab.',
            detail: 'Another tab or window of Expanses holds the data on this device. Only one can use it at a time.',
            exportable: true,
          }}
          snapshots={snapshots}
        />,
      );
    });
} else {
  void start();
}
