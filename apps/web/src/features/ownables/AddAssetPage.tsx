import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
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
  /*
   * From a charge's Buy (owner, 28 Nov 2026): the save writes the holding, its buy and the charge's record in one
   * transaction (`openAsset`'s `charge`), so a refusal leaves the charge as it was and nothing beside it.
   */
  const charge = chargeOfParam(start.charge);
  const chargeSearch = charge ? { charge: start.charge, ...(start.pay ? { pay: start.pay } : {}), ...(start.on ? { on: start.on } : {}), ...(start.from ? { from: start.from } : {}) } : {};
  async function leaveFor(at: PickerPlace | undefined) {
    // A charge goes with a listed share too: Add a holding writes its buy as the charge's record.
    await navigate({ to: '/net-worth/assets/new', search: { ...(at ?? {}), ...chargeSearch, ...(charge && start.cost ? { cost: start.cost } : {}) }, replace: true });
    await navigate({ to: '/net-worth/investments/new', search: chargeSearch });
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
          payCost={charge ? start.cost : undefined}
          payOn={charge ? start.on : undefined}
          charge={charge ? { ref: charge, cashAccountId: start.pay ?? '' } : undefined}
          onDone={(accountId) =>
            void (start.from === 'trade' && accountId
              ? navigate({ to: '/net-worth/assets/$accountId', params: { accountId }, replace: true })
              : navigate({ to: '/net-worth/assets' }))
          }
          onConfirm={setConfirm}
        />
      )}
    </OwnablePicker>
  );
}
