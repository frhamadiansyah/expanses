import { isoDate } from '@expanses/core';
import { applyCategoryStart, createBook, type Database, listAccounts, listBooks, recordReimbursement, type WorkspaceContext } from '@expanses/db';

/**
 * The e2e build's way to a Work workspace and a reimbursement before their own screens exist: the same repository
 * calls those screens will make, on the app's own database, so what a journey then sees is the real thing.
 *
 * Installed only when the build says so (`VITE_E2E=1`, set by the Playwright config alone), so a shipped app has no
 * such function on its window at all.
 */
export function installWorkspaceTestHook(opts: { database: Database; ws: WorkspaceContext; onChanged: () => void }): void {
  if (import.meta.env.VITE_E2E !== '1') return;
  const { database, ws, onChanged } = opts;
  window.__workspaceInject = {
    createWork: async (name) => {
      const id = await createBook(database, ws, { name, kind: 'work', baseCurrency: ws.baseCurrency });
      await applyCategoryStart(database, ws, { bookId: id, start: 'work' });
      onChanged();
      return id;
    },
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
    /** Makes a Work workspace and records reimbursements. E2E builds only. */
    __workspaceInject?: {
      createWork: (name: string) => Promise<string>;
      reimburse: (input: { workspace: string; into: string; amountMinor: number; date?: string }) => Promise<string>;
    };
  }
}
