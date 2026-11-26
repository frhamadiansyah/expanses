/*
 * Which page Wallet's box opens on (owner, 26 Nov 2026): Balance, always — except straight back from Until payday's own
 * pages, opened from the box's second page, where the box is still on Until payday. Held for one return only, in memory.
 */

export const WALLET_BOX_PAGES = ['Balance', 'Until payday'] as const;

let comingBack: number | null = null;

/** Until payday's page or its settings were opened from the box's second page. */
export function openedFromPayday(): void {
  comingBack = 1;
}

/** The page the box opens on now: the second once after `openedFromPayday`, else Balance. */
export function takeWalletPage(): number {
  const page = comingBack ?? 0;
  comingBack = null;
  return page;
}
