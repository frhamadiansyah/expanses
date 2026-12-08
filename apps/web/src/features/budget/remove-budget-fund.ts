import { formatMinor } from '@expanses/core';
import { type FundMovePlan, fundHoldWords } from '@expanses/db';

/*
 * Remove budget with a sinking fund still on it (owner, 7 Dec 2026, C1; mockup 2026-12-07-c-sinking-fund-flow.html,
 * step 11). Removing the budget would delete its amount, and with it a fund the app has not moved yet — the money it
 * reserved would become free and its bill would never get it. So the sheet asks first, in words that never say "you":
 * the fund moves to its bill (exactly as on open), then the budget goes. A fund that cannot move on this device (kept
 * in an account another phone holds, or waiting for a device to update) says why, and nothing is removed.
 */

export interface RemoveFundAsk {
  title: string;
  text: string;
  /** The button that moves the fund and removes the budget; null when it cannot move here (only Cancel / OK). */
  action: string | null;
  /** The way out. */
  close: string;
}

/** "Rp 600.000 reserved in City Savings": what a fund holds, and where. */
function heldIn(plan: FundMovePlan): string {
  const where = plan.accountName ? ` in ${plan.accountName}` : '';
  return `${formatMinor(plan.claim.heldMinor, plan.claim.currency)} reserved${where}`;
}

/** Where a fund goes: "the Car tax bill", or "the Car tax goal" for one moved to a goal. */
const target = (plan: FundMovePlan) => (plan.to ? `the ${plan.to.name} ${plan.to.kind}` : 'its bill');

/** What the sheet asks before Remove budget, or null when the budget holds no fund still to move (asked as before). */
export function removeFundAsk(budgetName: string, plans: readonly FundMovePlan[]): RemoveFundAsk | null {
  if (plans.length === 0) return null;
  const title = `Remove ${budgetName} budget?`;
  const held = plans.find((plan) => plan.hold);
  if (held) return { title, text: fundHoldWords(held), action: null, close: 'OK' };
  if (plans.length === 1) {
    const [plan] = plans as [FundMovePlan];
    return { title, text: `Its sinking fund (${heldIn(plan)}) moves to ${target(plan)} first.`, action: 'Move fund and remove', close: 'Cancel' };
  }
  const each = plans.map((plan) => `${heldIn(plan)} to ${target(plan)}`).join('; ');
  return { title, text: `Its sinking funds move first: ${each}.`, action: 'Move funds and remove', close: 'Cancel' };
}
