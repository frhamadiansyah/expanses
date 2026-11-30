import { isoDate } from '@expanses/core';
import { type Database, listAccounts, listBooks, recordReimbursement, type WorkspaceContext } from '@expanses/db';

/**
 * The e2e build's way to a reimbursement before its own screen exists: the same repository call that screen will
 * make, on the app's own database, so what a journey then sees is the real thing.
 *
 * Installed only when the build says so (`VITE_E2E=1`, set by the Playwright config alone), so a shipped app has no
 * such function on its window at all.
 */
export function installWorkspaceTestHook(opts: { database: Database; ws: WorkspaceContext; onChanged: () => void }): void {
  if (import.meta.env.VITE_E2E !== '1') return;
  const { database, ws, onChanged } = opts;
  window.__workspaceInject = {
    reimburse: async ({ workspace, into, amountMinor, date }) => {
      const book = (await listBooks(database, ws)).find((row) => row.name === workspace);
      const account = (await listAccounts(database, ws)).find((row) => row.name === into);
      if (!book || !account) throw new Error(`No workspace ${workspace} or account ${into}`);
      const id = await recordReimbursement(database, ws, { bookId: book.id, intoAccountId: account.id, amountMinor, date: date ?? isoDate() });
      onChanged();
      return id;
    },
  };
}

declare global {
  interface Window {
    /** Records reimbursements. E2E builds only. */
    __workspaceInject?: {
      reimburse: (input: { workspace: string; into: string; amountMinor: number; date?: string }) => Promise<string>;
    };
  }
}
