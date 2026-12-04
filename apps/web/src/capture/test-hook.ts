import { type CaptureLine, isoDate, parseLooseAmount, type RawCapture } from '@expanses/core';
import { confirmDraft, createDraft, type Database, ingestCaptures, listAccounts, type WorkspaceContext } from '@expanses/db';

/**
 * The e2e build's way in: captures injected exactly where a drained one would land.
 *
 * The phone's own doors — Shortcuts, Back Tap, the camera — cannot run in a browser, so a Playwright journey needs
 * another way to hand the queue a capture. This is the same `ingestCaptures` the drain calls, on the same database:
 * everything the journey then sees (sources, matching, drafts) is the real pipeline, not a mock of it. `images`
 * stands in for the phone's private capture folder, so a picture's bytes can be read back and the viewer has
 * something to draw its boxes over.
 *
 * Installed only when the build says so (`VITE_E2E=1`, set by the Playwright config alone), so a shipped app has
 * no such function on its window at all.
 */
export function installCaptureTestHook(opts: {
  database: Database;
  ws: WorkspaceContext;
  /** Called after a successful inject, so the screen re-reads its queries. */
  onCaptured: () => void;
}): void {
  if (import.meta.env.VITE_E2E !== '1') return;
  window.__captureInject = async (captures, images = {}) => {
    Object.assign((window.__captureImages ??= {}), images);
    const result = await ingestCaptures(opts.database, opts.ws, captures, { today: isoDate() });
    opts.onCaptured();
    return result;
  };
  /*
   * Groceries bought on an account, recorded from drafts the way a confirm did before 4 Dec 2026 — with no start day
   * mark — so a journey can stand where an old database stands: what Wallet's Old card purchases notice puts right.
   */
  window.__recordUnmarkedDrafts = async (rows) => {
    const all = await listAccounts(opts.database, opts.ws);
    const groceries = all.find((account) => account.systemKey === 'household.groceries')!;
    for (const row of rows) {
      const account = all.find((candidate) => candidate.name === row.account)!;
      const id = await createDraft(opts.database, opts.ws, {
        source: 'manual', occurredOn: row.occurredOn, description: row.description, amountMinor: row.amountMinor,
        currency: account.currency ?? opts.ws.baseCurrency, accountId: account.id, categoryAccountId: groceries.id,
      });
      await confirmDraft(opts.database, opts.ws, id, { mark: {} });
    }
    opts.onCaptured();
  };
  /*
   * Rows put in Review's queue as a statement import puts them (source `csv`), so a journey on Mac Review has rows to work
   * through: rows typed or pasted into Cashflow's table wait there, not in Review (owner 2026-12-04).
   */
  window.__queueDrafts = async (rows) => {
    const all = await listAccounts(opts.database, opts.ws);
    for (const row of rows) {
      const account = row.account ? all.find((candidate) => candidate.name === row.account) : undefined;
      const currency = account?.currency ?? opts.ws.baseCurrency;
      await createDraft(opts.database, opts.ws, {
        source: 'csv', occurredOn: row.occurredOn, description: row.description, amountMinor: parseLooseAmount(row.amount, currency) ?? 0,
        currency, accountId: account?.id ?? null,
      });
    }
    opts.onCaptured();
  };
}

declare global {
  interface Window {
    /** Injects captures into the drain's own pipeline. E2E builds only. */
    __captureInject?: (
      captures: RawCapture[],
      images?: Record<string, { base64: string; mime: string }>,
    ) => Promise<{ drafts: number; merged: number; skipped: number }>;
    /** Picture bytes the injected captures' `imageFile` names resolve to. E2E builds only. */
    __captureImages?: Record<string, { base64: string; mime: string }>;
    /** What "Choose from Photos" hands back, one pick per call, in order: the pictures read, and their bytes. E2E builds only. */
    __photoPicks?: { captures: RawCapture[]; images?: Record<string, { base64: string; mime: string }> }[];
    /** Records groceries from drafts with no start day mark, as an older build did. E2E builds only. */
    __recordUnmarkedDrafts?: (rows: { account: string; occurredOn: string; description: string; amountMinor: number }[]) => Promise<void>;
    /** Puts rows in Review's queue as a statement import does. E2E builds only. */
    __queueDrafts?: (rows: { occurredOn: string; description: string; amount: string; account?: string }[]) => Promise<void>;
    /** Readings `recognizeImage` hands back, one list per call, in order. E2E builds only. */
    __statementLines?: CaptureLine[][];
  }
}
