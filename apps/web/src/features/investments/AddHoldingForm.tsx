import { formatMinor, formatUnits, isoDate, tradeRateNeeds } from '@expanses/core';
import { type AccountRow, addHolding, type ChargeRef, type RecordTradeInput } from '@expanses/db';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { useAccounts, useInvalidateAll, useResolveRates } from '../../lib/queries';
import { ratePreview } from '../../lib/rates';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, rateLine, PickerRow, ReadOnlyRow, SelectRow, TextRow } from '../../ui/native';
import { CurrencySheet } from '../currency/CurrencySheet';
import { useHeldRates } from '../accounts/queries';
import { tradeDoor } from '../goals/set-aside-question';
import { forGoal } from '../goals/goal-monthly';
import { useGoals } from '../goals/queries';
import { baseCostPreview, tradeRatesForSave } from '../networth/trade-money';
import type { FormConfirm } from '../networth/AddAssetForm';
import { acquiredOn } from '../networth/acquired';
import { movesAccount } from '../networth/add-asset';
import { AcquiredRow, MoneyRow } from '../networth/AssetRows';
import { CardPointsBox } from '../networth/trade-sheet-parts';
import { type AsideState, PaidWithRow, PaidWithSheet, PurchaseSetAside, usePurchasePays } from '../networth/purchase-parts';
import {
  emptyHoldingDraft, emptyHoldingPurchase, type HoldingDraft, holdingPayer, type HoldingPurchase, NEW_BROKER, type Picked, planAddHolding, planHoldingBuy,
  type PlannedHoldingBuy, securityOf, totalOf,
} from './add-holding';
import { rateInput } from '../../lib/grouped-field';

/**
 * A foreign share's purchase: the rate its cost is filed at and that cost in the workspace's money, read-only from the
 * rate this device holds for the day — a component of its own, as each purchase reads its own day.
 */
function CostInBase({ input, holdingCurrency, cashCurrency, occurredOn }: { input: RecordTradeInput | null; holdingCurrency: string; cashCurrency: string; occurredOn: string }) {
  const { ws } = useApp();
  const held = useHeldRates([holdingCurrency], occurredOn);
  const preview = baseCostPreview({ input, holdingCurrency, cashCurrency, baseCurrency: ws.baseCurrency, heldRates: held.data?.rates ?? {} });
  return (
    <>
      <ReadOnlyRow label="Rate that day" value={preview.rate === null ? null : rateLine(preview.rate, holdingCurrency, ws.baseCurrency)} />
      <ReadOnlyRow label={`Cost in ${ws.baseCurrency}`} value={preview.baseMinor === null ? null : formatMinor(preview.baseMinor, ws.baseCurrency)} />
    </>
  );
}

