import { adoptBuyForCharge, listTrades } from '@expanses/db';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { showToast } from '../../ui/Toast';
import { chargeOfParam } from '../transactions/charge-buy';
import type { FormConfirm } from '../networth/AddAssetForm';
import { AddAssetForm } from '../networth/AddAssetForm';
import { handOverRows } from './catalogue-view';
import { OwnablePicker, type PickerPlace } from './OwnablePicker';

/**
 * Adding an asset, two levels deep: the family, then the thing — and "Something else" at the foot of a family for
 * the rest of that table, so nothing a person owns is unreachable because the five families did not name it.
 *
 * The row at the foot is what keeps money out of here: most people's first instinct is that a bank balance is an
 * asset, and it is — but one the Accounts page keeps, where it can be spent from.
 */
export function AddAssetPage() {
  const navigate = useNavigate();
  const start = useSearch({ from: '/net-worth/assets/new' });
  const [chosen, setChosen] = useState<string | null>(null);
  // The form says when it can save and how; the bar draws it as ✓.
  const [confirm, setConfirm] = useState<FormConfirm | null>(null);
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  /*
   * From a charge's Buy (owner, 28 Nov 2026): the holding's new buy, paid with the charge's account, becomes the charge's
   * record — the draft confirmed to it, or the expense taken off. Refused, the charge stays as it was, and says why.
   */
  async function adoptCharge(accountId: string) {
    const charge = chargeOfParam(start.charge);
    if (!charge) return;
    const buy = (await listTrades(database, ws, { accountId })).filter((trade) => trade.kind === 'buy' && trade.transactionId && trade.cashAccountId === start.pay).at(-1);
    if (!buy?.transactionId) return;
    try {
      await adoptBuyForCharge(database, ws, charge, buy.transactionId);
      await invalidate();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'The charge was not changed');
    }
  }
  async function leaveFor(at: PickerPlace | undefined) {
    await navigate({ to: '/net-worth/assets/new', search: at ?? {}, replace: true });
    await navigate({ to: '/net-worth/investments/new' });
  }
  return (
    <OwnablePicker
      flow="asset"
      title="New asset"
      searchPlaceholder="Search everything that can be owned"
      moreHint={(family) => `Anything here is recorded as a thing given a value, and files under ${family.toLowerCase()} in the tax report.`}
      chosen={chosen}
      // Listed shares start from a ticker (spec §7.5); everything else opens the form here, as before.
      // The list's place goes into this entry first, so Back from Add a holding opens the list where it was left.
      onChoose={(id, at) => (id === 'stock' ? void leaveFor(at) : setChosen(id))}
      start={start}
      handOver={handOverRows('asset')}
      confirm={confirm ? { label: 'Add asset', ...confirm } : undefined}
    >
      {/* The picker lays its whole screen on the kit's ground, so the form's groups sit on it as they are. */}
      {/* From Trade's ＋ New investment, the save already recorded the buy: the new holding's page opens, with no second trade. */}
      {chosen && (
        <AddAssetForm
          key={chosen}
          itemId={chosen}
          payWith={start.pay}
          payCost={start.charge ? start.cost : undefined}
          payOn={start.charge ? start.on : undefined}
          onDone={(accountId) =>
            void (async () => {
              if (accountId && start.charge) await adoptCharge(accountId);
              await (start.from === 'trade' && accountId
                ? navigate({ to: '/net-worth/assets/$accountId', params: { accountId }, replace: true })
                : navigate({ to: '/net-worth/assets' }));
            })()
          }
          onConfirm={setConfirm}
        />
      )}
    </OwnablePicker>
  );
}
