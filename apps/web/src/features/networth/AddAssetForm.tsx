import { ASSET_FAMILIES, ASSET_ITEMS, goldBrandMatches, groupTypedAmount, isoDate, tradeRateNeeds } from '@expanses/core';
import { type AccountRow, isPastDefault, type OpenAssetInput, openAsset, openDebtBalance, type SetAsideChoice } from '@expanses/db';
import { CircleDashed, CreditCard } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { useAccounts, useInvalidateAll, useResolveRates } from '../../lib/queries';
import { openingRateFor, ratePreview } from '../../lib/rates';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, PickerRow, SelectRow, SwitchRow, TextRow } from '../../ui/native';
import { useOpeningDays } from '../accounts/queries';
import { type Door, tradeDoor } from '../goals/set-aside-question';
import { useSetAside } from '../goals/SetAsideQuestion';
import { assetKindTile } from '../ownables/catalogue-view';
import { tradeMoneyChoices } from '../transactions/buy-in-form';
import { PastBadge } from '../transactions/PastBadge';
import { PaymentSheet } from '../transactions/PaymentSheet';
import {
  byMoneyItem, type BuyPayment, chosenItem, emptyDraft, emptyPurchase, followPayer, movesAccount, type NewAssetDraft, needsEstimate, needsPurchases, NOT_RECORDED,
  paidByAccount, planNewAsset, planPurchase, type PlannedPurchase, type PurchaseDraft,
} from './add-asset';
import { acquiredOn } from './acquired';
import { AcquiredRow, MoneyRow } from './AssetRows';
import { CardPointsBox } from './trade-sheet-parts';
import { tradeRatesForSave } from './trade-money';
import { useShareOnAdd } from '../sharing/ShareWithHousehold';
import { SuggestRow } from '../ownables/CashAccountForm';
import { brokerChoices } from '../investments/add-holding';
import { type InstitutionChoice, InstitutionSheet } from './InstitutionSheet';
import { institutionChoices } from './institutions';
import { useAssetProfiles } from './queries';
import { brokerNameOf } from '../../lib/account-name';

/** Everything the five families name, so what is left over in `ASSET_ITEMS` is the legacy entry alone. */
const IN_A_FAMILY = new Set(ASSET_FAMILIES.flatMap((family) => family.items.map((item) => item.id)));
const LEGACY_ITEMS = ASSET_ITEMS.filter((item) => !IN_A_FAMILY.has(item.id));

/**
 * The form behind both ways of adding an asset: the inline one on the Assets page, which still asks "What is it?"
 * itself, and the picker at /net-worth/assets/new, which has already chosen and passes the item in.
 *
 * The catalogue decides everything that follows the choice — how it is valued, which fields appear, which tax
 * table it files under — so this form only draws what the chosen item asks for. What the tax report's table asks of
 * it (make, plate, ownership…) waits for the asset's Edit screen: adding something only asks what it is worth.
 */
/** What the screen's ✓ needs from the form: whether it can save yet, and how to. */
export interface FormConfirm {
  disabled: boolean;
  run: () => void;
}

/** What a purchase's set-aside question has answered so far. */
interface AsideState {
  ready: boolean;
  choice: SetAsideChoice | null;
}

/**
 * One purchase's set-aside question, as on Trade: a buy taking more than is free asks which goal paid. A component of
 * its own so each purchase paid from an account asks its own; what it has answered goes up to the form's save.
 */
