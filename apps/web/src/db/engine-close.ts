/**
 * The app reloading itself without cutting a commit off.
 *
 * `location.reload()` kills the database worker wherever it is, and one that is part way through a commit leaves it
 * half applied until the next open rolls it back (2 Dec 2026). So every reload the app asks for first lets the worker
 * finish what it was already asked and close the database — bounded, so a worker that will not answer never holds the
 * reload up for long.
 */

let closer: (() => Promise<void>) | null = null;

/** Set by `bootstrap` once the app holds an engine. */
export function setEngineCloser(close: (() => Promise<void>) | null): void {
  closer = close;
}

/** Closes the engine (bounded, never throws), then reloads. */
export async function reloadAfterClosing(reload: () => void = () => window.location.reload()): Promise<void> {
  try {
    await closer?.();
  } catch {
    // a reload goes ahead whatever the engine said
  }
  reload();
}
