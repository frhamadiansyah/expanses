/*
 * Which page Wallet's box opens on (owner, 26 Nov 2026): Balance, always — except straight back from Until payday's own
 * pages, opened from the box's second page, where the box is still on Until payday. Held for one return only, in memory.
 */

export const WALLET_BOX_PAGES = ['Balance', 'Until payday'] as const;

let comingBack: number | null = null;

/** How tall Wallet's box was when Until payday's page was opened from it, so the page's own box is drawn the same. */
let boxHeight: number | null = null;

/**
 * Until payday's page or its settings were opened from the box's second page. Given the tap, the box's height is kept
 * too (owner, 26 Nov 2026: the hero must not change size between the Wallet and its own page).
 */
export function openedFromPayday(from?: { currentTarget: EventTarget | null }): void {
  comingBack = 1;
  const box = from?.currentTarget instanceof Element ? from.currentTarget.closest('[data-testid="wallet-box"]') : null;
  if (box instanceof HTMLElement && box.offsetHeight > 0) boxHeight = box.offsetHeight;
}

/** The height Wallet's box last had when Until payday was opened from it, or null when it never was this session. */
export function walletBoxHeight(): number | null {
  return boxHeight;
}

/** The page the box opens on now: the second once after `openedFromPayday`, else Balance. */
export function takeWalletPage(): number {
  const page = comingBack ?? 0;
  comingBack = null;
  return page;
}
