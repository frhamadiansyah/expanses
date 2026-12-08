import { formatMinor } from '@expanses/core';
import { useApp } from '../../app/context';
import { Empty, ErrorBox } from '../../ui';
import { type GroupChild, Hero, InsetGroup, InsetRow, Panel, PushedTitle, SCREEN } from '../../ui/native';
import { useHeldRates } from '../accounts/queries';
import { NumberGrid } from '../networth/AssetDetailPage';
import { percentLabel } from '../networth/asset-page';
import { type GainLine, gainLossFrom } from '../networth/gain-loss';
import { useAssetValues } from '../networth/queries';
import { useTradeBook } from './IncomeTrades';

/** "+Rp 6.850.000", "−Rp 200.000": a gain or a loss with its sign, as a holding's own page writes it. */
export const signedMinor = (minor: number, currency: string) => `${minor < 0 ? '−' : '+'}${formatMinor(Math.abs(minor), currency)}`;

/**
 * What everything held has gained or lost against what it cost, on one page (owner, 8 Dec 2026: "where can I see total
 * profit & loss of my asset?"; mockup 2026-12-08-unrealised-pnl, A and B together). Opened from the line under the
 * Assets total. On top, the gain held now and what it is on, with the value now and what the year's sells realized
 * beside it; under it, each holding's cost, value and gain, the biggest first; a thing valued by an estimate is listed
 * apart and counted in nothing, because use or a guess moves its value, not a market (`gain-loss.ts`).
 */
export function GainLossPage() {
  const { ws } = useApp();
  const base = ws.baseCurrency;
  const values = useAssetValues();
  const held = useHeldRates((values.data ?? []).map((row) => row.currency), undefined, { behind: true });
  const book = useTradeBook();
  const result = values.data && held.data ? gainLossFrom(values.data, base, held.data.rates) : null;
  const total = result?.total;
  const realized = book.realized;

  return (
    <div className={SCREEN}>
      <PushedTitle title="Gain and loss" back="Assets" backTo="/net-worth/assets" />
      <ErrorBox error={values.error ?? held.error} />
      {result && result.held.length === 0 && result.others.length === 0 && <Empty>No investments yet. Shares, funds, bonds and gold show their gain here once bought.</Empty>}
      {result && result.held.length > 0 && total && (
        <Panel wide>
          {total.gainMinor === null ? (
            <p className="text-subheadline text-[var(--ph-warn)]">No {total.missing.join(', ')} rate yet, so the holdings cannot be added up. Each figure below is exact.</p>
          ) : (
            <div data-testid="gain-total" data-tone={total.gainMinor < 0 ? 'loss' : 'gain'}>
              <Hero
                label={total.gainMinor < 0 ? 'Loss, held now' : 'Gain, held now'}
                minor={Math.abs(total.gainMinor)}
                currency={base}
                direction={total.gainMinor < 0 ? 'out' : total.gainMinor > 0 ? 'in' : 'neutral'}
                approximate={total.converted}
                caption={total.costMinor ? `${percentLabel(total.gainMinor, total.costMinor)} on ${formatMinor(total.costMinor, base)} put in` : undefined}
              />
              <NumberGrid
                tiles={[
                  { label: 'Value now', value: formatMinor(total.valueMinor!, base) },
                  {
                    label: 'Realized this year',
                    value: `${realized.base > 0 ? '+' : ''}${formatMinor(realized.base, base)}${realized.others ? ` · ${realized.others}` : ''}`,
                    info: 'Gains and losses from sales this year, against what the units cost. Not in the figure above.',
                  },
                ]}
              />
            </div>
          )}
        </Panel>
      )}
      {result && result.held.length > 0 && (
        <InsetGroup header="By holding">
          {result.held.map((line) => (
            <GainRow key={line.accountId} line={line} />
          ))}
        </InsetGroup>
      )}
      {result && result.others.length > 0 && (
        <InsetGroup header="Other assets" footer="Valued by an estimate, not by a market, so not in the total above.">
          {result.others.map((line) => (
            <GainRow key={line.accountId} line={line} />
          ))}
        </InsetGroup>
      )}
    </div>
  );
}

/** One holding: its name, what it cost and is worth now under it, and its gain with the share of its cost at the end. */
function GainRow({ line, position }: { line: GainLine } & GroupChild) {
  const tone = line.gainMinor < 0 ? 'text-[var(--ph-alarm-tone)]' : line.gainMinor > 0 ? 'text-[var(--ph-up-tone)]' : 'text-[var(--ph-ink-3)]';
  return (
    <InsetRow
      to="/net-worth/assets/$accountId"
      params={{ accountId: line.accountId }}
      position={position}
      title={line.name}
      // Two short lines rather than one: a phone's row cut "Cost … · now …" off before the value it was there to say.
      subtitle={
        <>
          <span className="block truncate">Cost {formatMinor(line.costMinor, line.currency)}</span>
          <span className="block truncate">Now {formatMinor(line.valueMinor, line.currency)}</span>
        </>
      }
      value={
        <span className="flex flex-col items-end" data-testid={`gain-${line.accountId}`}>
          <span className={tone}>{line.gainMinor === 0 ? formatMinor(0, line.currency) : signedMinor(line.gainMinor, line.currency)}</span>
          {line.costMinor > 0 && line.gainMinor !== 0 && <span className={`text-footnote leading-[16px] ${tone}`}>{percentLabel(line.gainMinor, line.costMinor)}</span>}
        </span>
      }
      valueTone="ink"
    />
  );
}
