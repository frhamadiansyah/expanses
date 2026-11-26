import { groupedMajorString, groupTypedAmount, PAYDAY_POT_SOURCES, type PaydayPotSource, PAYDAY_WEEKENDS, type PaydayWeekend, parseGroupedMajor } from '@expanses/core';
import { phonesBehindPayday, phonesBehindPaydayPot, saveUntilPayday, UntilPaydayError } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { useBack } from '../../app/BackHeader';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, PushedTitle, SCREEN, SelectRow, SwitchRow, TextRow } from '../../ui/native';
import { useOpenBookReadOnly } from '../sharing/queries';
import { paydayLabel, POT_SOURCE_LABELS, WEEKEND_LABELS } from './until-payday-model';
import { usePaydayPot, useUntilPaydaySettings } from './until-payday-queries';
import { potMadeOfRows } from './UntilPaydayPot';

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

interface Draft {
  day: number | null;
  weekend: PaydayWeekend;
  potSource: PaydayPotSource;
  potText: string;
  leaveOutBills: boolean;
  leaveOutEvents: boolean;
}

/** The pot as typed, in minor units, or null while it is empty or not a figure. */
export function typedPot(text: string, currency: string): number | null {
  if (text.trim() === '') return null;
  try {
    const minor = parseGroupedMajor(text, currency);
    return minor >= 0 ? minor : null;
  } catch {
    return null;
  }
}

/**
 * `/wallet/payday/settings` — Until payday's settings, typed once (S1, owner 26 Nov 2026): the payday as a day of the
 * month and what happens when it falls on a weekend, the pot each payday, and whether bills and trips & events are left
 * out of it. Save keeps them for the workspace — in a shared workspace both phones read the same pot.
 *
 * The pot is Manual (typed here) or Automatic (0137): left after the plan, its parts listed under "Made of", each
 * opening the Budget page's Plan tab. With Automatic, Exclude bills is not asked: bills were taken off up front.
 */
