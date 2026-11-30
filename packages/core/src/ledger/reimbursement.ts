/**
 * Reimbursement (0.5.16): a Business or Work workspace paying the owner back for what the owner's own card or bank
 * paid for it. The business's bank is not in the app, so the money arrives from the workspace's own Reimbursement
 * equity account, keyed `reimbursement:<bookId>`: a transfer, never income or spending, and off every Cashflow.
 */

/** The start of a Reimbursement account's system key; the workspace's book id follows it. */
export const REIMBURSEMENT_KEY_PREFIX = 'reimbursement:';

/** The system key of the Reimbursement account for one workspace. */
export const reimbursementKey = (bookId: string): string => `${REIMBURSEMENT_KEY_PREFIX}${bookId}`;

/** Whether a system key names a Reimbursement account. */
export const isReimbursementKey = (key: string | null | undefined): boolean => typeof key === 'string' && key.startsWith(REIMBURSEMENT_KEY_PREFIX) && key.length > REIMBURSEMENT_KEY_PREFIX.length;

/** The workspace (book id) a Reimbursement key belongs to, or null for any other key. */
export const reimbursementBookOf = (key: string | null | undefined): string | null => (isReimbursementKey(key) ? key!.slice(REIMBURSEMENT_KEY_PREFIX.length) : null);
