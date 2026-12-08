import { type CouponsPerYear, isoDate, parseRate } from '@expanses/core';
import { type BondCouponRow, recordDueCoupons, saveBondCoupon } from '@expanses/db';
import { Ban } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { useAccounts, useInvalidateAll } from '../../lib/queries';
import { InsetGroup, PickerRow, SelectRow, TextRow } from '../../ui/native';
import { assetKindTile } from '../ownables/catalogue-view';
import { MONEY_SECTIONS, treeKindOf } from '../transactions/account-tree';
import { ChoiceSheet } from '../transactions/ChoiceSheet';
import { errorHint } from './AssetSettings';
import { DayWheelRow } from './AssetRows';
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

/** Auto-record coupons' first choice: nothing recorded by the app. Not an account id (those are uuids). */
const OFF = 'off';

const percent = (bps: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(bps / 100);

/**
 * A bond's coupon, on its Settings (owner, 8 Dec 2026, docs/mockups/2026-12-08-bond-settings-labels.html): the rate per
 * year, how often it pays and its first coupon after the buy, when it matures, the tax withheld, and Auto-record coupons —
 * Off, or the account the app records each coupon into on its day. Kept as soon as the rate and the first coupon are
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
  // New terms record into an account at the institution the bond is held at, when there is one: a bond at Bank Mandiri pays there.
  const atTheSamePlace = places.find((a) => sameInstitution(institutionOf(a, profiles.find((p) => p.accountId === a.id)), heldAt))?.id ?? '';
  const [rate, setRate] = useState(saved ? percent(saved.rateBps) : '');
  const [perYear, setPerYear] = useState<CouponsPerYear>(saved?.perYear ?? 12);
  const [firstOn, setFirstOn] = useState(saved?.firstOn ?? '');
  const [maturesOn, setMaturesOn] = useState(saved?.maturesOn ?? '');
  const [tax, setTax] = useState(saved ? percent(saved.taxBps) : '10');
  // Auto-record coupons: Off, or the account. Terms with an account but recording off (as the switch could leave them) read Off.
  const [recordInto, setRecordInto] = useState(saved ? (saved.auto && saved.cashAccountId ? saved.cashAccountId : OFF) : atTheSamePlace || OFF);
  const [error, setError] = useState<unknown>(null);
  // The account Auto-record coupons names, while it is one still listed; Off otherwise.
  const recording = places.find((place) => place.id === recordInto) ?? null;
  // The Auto-record coupons sheet, open.
  const [picking, setPicking] = useState(false);

  /** Saves what is on screen, with one row's new value, once the rate and the first coupon are there. */
  async function save(patch: Partial<{ rate: string; perYear: CouponsPerYear; firstOn: string; maturesOn: string; tax: string; recordInto: string }> = {}) {
    const now = { rate, perYear, firstOn, maturesOn, tax, recordInto, ...patch };
    setError(null);
    if (!now.rate.trim() || !now.firstOn) return;
    try {
      await saveBondCoupon(database, ws, {
        accountId,
        rateBps: Math.round(parseRate(now.rate) * 100),
        perYear: now.perYear,
        firstOn: now.firstOn,
        maturesOn: now.maturesOn || null,
        taxBps: Math.round(parseRate(now.tax.trim() || '0') * 100),
        cashAccountId: now.recordInto === OFF ? null : now.recordInto,
        auto: now.recordInto !== OFF,
      });
      // Recorded at once, not at the next open: a first coupon moved earlier, or Auto-record just turned on, fills in
      // the coupons due (a payment that has one already is passed over).
      await recordDueCoupons(database, ws, isoDate());
      await invalidate();
    } catch (e) {
      setError(e);
    }
  }

  return (
    <>
      <InsetGroup header="Coupon" footer={saved ? undefined : 'Kept once the rate and the first coupon are in.'}>
        <TextRow
          label="Rate per year"
          value={rate}
          suffix="%"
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
        {/* Wheels, day · month · year, as iOS picks a date — not a calendar (owner, 8 Dec 2026). */}
        <DayWheelRow
          label="First coupon"
          value={firstOn}
          placeholder="Required"
          onChange={(iso) => {
            setFirstOn(iso);
            void save({ firstOn: iso });
          }}
          info="The first coupon after the buy. Every coupon from this date is recorded, at the units held on its day. Each falls on this day of the month, or a shorter month’s last day."
        />
        <DayWheelRow
          label="Maturity date"
          value={maturesOn}
          optional
          onChange={(iso) => {
            setMaturesOn(iso);
            void save({ maturesOn: iso });
          }}
        />
        <TextRow label="Tax withheld" value={tax} suffix="%" onChange={(e) => setTax(e.target.value)} onBlur={() => void save()} inputMode="decimal" placeholder="None" />
        {/* A grouped sheet, as Deposit method is, rather than the phone's spinning wheel (owner, 8 Dec 2026). */}
        <PickerRow
          label="Auto-record coupons"
          // What on and off mean, behind the ⓘ rather than a line always under the group (owner, 8 Dec 2026).
          info="On: each coupon is recorded on its day into this account, after the tax withheld, and can be edited like any coupon. Off: record each coupon with Coupon on the bond’s page."
          value={recording ? accountChoiceName(recording) : 'Off'}
          onOpen={() => setPicking(true)}
          testId="auto-record-coupons"
        />
      </InsetGroup>
      {picking && (
        <ChoiceSheet
          title="Auto-record coupons"
          value={recordInto}
          groups={[
            { choices: [{ value: OFF, label: 'Off', glyph: <Ban size={15} aria-hidden /> }] },
            ...MONEY_SECTIONS.map((section) => ({
              title: section.title,
              choices: places
                .filter((place) => treeKindOf(place.subtype) === section.key)
                .map((place) => {
                  const Glyph = assetKindTile('liquid', place.subtype);
                  return { value: place.id, label: accountChoiceName(place), caption: place.currency ?? undefined, glyph: <Glyph size={15} aria-hidden /> };
                }),
            })),
          ]}
          footer="Each coupon is recorded into this account on its day."
          onPick={(next) => {
            setRecordInto(next);
            void save({ recordInto: next });
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}