export function UntilPaydaySettingsPage() {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const fromWallet = useSearch({ from: '/wallet/payday/settings' }).from === 'wallet';
  const goBack = useBack(fromWallet ? '/wallet' : '/wallet/payday');
  const readOnly = useOpenBookReadOnly();
  const saved = useUntilPaydaySettings();
  const behind = useQuery({ queryKey: ['payday-behind', ws.bookId ?? null], enabled: !!ws.bookId, queryFn: () => phonesBehindPayday(database, ws.bookId!) });
  const behindPot = useQuery({ queryKey: ['payday-pot-behind', ws.bookId ?? null], enabled: !!ws.bookId, queryFn: () => phonesBehindPaydayPot(database, ws.bookId!) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const currency = ws.baseCurrency;

  const kept = saved.data?.settings ?? null;
  const shown: Draft = draft ?? {
    day: kept?.day ?? null,
    weekend: kept?.weekend ?? 'before',
    potSource: kept?.potSource ?? 'manual',
    // An Automatic pot never typed reads 0: the field starts empty rather than at nought.
    potText: kept && (kept.potSource === 'manual' || kept.potMinor > 0) ? groupedMajorString(kept.potMinor, currency) : '',
    leaveOutBills: kept?.leaveOutBills ?? true,
    leaveOutEvents: kept?.leaveOutEvents ?? true,
  };
  const set = (change: Partial<Draft>) => setDraft({ ...shown, ...change });
  const pot = typedPot(shown.potText, currency);
  const automatic = shown.potSource === 'automatic';
  const complete = shown.day !== null && (automatic || pot !== null);
  const madeOf = usePaydayPot(shown.day, shown.weekend, automatic);

  const save = async () => {
    if (!complete || busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveUntilPayday(database, ws, {
        day: shown.day!,
        weekend: shown.weekend,
        potSource: shown.potSource,
        potMinor: pot,
        leaveOutBills: shown.leaveOutBills,
        leaveOutEvents: shown.leaveOutEvents,
      });
      await invalidate();
      goBack();
    } catch (caught) {
      setError(caught instanceof UntilPaydayError ? new Error(caught.message) : caught);
      setBusy(false);
    }
  };

  const names = behind.data ?? [];
  // Automatic only: the phones that read Until payday but not yet the pot's source, so still count the typed pot.
  const potNames = automatic ? (behindPot.data ?? []).filter((name) => !names.includes(name)) : [];
  const off = readOnly || busy || !saved.isSuccess;
  return (
    <div className={SCREEN}>
      <PushedTitle
        title="Until payday"
        back={fromWallet ? 'Wallet' : 'Until payday'}
        onBack={goBack}
        actions={[{ key: 'save', label: 'Save', glyph: <Check size={20} aria-hidden />, disabled: off || !complete, run: () => void save() }]}
      />
      <ErrorBox error={error} />
      <InsetGroup footer="A month shorter than the payday pays on its last day.">
        <SelectRow label="Payday" value={shown.day === null ? '' : String(shown.day)} disabled={off} onChange={(event) => set({ day: Number(event.target.value) })} data-testid="payday-day">
          {shown.day === null && <option value="">Choose</option>}
          {DAYS.map((day) => (
            <option key={day} value={day}>
              {paydayLabel(day)}
            </option>
          ))}
        </SelectRow>
        <SelectRow label="On a weekend" value={shown.weekend} disabled={off} onChange={(event) => set({ weekend: event.target.value as PaydayWeekend })} data-testid="payday-weekend">
          {PAYDAY_WEEKENDS.map((rule) => (
            <option key={rule} value={rule}>
              {WEEKEND_LABELS[rule]}
            </option>
          ))}
        </SelectRow>
      </InsetGroup>
      <InsetGroup footer={automatic ? undefined : 'Money for flexible spending from one payday to the next.'}>
        <SelectRow label="Pot" value={shown.potSource} disabled={off} onChange={(event) => set({ potSource: event.target.value as PaydayPotSource })} data-testid="payday-pot-source">
          {PAYDAY_POT_SOURCES.map((source) => (
            <option key={source} value={source}>
              {POT_SOURCE_LABELS[source]}
            </option>
          ))}
        </SelectRow>
        {!automatic && (
          <TextRow
            label="Pot each payday"
            inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
            autoComplete="off"
            placeholder="Amount"
            prefix={currency}
            value={shown.potText}
            disabled={off}
            onChange={(event) => set({ potText: groupTypedAmount(event.target.value, currency) })}
            data-testid="payday-pot"
          />
        )}
      </InsetGroup>
      {automatic && (
        <InsetGroup header="Made of" footer="The figures come from the Budget page's Plan tab.">
          {shown.day === null ? (
            <InsetRow title={<span className="text-[var(--ph-ink-3)]">Choose a payday first</span>} chevron={false} testId="payday-pot-no-day" />
          ) : madeOf.data ? (
            potMadeOfRows(madeOf.data, currency, true)
          ) : (
            <InsetRow title={<span className="text-[var(--ph-ink-3)]">Working out</span>} chevron={false} />
          )}
        </InsetGroup>
      )}
      <ErrorBox error={madeOf.error} />
      <InsetGroup
        footer={
          <>
            {automatic ? 'Bills are taken off the pot up front. Spending on what is excluded is not taken from it.' : 'The pot stays as typed. Spending on what is excluded is not taken from it.'}
            {names.length > 0 && (
              <span className="mt-[6px] block" data-testid="payday-behind">
                {names.join(', ')} {names.length === 1 ? 'shows' : 'show'} no Until payday until updated.
              </span>
            )}
            {potNames.length > 0 && (
              <span className="mt-[6px] block" data-testid="payday-pot-behind">
                {potNames.join(', ')} {potNames.length === 1 ? 'keeps' : 'keep'} the Manual pot until updated.
              </span>
            )}
          </>
        }
      >
        {!automatic && <SwitchRow label="Exclude bills" checked={shown.leaveOutBills} disabled={off} onChange={(leaveOutBills) => set({ leaveOutBills })} testId="payday-leave-out-bills" />}
        <SwitchRow label="Exclude events" checked={shown.leaveOutEvents} disabled={off} onChange={(leaveOutEvents) => set({ leaveOutEvents })} testId="payday-leave-out-events" />
      </InsetGroup>
    </div>
  );
}
