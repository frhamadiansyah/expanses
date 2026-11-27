/*
 * Which page Wallet's box opens on (owner, 26 Nov 2026): Balance, always — except straight back from Until payday's own
 * pages, opened from the box's second page, where the box is still on Until payday. Held for one return only, in memory.
 */

export const WALLET_BOX_PAGES = ['Balance', 'Until payday'] as const;

let comingBack: number | null = null;

/**
 * Wallet's box as it was when Until payday's page was opened from it: its whole height, and the hero's inside it (the
 * box is also the page bars' strip under the hero). The page draws both the same (owner, 26–27 Nov 2026), so neither
 * the box nor the day blocks change size on the way in.
 */
export interface WalletBoxSize {
  box: number;
  hero: number;
}
let size: WalletBoxSize | null = null;

/** Until payday's page or its settings were opened from the box's second page. Given the tap, the sizes are kept too. */
export function openedFromPayday(from?: { currentTarget: EventTarget | null }): void {
  comingBack = 1;
  const box = from?.currentTarget instanceof Element ? from.currentTarget.closest('[data-testid="wallet-box"]') : null;
  const hero = box?.querySelector('[data-testid="payday-hero"]');
  if (box instanceof HTMLElement && hero instanceof HTMLElement && box.offsetHeight > 0 && hero.offsetHeight > 0) {
    size = { box: box.offsetHeight, hero: hero.offsetHeight };
  }
}

/** Wallet's box and hero heights from the last time Until payday was opened from it, or null when it never was. */
export function walletBoxSize(): WalletBoxSize | null {
  return size;
}

/** The page the box opens on now: the second once after `openedFromPayday`, else Balance. */
export function takeWalletPage(): number {
  const page = comingBack ?? 0;
  comingBack = null;
  return page;
}
