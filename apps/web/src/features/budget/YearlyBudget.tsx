import { FROM_BUDGET } from '../../app/from-search';
import { formatMinor, groupTypedAmount } from '@expanses/core';
import { saveExpectedYearlyIncome, setYearlyIncome, type YearlyBudgetRead } from '@expanses/db';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { selectFigure } from '../../lib/caret';
import { useAccounts, useInOpenBook, useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { barRadius, barThickness, swatchRadius, useChartShape } from '../../ui/chart-shape';
import { InsetGroup, InsetRow, Panel, PickerRow, TextRow } from '../../ui/native';
import { KeyboardStrip } from '../../ui/native/KeyboardStrip';
import { useCategorySetMembership } from '../categories/set-queries';
import { bareFigure } from '../networth/debt-rows';
import { CategoryCard } from '../transactions/CategoryPicker';
import { BudgetGauge, type GaugeWords } from '../transactions/BudgetGauge';
import { leftFigure } from './budget-tree';
import { BudgetHeading, BudgetTreeRow, PlanAddRow, PlanNoteRow } from './BudgetTree';
import { toggleFixedFold, useFixedFold } from './budget-fold';
import { YEARLY_BILLS_LABEL, YEARLY_BUDGETS_LABEL } from './plan-names';
import { useYearlyIncomeCategories } from './queries';
import { applyYearlyIncomeSave, countedFromGroups, countedFromSummary, tickChanges, toggleTick, type YearlyIncomeSave, yearlyIncomeDirty, yearlyIncomeSave } from './yearly-income-form';
import { monthsWords, yearlyIncomeText, yearlyPlanBox, yearlyPlanGroups, type YearlyPlanParent, yearlyPlanRowText, yearlyRowOpens, yearlyRowText } from './yearly-view';

type Mark = { icon: ReactNode; colour: string };

/**
 * The round button at the top right of the Budget page (owner, 3 Dec 2026, I2c): a calendar reading 1 on the monthly
 * page and 12 on the yearly one — what is open now — grey on both.
 */
export function CalendarGlyph({ figure }: { figure: '1' | '12' }) {
  return (
    <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden data-testid="budget-page-glyph" data-figure={figure}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
      <text x="12" y="19.2" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="currentColor" stroke="none" fontFamily="-apple-system,system-ui,sans-serif">
        {figure}
      </text>
    </svg>
  );
}

/** ‹ 2027 ›: the year the Yearly budget's Spending reads, at the top of its card. */
function YearPicker({ year, onYear }: { year: string; onYear: (year: string) => void }) {
  const arrow = 'ph-focus flex h-11 w-11 items-center justify-center rounded-full text-[var(--ph-ink-2)]';
  const step = (by: number) => onYear(String(Number(year) + by));
  return (
    <div className="relative z-10 -mx-2 -mt-2 flex items-center justify-between" data-testid="yearly-year-picker">
      <button type="button" className={arrow} aria-label="Previous year" onClick={() => step(-1)}>
        <ChevronLeft size={20} aria-hidden />
      </button>
      <span className="inline-flex min-h-9 items-center rounded-full bg-[var(--ph-fill)] px-4 text-subheadline font-semibold text-[var(--ph-ink)]" data-testid="yearly-year">
        {year}
      </span>
      <button type="button" className={arrow} aria-label="Next year" onClick={() => step(1)}>
        <ChevronRight size={20} aria-hidden />
      </button>
    </div>
  );
}

const YEAR_WORDS: GaugeWords = { left: 'Left after yearly costs', over: 'Over yearly income by', set: 'Yearly income', spent: 'Paid' };

/**
 * The Yearly budget's Spending (owner, 3 Dec 2026, Y2): ‹ year ›, then the gauge against the year's yearly income — green
 * what is left after the yearly costs, stripes what is still to pay, grey what is paid — then the yearly budgets, each
 * paid or its month, and the yearly income that came in.
 */
/** A Yearly budget row's tap: a bill's row opens its bill (5A), a yearly amount its budget. */
function useRowOpen(onBudget: (categoryId: string) => void) {
  const navigate = useNavigate();
  return (row: YearlyBudgetRead['rows'][number]) => {
    const to = yearlyRowOpens(row);
    if (to.to === 'bill') void navigate({ to: '/bills/$billId', params: { billId: to.billId }, search: FROM_BUDGET });
    else onBudget(to.categoryId);
  };
}

export function YearlySpending({
  read,
  year,
  onYear,
  currency,
  markOf,
  onBudget,
}: {
  read: YearlyBudgetRead;
  year: string;
  onYear: (year: string) => void;
  currency: string;
  markOf: (id: string) => Mark;
  onBudget: (categoryId: string) => void;
}) {
  const bare = (minor: number) => bareFigure(minor, currency);
  const open = useRowOpen(onBudget);
  const { reading } = read;
  return (
    <>
      <Panel testId="yearly-left-card">
        <YearPicker year={year} onYear={onYear} />
        <div className="relative -mt-5">
          <BudgetGauge
            progress={{ capsMinor: reading.baseMinor, spentMinor: reading.paidMinor, billsToPayMinor: reading.stillToPayMinor, overCount: 0, any: true }}
            currency={currency}
            month={`${year}-01`}
            today={read.to}
            words={YEAR_WORDS}
            last={{ label: 'Left in year', value: monthsWords(read.monthsLeft) }}
          />
        </div>
        {reading.fromReceived && (
          <p className="mt-2 text-center text-footnote leading-[16px] text-[var(--ph-ink-3)]" data-testid="yearly-from-received">
            From income received
          </p>
        )}
      </Panel>

      <InsetGroup header="Yearly budgets" trailing={<span data-testid="yearly-paid-of">{`${bare(reading.paidMinor)} of ${bare(read.totalMinor)}`}</span>}>
        {read.rows.length === 0 ? (
          <PlanNoteRow text="No yearly budgets" testId="yearly-none" />
        ) : (
          read.rows.map((row) => {
            const text = yearlyRowText(row, currency);
            return (
              <BudgetTreeRow
                key={row.amountId}
                testId={`yearly-row-${row.name}`}
                mark={markOf(row.categoryId)}
                text={{ title: text.title, figure: text.figure, under: text.setting, aside: text.status, asideGood: text.paid, label: text.label }}
                onOpen={() => open(row)}
              />
            );
          })
        )}
      </InsetGroup>

      <InsetGroup header="Yearly income" trailing={<span data-testid="yearly-received-of">{`${bare(read.receivedMinor)} of ${bare(reading.baseMinor)}`}</span>}>
        {read.income.length === 0 ? (
          // Where the categories are picked now (owner, 7 Dec 2026, W1): Counted from, on the Plan's Yearly income sheet.
          <PlanNoteRow text="No income counted yet. Pick categories in Plan › Yearly income." testId="yearly-income-none" />
        ) : (
          read.income.map((row) => {
            const text = yearlyIncomeText(row, currency);
            return (
              <InsetRow
                key={row.categoryId}
                testId={`yearly-income-${row.name}`}
                icon={markOf(row.categoryId).icon}
                iconColour={markOf(row.categoryId).colour}
                title={text.title}
                label={text.label}
                to="/categories/$categoryId"
                params={{ categoryId: row.categoryId }}
                value={
                  <span className="block text-right">
                    <span className="tabular block text-[var(--ph-ink)]">{text.figure}</span>
                    <span className={`block text-footnote leading-[16px] ${row.lastOn ? 'font-semibold text-[var(--mean-good-ink)]' : 'text-[var(--ph-ink-3)]'}`}>{text.status}</span>
                  </span>
                }
              />
            );
          })
        )}
      </InsetGroup>
    </>
  );
}

/**
 * The Yearly budget's Plan (owner, 3 Dec 2026, D): the yearly income typed like the take-home (a tap opens its sheet),
 * a bar of the yearly budgets against it with what is unplanned, then every yearly budget — its month and what it comes
 * to in a year — and ＋ Add budget, which sets a yearly one. A usual year (Y3, owner 5 Dec 2026): `read` is
 * `yearlyPlanFor`'s, the same whatever the year, so no ‹ year › here; only Spending reads real dates.
 */
export function YearlyPlan({
  read,
  currency,
  markOf,
  onIncome,
  onBudget,
  onAdd,
  rank = new Map(),
}: {
  read: YearlyBudgetRead;
  currency: string;
  markOf: (id: string) => Mark;
  /** Where each category stands in the category list: the parents' order. */
  rank?: ReadonlyMap<string, number>;
  onIncome: () => void;
  onBudget: (categoryId: string) => void;
  onAdd: () => void;
}) {
  const open = useRowOpen(onBudget);
  const shape = useChartShape();
  const bare = (minor: number) => bareFigure(minor, currency);
  const income = read.reading.baseMinor;
  const box = yearlyPlanBox(income, read.totalMinor);
  const groups = yearlyPlanGroups(read.rows, read.lines, rank);
  return (
    <>
      <Panel className="space-y-3" testId="yearly-income-card">
        <div>
          <p className="text-caption font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">Yearly income</p>
          <button type="button" onClick={onIncome} aria-label="Yearly income" className="ph-focus flex max-w-full flex-col items-start text-left" data-testid="yearly-income-line">
            <span className="flex max-w-full items-baseline gap-[6px]">
              <span className="tabular truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink)]" data-testid="yearly-income-figure">
                {formatMinor(income, currency)}
              </span>
              <span aria-hidden className="shrink-0 text-[20px] leading-none text-[var(--ph-chevron)]">
                {'›'}
              </span>
            </span>
            {read.reading.fromReceived && <span className="text-footnote leading-[18px] text-[var(--ph-ink-3)]">From income received</span>}
          </button>
        </div>
        <span aria-hidden data-testid="yearly-plan-bar" className="flex w-full overflow-hidden bg-[var(--ph-track)]" style={{ height: barThickness(shape, 8), borderRadius: barRadius(shape, 99) }}>
          {box.share > 0 && <span className="block h-full" style={{ width: `${box.share * 100}%`, background: 'var(--chart-main)' }} />}
        </span>
        <ul className="divide-y-[0.5px] divide-[var(--ph-hair)]" data-testid="yearly-plan-legend">
          {[
            { key: 'budgets', label: 'Yearly budgets', minor: read.totalMinor, colour: 'var(--chart-main)' },
            { key: 'unplanned', label: 'Unplanned', minor: box.unplannedMinor, colour: 'var(--ph-track)' },
          ].map((row) => (
            <li key={row.key} className="flex items-center justify-between gap-3 py-[6px] text-subheadline leading-[20px]" data-testid={`yearly-plan-${row.key}`}>
              <span className="flex items-center gap-[8px] text-[var(--ph-ink)]">
                <span aria-hidden className="block h-2 w-2" style={{ background: row.colour, borderRadius: swatchRadius(shape, 8) }} />
                {row.label}
              </span>
              <span className="tabular text-[var(--ph-ink)]">{leftFigure(row.minor, bare)}</span>
            </li>
          ))}
        </ul>
      </Panel>

      {/* Drawn like the Monthly Plan (owner, 5 Dec 2026): bills and budgets in groups of their own, under their parent
          categories on tree lines with the Fixed budget's fold, each row's months as its grey line. */}
      <YearlyPlanSide
        header={YEARLY_BILLS_LABEL}
        side="bills"
        parents={groups.bills.parents}
        minor={groups.bills.minor}
        currency={currency}
        markOf={markOf}
        onOpen={open}
        empty="No yearly bills"
      />
      <YearlyPlanSide
        header={YEARLY_BUDGETS_LABEL}
        side="budgets"
        parents={groups.budgets.parents}
        minor={groups.budgets.minor}
        currency={currency}
        markOf={markOf}
        onOpen={open}
        add={<PlanAddRow text="Add budget" label="Add a yearly budget" testId="yearly-add-budget" onClick={onAdd} />}
      />
    </>
  );
}

/** One of the Yearly Plan's two groups: its parents as headings with their rows on tree lines, or one row of their own. */
function YearlyPlanSide({
  header,
  side,
  parents,
  minor,
  currency,
  markOf,
  onOpen,
  add,
  empty,
}: {
  header: string;
  side: 'bills' | 'budgets';
  parents: readonly YearlyPlanParent[];
  minor: number;
  currency: string;
  markOf: (id: string) => Mark;
  onOpen: (row: YearlyBudgetRead['rows'][number]) => void;
  add?: ReactNode;
  empty?: string;
}) {
  const folded = useFixedFold();
  const bare = (figure: number) => bareFigure(figure, currency);
  if (parents.length === 0 && !add) return null;
  const rowOf = (row: YearlyBudgetRead['rows'][number], tree?: { first: boolean; last: boolean }, title = row.name) => {
    const text = yearlyPlanRowText(row, currency);
    return (
      <BudgetTreeRow
        key={row.amountId}
        oneLine
        testId={`yearly-plan-row-${row.name}`}
        mark={markOf(row.categoryId)}
        text={{ title, figure: text.figure, under: '', aside: '', label: text.label, notes: text.note ? [{ text: text.note, over: false }] : [] }}
        onOpen={() => onOpen(row)}
        {...(tree ? { tree } : {})}
      />
    );
  };
  return (
    <InsetGroup header={header} trailing={<span data-testid={`yearly-plan-${side}-total`}>{bare(minor)}</span>}>
      {parents.length === 0 && empty && <PlanNoteRow text={empty} testId={`yearly-plan-${side}-none`} />}
      {parents.flatMap((parent) => {
        // A parent's own one row: a row on its own with the parent's mark, nothing to fold.
        if (parent.single) return [rowOf(parent.rows[0]!)];
        const key = `yearly-${side}:${parent.id}`;
        const shut = folded.has(key);
        const figure = bare(parent.minor);
        return [
          <BudgetHeading
            key={key}
            oneLine
            root={parent}
            mark={markOf(parent.id)}
            folded={shut}
            text={{ title: parent.name, figure, under: '', aside: '', label: `${parent.name}, ${figure} a year` }}
            testId={`yearly-plan-group-${parent.name}`}
            onToggle={() => toggleFixedFold(key)}
          />,
          ...(shut ? [] : parent.rows.map((row, index) => rowOf(row, { first: index === 0, last: index === parent.rows.length - 1 }))),
        ];
      })}
      {add}
    </InsetGroup>
  );
}

/** No flags yet: the sheet's ticks before the flags are read. */
const NONE: ReadonlySet<string> = new Set();

/**
 * The yearly income expected in a year, typed as the take-home is; nought clears it (the page then reads what came in).
 *
 * Counted from (owner, 7 Dec 2026, W1): under the figure, the income categories whose income is yearly income — what the
 * Yearly page's Spending lists and, with no figure typed, adds up. They were a switch on each category's page; they are
 * picked here now, where the figure is, on a step inside this sheet (‹ back, as Institution's Other place) drawing the
 * category picker's own cards with a ✓ on each ticked one. The ticks are the sheet's draft like the figure: ✓ saves
 * both, ✕ throws both away (asking first), and the step itself saves nothing. The flag stored is the switch's own
 * (`setYearlyIncome`), so nothing moves for a book that already had some marked.
 */
export function YearlyIncomeSheet({ read, currency, ready, onClose }: { read: YearlyBudgetRead; currency: string; ready: boolean; onClose: () => void }) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const accounts = useAccounts().data ?? [];
  const membership = useCategorySetMembership().data ?? {};
  const inOpenBook = useInOpenBook();
  const flagged = useYearlyIncomeCategories();
  // The figure as the sheet opened with it, kept so a refetch under the open sheet does not move what counts as changed.
  const [opened] = useState(() => (read.expectedMinor > 0 ? bareFigure(read.expectedMinor, currency) : ''));
  const [amount, setAmount] = useState(opened);
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  /** The ticks as changed here; null until the first tap, the stored flags meanwhile. */
  const [ticks, setTicks] = useState<ReadonlySet<string> | null>(null);
  const [picking, setPicking] = useState(false);
  /** Back from Counted from, the figure's field does not take the focus again and bring the keyboard up. */
  const [stepped, setStepped] = useState(false);
  const before = flagged.data ?? NONE;
  const after = ticks ?? before;
  const dirty = yearlyIncomeDirty(amount, opened, before, after);
  const groups = countedFromGroups(accounts, membership, inOpenBook);
  const listed = groups.flatMap((group) => [group.root, ...group.children]);
  const chips = read.receivedMinor > 0 ? [{ key: 'received', label: 'Received this year', minor: read.receivedMinor }] : [];
  // The flags are read before anything can be saved, so a save never turns off a flag it did not know was on.
  const canSave = ready && !busy && flagged.isSuccess;

  async function run(save: () => YearlyIncomeSave) {
    setError(null);
    if (!canSave) return;
    try {
      setBusy(true);
      await applyYearlyIncomeSave(save(), {
        flag: (categoryId, on) => setYearlyIncome(database, ws, categoryId, on),
        figure: (minor) => saveExpectedYearlyIncome(database, ws, minor),
      });
      await invalidate();
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  const save = () => void run(() => yearlyIncomeSave({ typed: amount, opened, currency, before, after }));
  // Use the income received clears the figure, and saves whatever was ticked here with it.
  const takeReceived = () => void run(() => ({ minor: 0, ...tickChanges(before, after) }));

  if (picking) {
    return (
      <Sheet grouped title="Counted from" onClose={onClose} dirty={dirty} back={{ label: 'Yearly income', run: () => setPicking(false) }}>
        <div className="flex flex-col gap-[10px]" data-testid="counted-from-list">
          {groups.map((group) => (
            <CategoryCard key={group.root.id} group={group} accounts={accounts} ticked={after} onPick={(id) => setTicks(toggleTick(after, id))} />
          ))}
          {groups.length === 0 && <p className="px-1 py-3 text-subheadline text-[var(--ph-ink-3)]">No income categories in this workspace yet.</p>}
          <p className="px-[4px] text-footnote leading-[16px] text-[var(--ph-ink-3)]">Income categories. Tick each one that comes once a year.</p>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet grouped title="Yearly income" onClose={onClose} dirty={dirty} confirm={{ label: 'Save yearly income', disabled: !canSave, run: save }}>
      <InsetGroup footer="Bonuses and other income that comes once a year. The monthly take-home does not change.">
        <TextRow
          label="Yearly income"
          value={amount}
          placeholder="Amount"
          inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
          autoFocus={!stepped}
          onFocus={(e) => {
            setFocused(true);
            selectFigure(e.currentTarget);
          }}
          onBlur={() => setFocused(false)}
          onChange={(e) => setAmount(groupTypedAmount(e.target.value, currency, amount))}
        />
      </InsetGroup>
      {focused && chips.length > 0 && (
        <KeyboardStrip
          label="Figures to use"
          cells={chips.map((chip) => ({
            key: chip.key,
            label: `${chip.label}, ${bareFigure(chip.minor, currency)}`,
            caption: chip.label,
            title: bareFigure(chip.minor, currency),
            onPick: () => setAmount(bareFigure(chip.minor, currency)),
          }))}
        />
      )}
      {flagged.isSuccess && (
        <InsetGroup footer="Income in these categories shows in the Yearly income list.">
          <PickerRow
            label="Counted from"
            value={countedFromSummary(listed, after)}
            placeholder="None"
            testId="counted-from-row"
            onOpen={() => {
              setStepped(true);
              setPicking(true);
            }}
          />
        </InsetGroup>
      )}
      <ErrorBox error={error} />
      {read.expectedMinor > 0 && (
        <InsetGroup>
          <InsetRow title="Use the income received" action onClick={takeReceived} label="Use the income received" />
        </InsetGroup>
      )}
    </Sheet>
  );
}
