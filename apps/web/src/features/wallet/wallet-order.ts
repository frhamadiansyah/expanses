import { setWalletOrder } from '@expanses/db';
import { useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { isJointKey, writeJointOrder } from './wallet-joint';

/**
 * Wallet's cards put in order by hand — held and moved on the cards themselves, in any of the three views (owner,
 * 3 Dec 2026; the Reorder cards page this replaces was the owner's "A2"). One list, money and credit cards mixed, so a
 * credit card may stand in front of a bank account, and all three views read it: the pile top to bottom, the grid
 * left to right and row by row, the carousel first to last.
 */

/**
 * The order a card is in, as it is being changed: the order chosen so far, with any card that left Wallet meanwhile
 * dropped and any that arrived put at the end — where Wallet itself would put a newcomer.
 */
export function editedOrder(chosen: readonly string[] | null, cards: readonly string[]): string[] {
  if (chosen === null) return [...cards];
  const known = new Set(cards);
  const kept = chosen.filter((id) => known.has(id));
  const placed = new Set(kept);
  return [...kept, ...cards.filter((id) => !placed.has(id))];
}

/**
 * The whole order once the cards shown — every card, or the few a Balance row filtered the grid to — are put in
 * `shown` order: the shown cards take the places they held among all the cards, in their new order, and every card
 * not shown keeps its own place.
 */
export function mergeShownOrder(all: readonly string[], shown: readonly string[]): string[] {
  const moving = new Set(shown);
  const queue = [...shown];
  return all.map((key) => (moving.has(key) ? (queue.shift() ?? key) : key));
}

/**
 * Wallet's cards in their order, and the move that changes it. The new order is drawn at once and written behind it,
 * the same write the Reorder cards page made: the own cards' places on the accounts, synced (`setWalletOrder`), the
 * partner's joint cards' on this device (`writeJointOrder`). A failed write puts the cards back and says why.
 */
export function useWalletReorder<C extends { key: string; name: string; label?: string }>(cards: readonly C[]) {
  const { database, ws } = useApp();
  const invalidateAll = useInvalidateAll();
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [said, setSaid] = useState('');
  // Only the newest move lets go of the order it drew: an older write landing after it would draw the cards back.
  const latest = useRef(0);
  const byKey = new Map(cards.map((card) => [card.key, card]));
  const ordered = chosen === null ? [...cards] : editedOrder(chosen, cards.map((card) => card.key)).flatMap((key) => byKey.get(key) ?? []);

  /** `moved` was put somewhere new among the cards shown, which are now in `shown` order. */
  const reorder = async (moved: string, shown: readonly string[]) => {
    const order = mergeShownOrder(
      ordered.map((card) => card.key),
      shown,
    );
    if (order.join() === ordered.map((card) => card.key).join()) return;
    const id = ++latest.current;
    setChosen(order);
    setError(null);
    const card = byKey.get(moved);
    setSaid(`${card?.label ?? card?.name ?? 'Card'}, ${shown.indexOf(moved) + 1} of ${shown.length}`);
    try {
      // The partner's joint cards' places are this device's alone: kept at once, so a reload straight after a move keeps it.
      writeJointOrder(order);
      await setWalletOrder(database, ws, order.filter((key) => !isJointKey(key)));
      await invalidateAll();
    } catch (caught) {
      if (id === latest.current) setError(caught);
    } finally {
      if (id === latest.current) setChosen(null);
    }
  };

  return { cards: ordered, reorder: (moved: string, shown: string[]) => void reorder(moved, shown), error, said };
}
