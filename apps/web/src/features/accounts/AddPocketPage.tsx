import { CURRENCIES, isoDate, takesPockets } from '@expanses/core';
import { addPocket, makeMultiCurrency, pocketParentIds } from '@expanses/db';
import { useNavigate, useParams } from '@tanstack/react-router';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { useAccounts, useInvalidateAll, useResolveRates } from '../../lib/queries';
import { amountInput, rateInput } from '../../lib/grouped-field';
import { openingRateFor, ratePreview } from '../../lib/rates';
import { Empty, ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, LargeTitle, PickerRow, SCREEN, TextRow } from '../../ui/native';
import { CurrencySheet } from '../currency/CurrencySheet';
import { pocketsOf, readPockets } from './pockets';

export function AddPocketPage() {
  const navigate = useNavigate();
  const { accountId = '' } = useParams({ strict: false }) as { accountId?: string };
  const loaded = useAccounts();
  const parent = (loaded.data ?? []).find((a) => a.id === accountId);
  const form = useRef<HTMLFormElement>(null);
  return (
    <div className={SCREEN}>
      <LargeTitle title="Add a currency" back={parent?.name ?? 'Account'} backTo="/accounts/$accountId" backParams={{ accountId }} />
      <AddCurrencyForm
        accountId={accountId}
        formRef={form}
        onAdded={(landing) => void navigate({ to: '/accounts/$accountId', params: { accountId: landing } })}
      />
      <InsetGroup>
        <InsetRow title="Add pocket" action onClick={() => form.current?.requestSubmit()} />
      </InsetGroup>
    </div>
  );
}

/**
 * A second (or next) currency for an account: on its own page, or as a sheet over the account where the header's ✓
 * submits it by `formId`. `onAdded` is handed the account to land on — this one, or the parent a plain current or
 * saving account now sits under.
 */
export function AddCurrencyForm({
  accountId,
  formId,
  formRef,
  onCanSave,
  onAdded,
}: {
  accountId: string;
  formId?: string;
  formRef?: RefObject<HTMLFormElement | null>;
  onCanSave?: (canSave: boolean) => void;
  onAdded: (landingAccountId: string) => void;
}) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const resolveRates = useResolveRates();
  const loaded = useAccounts();
  const accounts = loaded.data ?? [];
  const parent = accounts.find((a) => a.id === accountId);
  const hasPockets = pocketParentIds(accounts).has(accountId);
  // A plain current, saving or cash account takes a second currency too: it becomes an account with pockets, the
  // currency it already holds being the first of them.
  const plain = Boolean(parent && !hasPockets && !parent.parentId && takesPockets(parent.subtype));
  const taken = new Set(plain ? [parent!.currency] : pocketsOf(accountId, accounts).map((p) => p.currency));
  const offered = CURRENCIES.filter((c) => !taken.has(c.code));
  const [currency, setCurrency] = useState('');
  const [pickingCurrency, setPickingCurrency] = useState(false);
  const [balance, setBalance] = useState('');
  // The currency's opening is dated today: asking for a day made the sheet a form for backdating, which it is not.
  const openedOn = isoDate();
  const [rate, setRate] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const code = currency || offered[0]?.code || '';
  const usable = loaded.isSuccess && Boolean(parent) && (hasPockets || plain) && offered.length > 0;
  useEffect(() => onCanSave?.(usable && !busy), [onCanSave, usable, busy]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      // The one pocket reader: the balance is read at this pocket's exponent, never the account's or the base's.
      const [pocket] = readPockets([{ currency: code, balance, rate }]);
      const { openingBalanceMinor } = pocket!;
      const openingRateToBase = await openingRateFor({ database, ws, currency: code, openedOn, openingBalanceMinor, typed: pocket!.typedRate, resolveRates });
      const input = { currency: code, openingBalanceMinor, openedOn, openingRateToBase };
      let landing = accountId;
      if (plain) landing = (await makeMultiCurrency(database, ws, { accountId, ...input })).parent.id;
      else await addPocket(database, ws, { parentId: accountId, ...input });
      await invalidate();
      onAdded(landing);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (loaded.isSuccess && parent && !hasPockets && !plain) return <Empty>This account does not hold more than one currency, so it has no pockets.</Empty>;
  // Every currency taken: nothing to offer, so no form that would submit a pocket with no currency.
  if (offered.length === 0) return <Empty>This account already holds every currency.</Empty>;

  return (
    <form ref={formRef} id={formId} onSubmit={submit}>
      <ErrorBox error={error} />
      <InsetGroup className="!mb-0">
        <PickerRow label="Currency" value={code} onOpen={() => setPickingCurrency(true)} />
        <TextRow label={`Opening ${code}`} {...amountInput(balance, code, setBalance)} inputMode="decimal" placeholder="Amount" />
        {code !== ws.baseCurrency && (
          <TextRow
            label={`Rate: ${ws.baseCurrency} per 1 ${code}`}
            info="Leave it blank and the rate for the opening date is used."
            hint={ratePreview(rate, code, ws.baseCurrency) ?? undefined}
            {...rateInput(rate, setRate)}
            inputMode="decimal"
            placeholder="Auto"
          />
        )}
      </InsetGroup>
      {pickingCurrency && (
        <CurrencySheet
          value={code}
          baseCurrency={ws.baseCurrency}
          exclude={[...taken].filter((c): c is string => !!c)}
          onPick={(next) => {
            setCurrency(next);
            setRate('');
          }}
          onClose={() => setPickingCurrency(false)}
        />
      )}
    </form>
  );
}
