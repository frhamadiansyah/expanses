import { formatMinor, groupedMajorString, groupTypedAmount } from '@expanses/core';
import { declareReinvestment, resplitTrade, retagTrade, type TradeRow } from '@expanses/db';
import { Ban } from 'lucide-react';
import { useState } from 'react';
import { Sheet, useChanged } from '../../app/Sheet';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { GROUP_GAP, InsetGroup, InsetRow, PickerRow, ReadOnlyRow, SelectRow, TextRow } from '../../ui/native';
import { assetKindTile } from '../ownables/catalogue-view';
import { byKindSections } from '../transactions/buy-in-form';
import { ChoiceSheet } from '../transactions/ChoiceSheet';
import { useGoals } from '../goals/queries';
import { GoalParts } from './GoalParts';
import { type PartDraft, partsFromTyped, partsToTyped, SPLIT } from './goal-parts-form';
import { useAssetProfiles, useAssetValues } from './queries';
import { reinvestSave } from './reinvest-form';
import { draftFromTrade } from './trade-form';

/** The holding a recorded trade belongs to, as the two sheets need it: what it is called and counted in. */
interface Holding {
  currency: string;
  byMoney: boolean;
  unitLabel: string;
}

/**
 * Goals… on a buy's or a sell's ⋮: which goal the units of a buy belong to (or several, each with its share), or which
 * goal a sell took from. These were Buy & sell's, set on a line of its history; that page is folded away, so they are
 * set from the line on the holding's own page.
 *
 * One goal is kept the moment it is picked, as before, and the sheet closes on it; a split is typed under the choice
 * and kept with Save goals. `onDone` says what was kept, for the page's notice.
 */
export function TradeGoalsSheet({ trade, holding, onDone, onClose }: { trade: TradeRow; holding: Holding; onDone: (said: string) => void; onClose: () => void }) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const goals = useGoals();
  const goalOptions = (goals.data ?? []).map((goal) => ({ id: goal.id, name: goal.name }));
  // The split being typed, before Save goals; null while the trade is not being split.
  const [splitting, setSplitting] = useState<PartDraft[] | null>(trade.goalParts?.length ? partsToTyped(trade.goalParts, holding.currency) : null);
  const [error, setError] = useState<unknown>(null);
  const buy = trade.kind === 'buy';
  const typed = draftFromTrade(trade, holding.currency);
  const whole = (holding.byMoney ? typed.gross : typed.units) ?? '';

  async function keep(work: () => Promise<unknown>, said: string) {
    setError(null);
    try {
      await work();
      await invalidate();
      onDone(said);
    } catch (e) {
      setError(e);
    }
  }

  return (
    <Sheet grouped title="Goals" onClose={onClose}>
      {/* Said in the sheet, where the change was asked for: the page's own error box is behind it. */}
      <ErrorBox error={error} />
      <InsetGroup footer={buy ? 'Which goal the units of this buy belong to — or several, each with its share.' : 'Which goal this sell took from.'}>
        <SelectRow
          label={buy ? 'For goal' : 'Sell from goal'}
          aria-label={buy ? 'Goal for this buy' : 'Goal for this sell'}
          value={splitting !== null ? SPLIT : (trade.goalId ?? '')}
          onChange={(e) => {
            const goalId = e.target.value;
            if (goalId === SPLIT) {
              setSplitting([{ goalId: trade.goalId ?? goalOptions[0]!.id, amount: '' }]);
              return;
            }
            setSplitting(null);
            const what = buy ? 'purchase' : 'sale';
            void keep(
              () => retagTrade(database, ws, trade.id, goalId || null),
              goalId ? `This ${what} is now ${goalOptions.find((goal) => goal.id === goalId)?.name ?? 'that goal'}'s.` : `This ${what} no longer has a goal.`,
            );
          }}
        >
          <option value="">No goal</option>
          {goalOptions.map((goal) => (
            <option key={goal.id} value={goal.id}>
              {goal.name}
            </option>
          ))}
          {goalOptions.length > 1 && <option value={SPLIT}>Split between goals…</option>}
        </SelectRow>
      </InsetGroup>
      {splitting !== null && (
        // One group's gap between the parts and Save goals, as between every group of the sheet.
        <div>
          <div style={{ marginBottom: GROUP_GAP }}>
            <GoalParts parts={splitting} onChange={setSplitting} goals={goalOptions} whole={whole} byMoney={holding.byMoney} currency={holding.currency} unitLabel={holding.unitLabel} />
          </div>
          <InsetGroup>
            <InsetRow
              title="Save goals"
              label="Save goals"
              action
              onClick={() => {
                try {
                  const parts = partsFromTyped(splitting, whole, holding.byMoney, holding.currency);
                  void keep(() => resplitTrade(database, ws, trade.id, parts), 'Split between goals.');
                } catch (e) {
                  setError(e);
                }
              }}
            />
          </InsetGroup>
        </div>
      )}
    </Sheet>
  );
}

