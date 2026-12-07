import { type CouponsPerYear, parseRate } from '@expanses/core';
import { type BondCouponRow, removeBondCoupon, saveBondCoupon } from '@expanses/db';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { useAccounts, useInvalidateAll } from '../../lib/queries';
import { InsetGroup, InsetRow, SelectRow, SwitchRow, TextRow } from '../../ui/native';
import { errorHint } from './AssetSettings';
import { institutionOf, sameInstitution } from './institutions';
import { useAssetProfiles, useBondCoupons } from './queries';
import { accountChoiceName } from '../../lib/account-name';

const PAID: { perYear: CouponsPerYear; label: string }[] = [
  { perYear: 12, label: 'Monthly' },
  { perYear: 4, label: 'Every 3 months' },
  { perYear: 2, label: 'Every 6 months' },
  { perYear: 1, label: 'Yearly' },
];

/** Where a coupon can be paid into: a money account that is not a pocket's parent. */
const PAID_INTO = new Set(['bank', 'savings', 'fund', 'ewallet', 'cash']);

const percent = (bps: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(bps / 100);

/**
 * A bond's coupon, on its Settings: the rate a year, how often and from when it pays, when it matures, the tax withheld,
 * where it is paid into, and whether the app records it on the day. Kept as soon as the rate and the next payment are
 * there; each row saves when it is left or changed, as the page's other rows do. The two dates save when left, not on
 * each change: a save remounts these rows (the key below), and on a phone the date wheel reports every turn of year or
 * month as a change, so saving then closed the picker before the month and day were chosen.
 */
export function CouponGroup({ accountId, heldAt }: { accountId: string; heldAt: string | null }) {
  const terms = useBondCoupons();
  if (!terms.data) return null;
  const saved = terms.data[accountId] ?? null;
  return <CouponRows key={`${accountId}-${saved ? JSON.stringify(saved) : ''}`} accountId={accountId} saved={saved} heldAt={heldAt} />;
}

function CouponRows({ accountId, saved, heldAt }: { accountId: string; saved: BondCouponRow | null; heldAt: string | null }) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const accounts = useAccounts().data ?? [];
  const profiles = useAssetProfiles().data ?? [];
  const places = accounts.filter((a) => a.kind === 'asset' && PAID_INTO.has(a.subtype) && a.archivedAt === null && a.id !== accountId);
  // Paid into an account at the institution the bond is held at, when there is one: a bond at Bank Mandiri pays there.
  const atTheSamePlace = places.find((a) => sameInstitution(institutionOf(a, profiles.find((p) => p.accountId === a.id)), heldAt))?.id ?? '';
  const [rate, setRate] = useState(saved ? percent(saved.rateBps) : '');
  const [perYear, setPerYear] = useState<CouponsPerYear>(saved?.perYear ?? 12);
  const [nextOn, setNextOn] = useState(saved?.nextOn ?? '');
  const [maturesOn, setMaturesOn] = useState(saved?.maturesOn ?? '');
  const [tax, setTax] = useState(saved ? percent(saved.taxBps) : '10');
  const [cashAccountId, setCashAccountId] = useState(saved?.cashAccountId ?? atTheSamePlace);
  const [auto, setAuto] = useState(saved?.auto ?? true);
  const [error, setError] = useState<unknown>(null);

  /** Saves what is on screen, with one row's new value, once the rate and the next payment are there. */
  async function save(patch: Partial<{ rate: string; perYear: CouponsPerYear; nextOn: string; maturesOn: string; tax: string; cashAccountId: string; auto: boolean }> = {}) {
    const now = { rate, perYear, nextOn, maturesOn, tax, cashAccountId, auto, ...patch };
    setError(null);
    if (!now.rate.trim() || !now.nextOn) return;
    try {
      await saveBondCoupon(database, ws, {
        accountId,
        rateBps: Math.round(parseRate(now.rate) * 100),
        perYear: now.perYear,
        nextOn: now.nextOn,
        maturesOn: now.maturesOn || null,
        taxBps: Math.round(parseRate(now.tax.trim() || '0') * 100),
        cashAccountId: now.cashAccountId || null,
        auto: now.auto,
      });
      await invalidate();
    } catch (e) {
      setError(e);
    }
  }

  const footer = !saved
    ? 'Kept once the rate and the next payment are in. With an account to pay into, the app records each coupon on its day, after the tax withheld.'
    : auto && !cashAccountId
      ? 'Choose an account to pay into, and the app records each coupon on its day.'
      : auto
        ? 'Recorded on its day into that account, after the tax withheld. It can be edited like any coupon.'
        : 'Not recorded by the app: record each coupon with Coupon on the bond’s page.';

  return (
    <>
      <InsetGroup header="Coupon" footer={footer}>
        <TextRow
          label="Rate (% a year)"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          onBlur={() => void save()}
          inputMode="decimal"
          placeholder="Required"
          hint={errorHint(error)}
        />
        <SelectRow
          label="Paid"
          value={String(perYear)}
          onChange={(e) => {
            const next = Number(e.target.value) as CouponsPerYear;
            setPerYear(next);
            void save({ perYear: next });
          }}
        >
          {PAID.map((p) => (
            <option key={p.perYear} value={p.perYear}>
              {p.label}
            </option>
          ))}
        </SelectRow>
        <TextRow
          label="Next payment on"
          type="date"
          value={nextOn}
          onChange={(e) => setNextOn(e.target.value)}
          onBlur={() => {
            if (nextOn !== (saved?.nextOn ?? '')) void save();
          }}
          info="Its day of the month is the day every payment falls on; a shorter month pays on its last day."
        />
        <TextRow
          label="Matures on"
          type="date"
          value={maturesOn}
          onChange={(e) => setMaturesOn(e.target.value)}
          onBlur={() => {
            if (maturesOn !== (saved?.maturesOn ?? '')) void save();
          }}
        />
        <TextRow label="Tax withheld (%)" value={tax} onChange={(e) => setTax(e.target.value)} onBlur={() => void save()} inputMode="decimal" placeholder="None" />
        <SelectRow
          label="Paid into"
          value={cashAccountId}
          onChange={(e) => {
            setCashAccountId(e.target.value);
            void save({ cashAccountId: e.target.value });
          }}
        >
          <option value="">Not set</option>
          {places.map((place) => (
            <option key={place.id} value={place.id}>
              {accountChoiceName(place)}
            </option>
          ))}
        </SelectRow>
        <SwitchRow
          label="Record it automatically"
          checked={auto}
          onChange={(on) => {
            setAuto(on);
            void save({ auto: on });
          }}
        />
      </InsetGroup>
      {saved && (
        <InsetGroup>
          <InsetRow
            plain
            title="Remove coupon terms"
            action
            onClick={() =>
              void (async () => {
                await removeBondCoupon(database, ws, accountId);
                await invalidate();
              })()
            }
          />
        </InsetGroup>
      )}
    </>
  );
}