function PurchaseSetAside({ door, onState }: { door: Door | null; onState: (state: AsideState) => void }) {
  const setAside = useSetAside(door);
  const said = JSON.stringify([setAside.ready, setAside.choice]);
  useEffect(() => onState({ ready: setAside.ready, choice: setAside.choice }), [said]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{setAside.node}</>;
}

/** The icon of what Paid with names, in a small circle, with the ✓ badge when the purchase leaves its balance alone. */
function PayerGlyph({ account, past }: { account: AccountRow | undefined; past: boolean }) {
  const Glyph = !account ? CircleDashed : account.subtype === 'credit_card' ? CreditCard : assetKindTile('liquid', account.subtype);
  return (
    <span className="relative flex size-[24px] items-center justify-center rounded-full bg-[var(--ph-fill)] text-[var(--ph-ink-2)]">
      <Glyph size={13} aria-hidden />
      {/* Dated before this account was added: the ✓ past purchases wear elsewhere, and no words (owner, 22 Nov 2026). */}
      {past ? <PastBadge label={account?.subtype === 'credit_card' ? 'Paid off' : 'Balance stays'} testId="past-purchase-badge" /> : null}
    </span>
  );
}

export function AddAssetForm({ onDone, itemId, onConfirm, payWith }: {
  /** Saved: handed the new asset's account, so a screen may open it. */
  onDone: (accountId: string | null) => void;
  itemId?: string;
  /** The account Trade's Paid with had chosen: the purchase starts paid with it (owner, 27 Nov 2026). */
  payWith?: string;
  onConfirm?: (confirm: FormConfirm | null) => void;
}) {
  const { database, ws } = useApp();
  const accounts = useAccounts().data ?? [];
  const household = useShareOnAdd();
  const invalidate = useInvalidateAll();
  const resolveRates = useResolveRates();
  const today = isoDate();
  const [draft, setDraft] = useState<NewAssetDraft>(() => {
    const start = emptyDraft(itemId ?? 'fund', ws.baseCurrency, today);
    return payWith && start.purchases[0] ? { ...start, purchases: [{ ...start.purchases[0], moneyId: payWith }] } : start;
  });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // Which purchase's Paid with sheet is open, and the day rates typed for each purchase — each under its own currency.
  const [paying, setPaying] = useState<number | null>(null);
  const [dayRates, setDayRates] = useState<Record<number, Record<string, string>>>({});
  // A day rate the save could not find: its row is drawn to type it in, as Trade's own form asks one only then.
  const [missingRates, setMissingRates] = useState<Record<number, readonly string[]>>({});
  // Each purchase's set-aside answer, by its place in the list.
  const [asides, setAsides] = useState<Record<number, AsideState>>({});
  const form = useRef<HTMLFormElement>(null);
  // A fund's or bond's Institution, picked as on its page (owner, 25 Nov 2026): a broker's cash it links to, a place
  // typed by name, or none — and the sheet it is picked in.
  const [held, setHeld] = useState<InstitutionChoice>(null);
  const [pickingPlace, setPickingPlace] = useState(false);
  const profiles = useAssetProfiles();
  const brokers = brokerChoices(accounts);
  const heldAccount = held && 'accountId' in held ? accounts.find((account) => account.id === held.accountId) : undefined;
  // A broker's cash is named by its broker here, never by the custodian bank it is listed by among money.
  const heldName = held === null ? '' : 'accountId' in held ? (heldAccount ? brokerNameOf(heldAccount) : '') : held.name;

  const change = (patch: Partial<NewAssetDraft>) => setDraft((current) => ({ ...current, ...patch }));
  /** A different thing, or the same thing valued the other way: either one starts its own fields over. */
  const retarget = (id: string, typedInstead: boolean) =>
    setDraft((current) => ({ ...emptyDraft(id, current.currency, today, typedInstead), name: current.name, currencyByHand: current.currencyByHand }));

  const item = chosenItem(draft.itemId, draft.typedInstead);
  const owed = item.behaviour.opens === 'person';
  // Read off the catalogue, not the swapped item: the offer to type a value stands whichever way it is valued.
  const rawBehaviour = chosenItem(draft.itemId).behaviour;
  const canType = rawBehaviour.opens === 'holding' && rawBehaviour.orTyped === true;
  const buying = needsPurchases(draft.itemId, draft.typedInstead);
  const legacyCash = draft.itemId === 'cash';
  const heldItem = item.behaviour.opens === 'holding' && (item.behaviour.assetKind === 'fund' || item.behaviour.assetKind === 'bond');

  /*
   * One form, no New / Past purchase tabs (owner, 27 Nov 2026): each purchase's Paid with decides. An account pays as
   * Trade's Buy would; dated before the day that account is counted from (`isPastDefault`, the rule every past purchase
   * follows), it was bought before the account was added and its balance stays; "Not recorded", no account paid.
   */
  const payers = draft.purchases.map((purchase) => (paidByAccount(purchase) ? accounts.find((account) => account.id === purchase.moneyId) : undefined));
  const openingDays = useOpeningDays(payers);
  const pays: (BuyPayment | undefined)[] = draft.purchases.map((purchase, index) => {
    const account = payers[index];
    if (!account) return undefined;
    let on: string | null = null;
    try {
      on = acquiredOn(purchase.on, today).on;
    } catch {
      on = null;
    }
    return { cashCurrency: account.currency ?? draft.currency, isCard: account.subtype === 'credit_card', past: on !== null && isPastDefault(openingDays.of(account), on) };
  });
  // The holding takes the first purchase's account's currency unless it was set by hand, including an account carried
  // in from Trade, which is only known once the accounts have loaded (`followPayer`).
  const leadCurrency = buying ? (payers[0]?.currency ?? undefined) : undefined;
  useEffect(() => {
    if (leadCurrency) setDraft((current) => followPayer(current, leadCurrency));
  }, [leadCurrency]);
  /** What a purchase posts with, its rates and its set-aside door: read while typing, so null until it can be. */
  const plannedOf = (index: number): PlannedPurchase | null => {
    try {
      return planPurchase(draft, index, today, pays[index]);
    } catch {
      return null;
    }
  };
  const needsOf = (index: number) => {
    const purchase = draft.purchases[index]!;
    const cash = movesAccount(purchase, pays[index]) ? (pays[index]?.cashCurrency ?? draft.currency) : draft.currency;
    return tradeRateNeeds(draft.currency, cash, ws.baseCurrency);
  };
  /*
   * A purchase asks one row per day rate it needs — two when neither the holding nor what paid is in the base — each
   * typed under its own currency, so a rate typed for one is never filed as another's (fix round 1). Paid in the
   * holding's own currency (or by no account), the day rate is looked up and no row is drawn (owner, 27 Nov 2026), as
   * Trade asks one only when none is found; a row then shows for it.
   */
  const rateLabelOf = (index: number) => (currency: string) => (needsOf(index).dayRates.length > 1 ? `${currency} rate to ${ws.baseCurrency}` : `Rate to ${ws.baseCurrency}`);
  const setPurchase = (index: number, patch: Partial<PurchaseDraft>) =>
    setDraft((current) => ({ ...current, purchases: current.purchases.map((row, i) => (i === index ? { ...row, ...patch } : row)) }));
  // Only the purchases an account pays now ask the set-aside question; they wait on its answer.
  const moving = draft.purchases.map((purchase, index) => movesAccount(purchase, pays[index]));
  const asidesReady = moving.every((moves, index) => !moves || asides[index]?.ready === true);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (!asidesReady || !openingDays.ready) return;
      const plan = planNewAsset(draft, today, pays);
      // One rate for the whole opening, as before: typed (parseRate, checked, stored for that day) or resolved for the day.
      // A holding opens nothing against Opening Balances, so it asks none here: its purchases' rates come below.
      const openingRateToBase = await openingRateFor({ database, ws, currency: plan.account.currency, openedOn: plan.rateDate, openingBalanceMinor: plan.rateNeededMinor, typed: draft.openingRate, resolveRates });
      let opened: string | null = null;
      if (plan.person) {
        // Money owed is kept by the Lend & borrow ledger, which opens the account and its profile itself.
        const owed = await openDebtBalance(database, ws, {
          direction: plan.person.direction,
          personName: plan.person.personName,
          currency: plan.account.currency,
          balanceMinor: plan.person.balanceMinor,
          openedOn: plan.account.openedOn,
          coretaxCode: plan.person.coretaxCode,
          openingRateToBase,
        });
        await household.save([owed.id]);
        opened = owed.id;
      } else if (plan.profile) {
        // Each purchase with the rates Trade works out for it (spec §5.2), and, paid from an account now, its set-aside answer.
        const trades: OpenAssetInput['trades'][number][] = [];
        for (const planned of plan.trades) {
          const ratesToBase = await tradeRatesForSave({
            database, ws, input: { ...planned.input, accountId: '' }, holdingCurrency: plan.account.currency, cashCurrency: planned.cashCurrency,
            needsRate: null, manualRate: '', typedRates: dayRates[planned.index] ?? {}, resolveRates, where: rateLabelOf(planned.index),
            onMissing: (currency) => setMissingRates((was) => ({ ...was, [planned.index]: [...(was[planned.index] ?? []).filter((c) => c !== currency), currency] })),
          });
          trades.push({ ...planned.input, ratesToBase, ...(planned.input.cashAccountId ? { setAside: asides[planned.index]?.choice ?? null } : {}) });
        }
        // Oldest first, as a holding's buys are kept.
        trades.sort((a, b) => (a.occurredOn < b.occurredOn ? -1 : a.occurredOn > b.occurredOn ? 1 : 0));
        // All or nothing: a buy that cannot be recorded leaves no half-made holding behind.
        const asset = await openAsset(database, ws, {
          account: {
            name: plan.account.name,
            kind: 'asset',
            subtype: plan.account.subtype as 'investment' | 'property' | 'vehicle' | 'bank',
            currency: plan.account.currency,
            openingBalanceMinor: plan.account.openingBalanceMinor,
            openedOn: plan.account.openedOn,
            openingRateToBase,
          },
          // The Institution's name is the tax report's Nama institusi; a broker's cash picked is linked too.
          profile: heldItem && heldName ? { ...plan.profile, coretaxFields: { inst: heldName } } : plan.profile,
          heldAtAccountId: heldItem ? (heldAccount?.id ?? null) : null,
          acquired: plan.acquired,
          trades,
          valuation: plan.valuation,
        });
        await household.save([asset.accountId]);
        opened = asset.accountId;
      }
      await invalidate();
      onDone(opened);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const estimated = needsEstimate(draft.itemId, draft.typedInstead);
  const byMoney = byMoneyItem(draft.itemId, draft.typedInstead);
  // A bond is bought by its par value, at a price that is a share of it: its rows say so.
  const chosenBehaviour = chosenItem(draft.itemId, draft.typedInstead).behaviour;
  const byPar = chosenBehaviour.opens === 'holding' && chosenBehaviour.valuedBy === 'face';
  // Ready once it has a name and, where a year is asked, a year: the rest is optional or checked on save.
  // A purchase paid from an account also waits on its set-aside question, and every purchase on its account's start day.
  const ready = draft.name.trim() !== '' && (!(estimated || legacyCash) || draft.acquired.year.trim() !== '') && (!buying || (asidesReady && openingDays.ready));
  useEffect(() => {
    // `requestSubmit` rather than calling `submit` straight: the browser still checks `required` first.
    onConfirm?.({ disabled: busy || !ready, run: () => form.current?.requestSubmit() });
  }, [busy, ready, onConfirm]);
  useEffect(() => () => onConfirm?.(null), [onConfirm]);
  /** The currency's symbol tapped: set by hand, so it no longer follows the account that pays. */
  const setCurrency = (currency: string) => change({ currency, currencyByHand: true });

  // A currency other than the workspace's asks what it was worth when this was got, under the row that set it.
  const rateRow =
    draft.currency !== ws.baseCurrency ? (
      <TextRow
        label={`Rate to ${ws.baseCurrency}`}
        aria-label="Opening rate"
        hint={
          ratePreview(draft.openingRate, draft.currency, ws.baseCurrency) ??
          `What one ${draft.currency} was worth when this was acquired. The ledger needs it to hold one running total; the tax report uses the KMK rate instead.`
        }
        value={draft.openingRate}
        onChange={(e) => change({ openingRate: e.target.value })}
        inputMode="decimal"
        placeholder="Rate"
      />
    ) : null;

  /** A purchase's day-rate rows: every one it needs when what paid is in another currency, else only one not found. */
  const rateRowsOf = (index: number) => {
    const needs = needsOf(index);
    const typed = dayRates[index] ?? {};
    const shown = needs.charged ? needs.dayRates : needs.dayRates.filter((currency) => (missingRates[index] ?? []).includes(currency) || (typed[currency] ?? '') !== '');
    return shown.map((currency) => (
      <TextRow
        key={currency}
        label={rateLabelOf(index)(currency)}
        hint={ratePreview(typed[currency] ?? '', currency, ws.baseCurrency) ?? `What one ${currency} was worth that day. Left empty, it is looked up.`}
        value={typed[currency] ?? ''}
        onChange={(e) => setDayRates((was) => ({ ...was, [index]: { ...(was[index] ?? {}), [currency]: e.target.value } }))}
        inputMode="decimal"
        placeholder="Rate"
      />
    ));
  };

  /* No note under a chosen kind: how it is valued showed in the form as words like "par value × price" that only
     got in the way. Only the open picker, before a kind is chosen, says what choosing one does. */
  const footer = estimated || itemId !== undefined ? undefined : 'This sets how the value is worked out and which tax-report table it belongs to.';

  return (
    /* Still a real `<form>`: Enter in any box saves, exactly as it did when the button below was the submit. */
    <form ref={form} onSubmit={submit}>
      <InsetGroup header={itemId === undefined ? 'What is being added' : item.label} footer={footer}>
        {/* The picker route has already chosen; the Assets page asks here, as it always has. */}
        {itemId === undefined ? (
          <SelectRow label="What is it?" value={draft.itemId} onChange={(e) => retarget(e.target.value, false)}>
            {ASSET_FAMILIES.map((family) => (
              <optgroup key={family.id} label={family.label}>
                {family.items.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </optgroup>
            ))}
            <optgroup label="Money — better added as an account">
              {LEGACY_ITEMS.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </optgroup>
          </SelectRow>
        ) : null}
        {/* "Required" beside Current value's "Optional", as iOS's own label-left rows say it; the header names the kind. */}
        {/* Gold bullion offers its makers over the keyboard as the name is typed, as a bank account offers banks. */}
        {draft.itemId === 'gold' ? (
          <SuggestRow
            label="Name"
            stripLabel="Gold makers"
            value={draft.name}
            onChange={(name) => change({ name })}
            placeholder="Required"
            offers={(typed) => goldBrandMatches(typed, ws.baseCurrency === 'IDR')}
          />
        ) : (
          <TextRow label="Name" value={draft.name} onChange={(e) => change({ name: e.target.value })} placeholder="Required" required />
        )}
        {heldItem ? (
          <PickerRow label="Institution" value={heldName || null} placeholder="Not set" onOpen={() => setPickingPlace(true)} testId="institution-row" />
        ) : null}
        {canType ? (
          <SwitchRow label="I'd rather type what it is worth" checked={draft.typedInstead} onChange={(checked) => retarget(draft.itemId, checked)} />
        ) : null}
        {/* Something valued by what its owner says: when, what it cost, and what it is worth now, all here. */}
        {estimated ? <AcquiredRow value={draft.acquired} onChange={(acquired) => change({ acquired })} /> : null}
        {estimated ? (
          <MoneyRow label="Original cost" value={draft.cost} onChange={(cost) => change({ cost })} currency={draft.currency} base={ws.baseCurrency} onCurrency={setCurrency} placeholder="Amount" />
        ) : null}
        {estimated ? rateRow : null}
        {estimated || byMoney ? (
          <MoneyRow label="Current value" value={draft.estimate} onChange={(estimate) => change({ estimate })} currency={draft.currency} placeholder="Optional" />
        ) : null}
        {household.row}
      </InsetGroup>
      {draft.itemId === 'stock' && itemId === undefined && (
        <InsetGroup footer="Or type it in below, as before.">
          <InsetRow title="Find it by ticker" to="/net-worth/investments/new" />
        </InsetGroup>
      )}

      {buying &&
        draft.purchases.map((purchase, index) => {
          const pay = pays[index];
          const payer = payers[index];
          const moves = moving[index] === true;
          const card = moves && pay?.isCard === true;
          const needs = needsOf(index);
          const planned = moves ? plannedOf(index) : null;
          return (
            <div key={index}>
              {/* One group a purchase (owner, 27 Nov 2026): Paid with says whether an account pays — no tabs, no footer. */}
              <InsetGroup header={index === 0 ? 'Purchase' : `Purchase ${index + 1}`} footer={card ? 'Paid with a card: the card owes it now; paying the card later is a transfer.' : undefined}>
                <AcquiredRow label="Date" value={purchase.on} onChange={(on) => setPurchase(index, { on })} />
                {/* What pays comes before the figures: its currency is the one they are typed in. */}
                <PickerRow
                  label="Paid with"
                  value={purchase.moneyId === NOT_RECORDED ? 'Not recorded' : (payer?.name ?? null)}
                  placeholder="Account"
                  lead={purchase.moneyId === NOT_RECORDED || payer ? <PayerGlyph account={payer} past={pay?.past === true} /> : undefined}
                  onOpen={() => setPaying(index)}
                  testId={`paid-with-${index}`}
                />
                {/* A fund tracked by money is bought by amount: its units only if the fund app shows them. */}
                <TextRow
                  label={byMoney ? 'Units' : byPar ? 'Par value' : 'How much'}
                  value={purchase.units}
                  inputMode="decimal"
                  placeholder={byMoney ? 'Optional' : byPar ? 'Amount' : 'Quantity'}
                  suffix={item.behaviour.opens === 'holding' && item.behaviour.unitKind === 'grams' ? 'g' : undefined}
                  info={byPar ? 'Usually the same as the purchase value; it differs when bought on the secondary market.' : undefined}
                  // Par value is money: grouped as typed, like the Purchase value under it (owner, 27 Nov 2026).
                  onChange={(e) => setPurchase(index, { units: byPar ? groupTypedAmount(e.target.value, draft.currency) : e.target.value })}
                />
                {/* Before fees, as Trade asks it: the fee has a row of its own. One currency per holding: the first
                    purchase sets it, the rest only say it. */}
                <MoneyRow
                  label={byMoney ? 'Amount' : byPar ? 'Purchase value' : 'Cost'}
                  value={purchase.cost}
                  onChange={(cost) => setPurchase(index, { cost })}
                  currency={draft.currency}
                  base={ws.baseCurrency}
                  onCurrency={index === 0 ? setCurrency : undefined}
                />
                <MoneyRow label="Fee" value={purchase.fee} onChange={(fee) => setPurchase(index, { fee })} currency={draft.currency} placeholder="None" />
                {moves && needs.charged && pay ? (
                  <MoneyRow
                    label={`Charged in ${pay.cashCurrency}`}
                    value={purchase.charged}
                    onChange={(charged) => setPurchase(index, { charged })}
                    currency={pay.cashCurrency}
                    placeholder="Amount"
                  />
                ) : null}
                {rateRowsOf(index)}
              </InsetGroup>
              <CardPointsBox details={{ draft: purchase, change: (patch) => setPurchase(index, patch) }} accounts={accounts} show={card} />
              {moves ? (
                <PurchaseSetAside
                  door={planned ? tradeDoor({ ...planned.input }) : null}
                  onState={(state) => setAsides((was) => ({ ...was, [index]: state }))}
                />
              ) : null}
            </div>
          );
        })}
      {buying && (
        <InsetGroup>
          {/* A later purchase starts paid with what the one above it was, so several old ones are quick to add. */}
          <InsetRow
            title="Add another purchase"
            action
            onClick={() => change({ purchases: [...draft.purchases, emptyPurchase(today, draft.purchases.at(-1)?.moneyId ?? '')] })}
          />
        </InsetGroup>
      )}

      {/* Money owed leads with the person: what it is worth is whatever the ledger says they still owe. */}
      {owed && (
        <InsetGroup header="Who owes it">
          <TextRow label="Who" value={draft.personName} onChange={(e) => change({ personName: e.target.value })} placeholder="Name" />
          <MoneyRow label="Owed now" value={draft.cost} onChange={(cost) => change({ cost })} currency={draft.currency} base={ws.baseCurrency} onCurrency={setCurrency} />
          {rateRow}
        </InsetGroup>
      )}

      {legacyCash && (
        <InsetGroup header="The account">
          <AcquiredRow label="Opened" value={draft.acquired} onChange={(acquired) => change({ acquired })} />
          <MoneyRow label="Balance today" value={draft.cost} onChange={(cost) => change({ cost })} currency={draft.currency} base={ws.baseCurrency} onCurrency={setCurrency} />
          {rateRow}
        </InsetGroup>
      )}

      {owed ? (
        <p className="px-[4px] pb-[18px] text-[12.5px] leading-[16px] text-[var(--ph-ink-3)]">
          Owed money is kept under Lend &amp; borrow; its balance is what the report uses.
        </p>
      ) : null}

      <ErrorBox error={error} />
      {pickingPlace && (
        <InstitutionSheet
          brokers={brokers}
          linkedId={heldAccount?.id ?? null}
          bankOf={(id) => (profiles.data ?? []).find((row) => row.accountId === id)?.coretaxFields.inst?.trim() || null}
          typedName={held && 'name' in held ? held.name : ''}
          places={institutionChoices(accounts, profiles.data ?? [])}
          local={ws.baseCurrency === 'IDR'}
          onPick={(choice) => {
            setPickingPlace(false);
            setHeld(choice);
            // A broker's cash picked is where the first purchase is paid from, unless Paid with already says. It is
            // offered then even when it is not kept for spending, as an account already chosen always is (`canPayWith`).
            if (choice && 'accountId' in choice && draft.purchases[0] && !draft.purchases[0].moneyId) {
              setPurchase(0, { moneyId: choice.accountId, charged: '', spendCategoryId: '', mcc: '' });
            }
          }}
          onClose={() => setPickingPlace(false)}
        />
      )}
      {paying !== null && draft.purchases[paying] && (
        <PaymentSheet
          title="Paid with"
          options={tradeMoneyChoices(accounts, 'buy', draft.purchases[paying].moneyId)}
          accounts={accounts}
          chosenAccountId={draft.purchases[paying].moneyId}
          // Another account starts its charged figure and its card facts over, as Trade's Paid with does.
          // A new answer clears what the last save said was missing ("Choose what paid for it").
          onPick={(option) => {
            setError(null);
            setPurchase(paying, { moneyId: option.accountId, charged: '', ...(accounts.find((a) => a.id === option.accountId)?.subtype === 'credit_card' ? {} : { spendCategoryId: '', mcc: '' }) });
          }}
          // No account paid: owned long ago, a gift, an inheritance.
          notRecorded={{ chosen: draft.purchases[paying].moneyId === NOT_RECORDED, onPick: () => {
            setError(null);
            setPurchase(paying, { moneyId: NOT_RECORDED, charged: '', spendCategoryId: '', mcc: '' });
          } }}
          onClose={() => setPaying(null)}
        />
      )}
    </form>
  );
}