export function AddHoldingForm({ picked, brokers, heldAt, onConfirm, onTicker, charge }: {
  /** The share chosen, or null before one is: every row is there from the start, and the ✓ waits for it. */
  picked: Picked | null;
  /** `brokerChoices(accounts)`: fund accounts that are not pockets. */
  brokers: readonly AccountRow[];
  /** Units of this security already held at each broker account id. */
  heldAt: Readonly<Record<string, number>>;
  /** The screen's ✓, as Add asset draws it: whether it can save yet, and how to. */
  onConfirm: (confirm: FormConfirm | null) => void;
  /** Its first row opens the search again, to pick another ticker. */
  onTicker: () => void;
  /** A charge this buy is the record of: Paid with and the day start as the charge's, and the save writes both at once. */
  charge?: { ref: ChargeRef; cashAccountId: string; on?: string };
}) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const navigate = useNavigate();
  const resolveRates = useResolveRates();
  const today = isoDate();
  // Until a ticker is chosen the rows read in the workspace's own currency, a share at a time.
  const security = picked ? securityOf(picked) : { ticker: null, name: '', market: '', currency: ws.baseCurrency, lotSize: null };
  /*
   * One form, as Add asset's (owner, 27 Nov 2026): no New / Past purchase tabs. Each purchase's Paid with decides — the
   * broker's cash unless another account or a card is picked, as Trade's Buy does; dated before that account was added,
   * its icon wears the ✓ and its balance stays; "Not recorded", no account pays.
   */
  const [draft, setDraft] = useState<HoldingDraft>(() => {
    const start = { ...emptyHoldingDraft(today, security.currency), brokerChoice: brokers[0]?.id ?? NEW_BROKER };
    if (!charge?.cashAccountId) return start;
    return { ...start, purchases: [{ ...emptyHoldingPurchase(charge.on ?? today, charge.cashAccountId) }] };
  });
  // The first broker is the one chosen until the owner picks another — also when the accounts load after the form opens.
  const [brokerTouched, setBrokerTouched] = useState(false);
  const firstBroker = brokers[0]?.id;
  useEffect(() => {
    if (!brokerTouched && firstBroker) setDraft((d) => (d.brokerChoice === NEW_BROKER && d.brokerName.trim() === '' ? { ...d, brokerChoice: firstBroker } : d));
  }, [brokerTouched, firstBroker]);
  const [paying, setPaying] = useState<number | null>(null);
  const accounts = useAccounts().data ?? [];
  // Rates typed per purchase, each under its own currency, and the ones a save could not find.
  const [typedRates, setTypedRates] = useState<Record<number, Record<string, string>>>({});
  const [missingRates, setMissingRates] = useState<Record<number, readonly string[]>>({});
  const [asides, setAsides] = useState<Record<number, AsideState>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [pickingCurrency, setPickingCurrency] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const change = (patch: Partial<HoldingDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPurchase = (index: number, patch: Partial<HoldingPurchase>) =>
    setDraft((d) => ({ ...d, purchases: d.purchases.map((row, i) => (i === index ? { ...row, ...patch } : row)) }));

  const payerIds = draft.purchases.map((purchase) => holdingPayer(purchase.moneyId, draft.brokerChoice, brokers));
  const { payers, pays, ready: daysReady } = usePurchasePays(
    draft.purchases.map((purchase, index) => ({ on: purchase.on, moneyId: payerIds[index]! })),
    accounts,
    today,
    security.currency,
  );
  const moving = payerIds.map((payer, index) => movesAccount({ moneyId: payer }, pays[index]));
  const goalNames = useGoals().data ?? [];
  // "For Hajj fund" under Paid with: the buy goes to the goal whose money waits in the account (owner, 28 Nov 2026).
  const goalHints = payerIds.map((_, index) => {
    const goalId = moving[index] ? pays[index]?.goalId : null;
    const name = goalId ? goalNames.find((goal) => goal.id === goalId)?.name : undefined;
    return name ? forGoal(name) : undefined;
  });
  const lotted = (security.lotSize ?? 1) > 1;
  const foreign = security.currency !== ws.baseCurrency;

  /** A purchase as Save would send it, or null while it cannot be read yet: its door and its preview read it. */
  const plannedOf = (index: number): PlannedHoldingBuy | null => {
    try {
      return picked ? planHoldingBuy(picked, draft, index, today, payerIds[index]!, pays[index]) : null;
    } catch {
      return null;
    }
  };
  const plan = (() => {
    try {
      return picked ? planAddHolding(picked, draft, today, payerIds, pays) : null;
    } catch {
      return null;
    }
  })();
  const needsOf = (index: number) => tradeRateNeeds(security.currency, moving[index] ? (pays[index]?.cashCurrency ?? security.currency) : security.currency, ws.baseCurrency);
  const rateLabelOf = (index: number) => (currency: string) => (needsOf(index).dayRates.length > 1 ? `${currency} rate that day` : 'Rate that day');
  const asidesReady = moving.every((moves, index) => !moves || asides[index]?.ready === true);

  // The ✓ in the bar saves, as Add asset's does; it waits for a whole plan and each purchase's set-aside question.
  const ready = plan !== null && asidesReady && daysReady && !busy;
  useEffect(() => {
    onConfirm({ disabled: !ready, run: () => form.current?.requestSubmit() });
    return () => onConfirm(null);
  }, [ready, onConfirm]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!asidesReady || !daysReady) return;
    setError(null);
    setBusy(true);
    try {
      if (!picked) throw new Error('Choose a ticker');
      const planned = planAddHolding(picked, draft, today, payerIds, pays);
      const buys: Omit<RecordTradeInput, 'accountId' | 'kind'>[] = [];
      for (const { index, buy, cashCurrency } of planned.buys) {
        const ratesToBase = await tradeRatesForSave({
          database, ws, input: { ...buy, accountId: '', kind: 'buy' }, holdingCurrency: security.currency, cashCurrency,
          needsRate: null, manualRate: '', typedRates: typedRates[index] ?? {}, resolveRates, where: rateLabelOf(index),
          onMissing: (currency) => setMissingRates((was) => ({ ...was, [index]: [...(was[index] ?? []).filter((c) => c !== currency), currency] })),
        });
        buys.push({ ...buy, ratesToBase, ...(buy.cashAccountId ? { setAside: asides[index]?.choice ?? null } : {}) });
      }
      // Oldest first, as a holding's buys are kept.
      buys.sort((a, b) => (a.occurredOn < b.occurredOn ? -1 : a.occurredOn > b.occurredOn ? 1 : 0));
      const [first = null, ...more] = buys;
      const result = await addHolding(database, ws, { security: planned.security, broker: planned.broker, buy: first, moreBuys: more, charge: charge ? { ref: charge.ref, cashAccountId: charge.cashAccountId } : null });
      await invalidate();
      await navigate({ to: '/net-worth/investments/security/$securityId', params: { securityId: result.securityId } });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const label = security.ticker ?? security.name;
  return (
    // Still a real `<form>`: Enter in any box saves, as the ✓ does.
    <form ref={form} onSubmit={submit}>
      <InsetGroup>
        <InsetRow
          title="Ticker"
          value={picked ? label : 'Choose'}
          subtitle={picked ? [security.ticker ? security.name : null, security.market || null, security.currency].filter(Boolean).join(' · ') : undefined}
          onClick={onTicker}
        />
      </InsetGroup>

      <InsetGroup>
        <SelectRow
          label="Broker"
          value={draft.brokerChoice}
          onChange={(e) => {
            setBrokerTouched(true);
            change({ brokerChoice: e.target.value });
          }}
        >
          {brokers.map((b) => (
            <option key={b.id} value={b.id}>{`${b.name}${heldAt[b.id] ? ` · held ${formatUnits(heldAt[b.id]!)}` : ''}`}</option>
          ))}
          <option value={NEW_BROKER}>Another broker…</option>
        </SelectRow>
        {draft.brokerChoice === NEW_BROKER ? (
          <TextRow label="Broker name" value={draft.brokerName} onChange={(e) => change({ brokerName: e.target.value })} placeholder="Required" required />
        ) : null}
        {draft.brokerChoice === NEW_BROKER ? (
          <PickerRow label="Its currency" value={draft.brokerCurrency} onOpen={() => setPickingCurrency(true)} />
        ) : null}
      </InsetGroup>

      {draft.purchases.map((purchase, index) => {
        const pay = pays[index];
        const payer = payers[index];
        const moves = moving[index] === true;
        const card = moves && pay?.isCard === true;
        const needs = needsOf(index);
        const planned = plannedOf(index);
        const input: RecordTradeInput | null = planned ? { ...planned.buy, accountId: '', kind: 'buy' } : null;
        const total = totalOf(purchase, security.lotSize, security.currency);
        const typed = typedRates[index] ?? {};
        // Every rate it needs when what paid is in another currency, else only one the save could not find.
        const rateRows = needs.charged ? needs.dayRates : needs.dayRates.filter((c) => (missingRates[index] ?? []).includes(c) || (typed[c] ?? '') !== '');
        let occurredOn = today;
        try {
          occurredOn = acquiredOn(purchase.on, today).on;
        } catch {
          // No year yet: today's rate stands in for the preview.
        }
        return (
          <div key={index}>
            {/* One group a purchase: Paid with says whether an account pays — no tabs, no footer. */}
            <InsetGroup header={index === 0 ? 'Purchase' : `Purchase ${index + 1}`} footer={card ? 'Paid with a card: the card owes it now; paying the card later is a transfer.' : undefined}>
              <AcquiredRow label="Date" value={purchase.on} onChange={(on) => setPurchase(index, { on })} />
              {/* With nothing to pay from yet — a broker not opened yet has no cash — ✓ waits on this row, so it says so. */}
              <PaidWithRow
                moneyId={payerIds[index]!}
                cardId={purchase.cardId}
                payer={payer}
                past={pay?.past === true}
                index={index}
                hint={payerIds[index] === '' && index === 0 ? (draft.brokerChoice === NEW_BROKER ? 'A broker not opened yet has no cash to pay from: choose what paid for it.' : 'Choose what paid for it.') : goalHints[index]}
                onOpen={() => setPaying(index)}
              />
              <TextRow
                label={lotted ? 'Lots' : 'Shares'}
                info={lotted ? `${security.lotSize} shares a lot.` : undefined}
                value={purchase.quantity}
                onChange={(e) => setPurchase(index, { quantity: e.target.value })}
                inputMode="decimal"
                placeholder="Quantity"
              />
              <MoneyRow label="Price per share" value={purchase.price} onChange={(price) => setPurchase(index, { price })} currency={security.currency} />
              <ReadOnlyRow label="Total" value={total === null ? null : formatMinor(total, security.currency)} />
              <MoneyRow label="Fee" value={purchase.fee} onChange={(fee) => setPurchase(index, { fee })} currency={security.currency} placeholder="None" />
              {moves && needs.charged && pay ? (
                <MoneyRow label={`Charged in ${pay.cashCurrency}`} value={purchase.charged} onChange={(charged) => setPurchase(index, { charged })} currency={pay.cashCurrency} placeholder="Amount" />
              ) : null}
              {rateRows.map((currency) => (
                <TextRow
                  key={currency}
                  label={rateLabelOf(index)(currency)}
                  hint={ratePreview(typed[currency] ?? '', currency, ws.baseCurrency) ?? `${ws.baseCurrency} per 1 ${currency}`}
                  {...rateInput(typed[currency] ?? '', (rate) => setTypedRates((was) => ({ ...was, [index]: { ...(was[index] ?? {}), [currency]: rate } })))}
                  inputMode="decimal"
                  placeholder="Rate"
                />
              ))}
              {/* A share in another currency: the rate its cost is filed at, in the workspace's money, for the tax report. */}
              {foreign && rateRows.length === 0 ? (
                <CostInBase input={input} holdingCurrency={security.currency} cashCurrency={planned?.cashCurrency ?? security.currency} occurredOn={occurredOn} />
              ) : null}
            </InsetGroup>
            <CardPointsBox details={{ draft: purchase, change: (patch) => setPurchase(index, patch) }} accounts={accounts} show={card} />
            {moves ? <PurchaseSetAside door={input ? tradeDoor(input) : null} onState={(state) => setAsides((was) => ({ ...was, [index]: state }))} /> : null}
          </div>
        );
      })}
      <InsetGroup>
        {/* A later purchase starts paid with what the one above it was, so several old ones are quick to add. */}
        <InsetRow
          title="Add another purchase"
          action
          onClick={() => change({ purchases: [...draft.purchases, emptyHoldingPurchase(today, payerIds.at(-1) ?? '')] })}
        />
      </InsetGroup>

      <ErrorBox error={error} />
      {paying !== null && draft.purchases[paying] && (
        <PaidWithSheet
          moneyId={payerIds[paying]!}
          cardId={draft.purchases[paying].cardId}
          accounts={accounts}
          // Another account starts its charged figure and its card facts over, as Trade's Paid with does.
          onPick={(moneyId, isCard, cardId) => {
            setError(null);
            setMissingRates((was) => ({ ...was, [paying]: [] }));
            setPurchase(paying, { moneyId, cardId, charged: '', ...(isCard ? {} : { spendCategoryId: '', mcc: '' }) });
          }}
          onClose={() => setPaying(null)}
        />
      )}
      {pickingCurrency && <CurrencySheet value={draft.brokerCurrency} baseCurrency={ws.baseCurrency} onPick={(brokerCurrency) => change({ brokerCurrency })} onClose={() => setPickingCurrency(false)} />}
    </form>
  );
}