/**
 * Reinvested on a dividend's or a coupon's ⋮: how much of the payment was put back into a holding, which is what puts it
 * outside the objects of tax. Drawn as the app's own grouped sheets are (owner, 8 Dec 2026, A,
 * docs/mockups/2026-12-08-reinvested-paid-into): the payment, the amount typed in its row, and Into, which opens the
 * holdings under their kind with None first; ✓ keeps it, dim until there is something it can save. Emptying the amount
 * takes the marker off. The payment is read before tax, as `declareReinvestment` measures it.
 */
export function ReinvestedSheet({
  trade,
  currency,
  paymentWord,
  onDone,
  onClose,
}: {
  trade: TradeRow;
  currency: string;
  /** What the payment is called on its holding's page: Coupon, Dividend or Income. */
  paymentWord: string;
  onDone: (said: string) => void;
  onClose: () => void;
}) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const values = useAssetValues();
  const profiles = useAssetProfiles();
  const [amount, setAmount] = useState(() => (trade.reinvestedMinor ? groupedMajorString(trade.reinvestedMinor, currency) : ''));
  const [into, setInto] = useState(trade.reinvestedIntoAccountId ?? '');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dirty = useChanged([amount, into]);
  // Any holding bought by the unit or by money can be what the payment went back into, listed under its kind.
  const holdings = (values.data ?? [])
    .filter((row) => row.mode === 'market' || row.mode === 'amount')
    .map((row) => ({ accountId: row.accountId, name: row.name, currency: row.currency, kind: (profiles.data ?? []).find((profile) => profile.accountId === row.accountId)?.assetKind ?? null }));
  const intoName = holdings.find((holding) => holding.accountId === into)?.name ?? null;
  const ready = reinvestSave({ amount, into }, trade, trade.grossMinor, currency);

  async function save() {
    if (!ready.ready || busy) return;
    setError(null);
    setBusy(true);
    try {
      await declareReinvestment(database, ws, trade.id, { amountMinor: ready.amountMinor, intoAccountId: ready.intoAccountId });
      await invalidate();
      onDone(ready.amountMinor > 0 ? 'Recorded as reinvested, so it is not an object of tax.' : 'No longer marked as reinvested.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (picking)
    return (
      <ChoiceSheet
        title="Into"
        value={into}
        groups={[
          { choices: [{ value: '', label: 'None', glyph: <Ban size={15} aria-hidden /> }] },
          ...byKindSections(holdings).map((section) => ({
            title: section.title,
            choices: section.rows.map((holding) => {
              const Glyph = assetKindTile('invest', holding.kind ?? '');
              return { value: holding.accountId, label: holding.name, caption: holding.currency, glyph: <Glyph size={15} aria-hidden /> };
            }),
          })),
        ]}
        onPick={setInto}
        onClose={() => setPicking(false)}
      />
    );

  return (
    <Sheet grouped title="Reinvested" onClose={onClose} dirty={dirty} confirm={{ label: 'Save reinvested', disabled: busy || !ready.ready, run: () => void save() }}>
      <ErrorBox error={error} />
      <InsetGroup footer="Put back into a holding, so it is not an object of tax.">
        <ReadOnlyRow label={trade.taxMinor > 0 ? `${paymentWord} before tax` : paymentWord} value={formatMinor(trade.grossMinor, currency)} testId="reinvested-payment" />
        <TextRow label="Amount" prefix={currency} value={amount} inputMode="decimal" onChange={(e) => setAmount(groupTypedAmount(e.target.value, currency, amount))} placeholder="None" />
        <PickerRow label="Into" value={intoName} placeholder="Not set" onOpen={() => setPicking(true)} testId="reinvested-into" />
      </InsetGroup>
    </Sheet>
  );
}
