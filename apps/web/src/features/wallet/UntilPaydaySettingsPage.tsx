import { groupedMajorString, groupTypedAmount, PAYDAY_WEEKENDS, type PaydayWeekend, parseGroupedMajor } from '@expanses/core';
import { phonesBehindPayday, saveUntilPayday, UntilPaydayError } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { useBack } from '../../app/BackHeader';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { InsetGroup, PushedTitle, SCREEN, SelectRow, SwitchRow, TextRow } from '../../ui/native';
import { useOpenBookReadOnly } from '../sharing/queries';
import { paydayLabel, WEEKEND_LABELS } from './until-payday-model';
import { useUntilPaydaySettings } from './until-payday-queries';

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

interface Draft {
  day: number | null;
  weekend: PaydayWeekend;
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
 */
export function UntilPaydaySettingsPage() {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const fromWallet = useSearch({ from: '/wallet/payday/settings' }).from === 'wallet';
  const goBack = useBack(fromWallet ? '/wallet' : '/wallet/payday');
  const readOnly = useOpenBookReadOnly();
  const saved = useUntilPaydaySettings();
  const behind = useQuery({ queryKey: ['payday-behind', ws.bookId ?? null], enabled: !!ws.bookId, queryFn: () => phonesBehindPayday(database, ws.bookId!) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const currency = ws.baseCurrency;

  const kept = saved.data?.settings ?? null;
  const shown: Draft = draft ?? {
    day: kept?.day ?? null,
    weekend: kept?.weekend ?? 'before',
    potText: kept ? groupedMajorString(kept.potMinor, currency) : '',
    leaveOutBills: kept?.leaveOutBills ?? true,
    leaveOutEvents: kept?.leaveOutEvents ?? true,
  };
  const set = (change: Partial<Draft>) => setDraft({ ...shown, ...change });
  const pot = typedPot(shown.potText, currency);
  const complete = shown.day !== null && pot !== null;

  const save = async () => {
    if (!complete || busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveUntilPayday(database, ws, { day: shown.day!, weekend: shown.weekend, potMinor: pot!, leaveOutBills: shown.leaveOutBills, leaveOutEvents: shown.leaveOutEvents });
      await invalidate();
      goBack();
    } catch (caught) {
      setError(caught instanceof UntilPaydayError ? new Error(caught.message) : caught);
      setBusy(false);
    }
  };

  const names = behind.data ?? [];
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
      <InsetGroup footer="Money for flexible spending from one payday to the next.">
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
      </InsetGroup>
      <InsetGroup
        footer={
          <>
            Bills are paid from the money already moved out; trips have their own money.
            {names.length > 0 && (
              <span className="mt-[6px] block" data-testid="payday-behind">
                {names.join(', ')} {names.length === 1 ? 'shows' : 'show'} no Until payday until updated.
              </span>
            )}
          </>
        }
      >
        <SwitchRow label="Leave out bills" checked={shown.leaveOutBills} disabled={off} onChange={(leaveOutBills) => set({ leaveOutBills })} testId="payday-leave-out-bills" />
        <SwitchRow label="Leave out trips & events" checked={shown.leaveOutEvents} disabled={off} onChange={(leaveOutEvents) => set({ leaveOutEvents })} testId="payday-leave-out-events" />
      </InsetGroup>
    </div>
  );
}
