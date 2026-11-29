import { formatMinor } from '@expanses/core';
import { Link, type LinkProps } from '@tanstack/react-router';
import { type ButtonHTMLAttributes, cloneElement, type InputHTMLAttributes, type ReactElement, type ReactNode, type Ref, type SelectHTMLAttributes, useId } from 'react';

export const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(' ');

// Grouped list rows live next door, but they are part of the same kit: one import for anything that draws a screen.
export { InputRow, Kicker, Row, RowGroup, RowHint, SelectRow } from './rows';

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const BUTTON = {
  /* `--ph-ink` as a fill with `--ph-surface` for its text is the app's one inverted shape: dark on light, light on dark. */
  primary: 'bg-[var(--ph-ink)] text-[var(--ph-surface)] hover:bg-[var(--ph-ink-2)]',
  secondary: 'bg-[var(--ph-surface)] text-[var(--ph-ink)] ring-1 ring-[var(--ph-track)] hover:bg-[var(--ph-fill)]',
  danger: 'bg-[var(--ph-surface)] text-[var(--ph-alarm)] ring-1 ring-[var(--ph-alarm)] hover:bg-[var(--ph-alarm-panel)]',
  // Ink, for the one button on a screen that settles money: recording a payment.
  success: 'bg-[var(--ph-tint)] text-[var(--ph-surface)] hover:opacity-85',
  ghost: 'text-[var(--ph-ink-2)] hover:bg-[var(--ph-fill)]',
};

export function Button({
  variant = 'primary',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BUTTON }) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-subheadline font-medium disabled:opacity-50',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ph-focus)]',
        BUTTON[variant],
        className,
      )}
      {...props}
    />
  );
}

// Below md the text is 16px: iOS zooms the whole page when a field smaller than that takes focus.
const FIELD =
  'w-full rounded-lg border border-[var(--ph-track)] bg-[var(--ph-surface)] px-3 py-2 text-body text-[var(--ph-ink)] md:text-sm focus:border-[var(--ph-tint)] focus:outline-none';

/** A text field; `leading` puts a short unit such as a currency code inside the field, before what is typed. */
// The ref is spread onto the input like any other prop, so a screen can put the cursor in a box it owns.
export function Input({ className, leading, ...props }: InputHTMLAttributes<HTMLInputElement> & { leading?: string; ref?: Ref<HTMLInputElement> }) {
  if (!leading) return <input className={cx(FIELD, className)} {...props} />;
  return (
    <div className="relative">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-subheadline text-[var(--ph-ink-3)]">
        {leading}
      </span>
      <input className={cx(FIELD, className)} style={{ paddingLeft: `calc(${leading.length}ch + 1.25rem)` }} {...props} />
    </div>
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(FIELD, className)} {...props} />;
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactElement<{ id?: string }>; className?: string }) {
  const id = useId();
  return (
    <div className={cx('block', className)}>
      <label htmlFor={id} className="mb-1 block text-footnote font-medium text-[var(--ph-ink-2)]">
        {label}
      </label>
      {cloneElement(children, { id })}
      {hint && <span className="mt-1 block text-footnote text-[var(--ph-ink-3)]">{hint}</span>}
    </div>
  );
}

/**
 * A box on the page: the kit's surface, quietly.
 *
 * It carried a hairline ring and a shadow — a card, drawn as a card — and that ring is what made a screen built on
 * this box look different from a screen built on the kit's own group: a flat white shape on grey, with hairlines
 * between rows and none around the outside. The fill is the whole edge, as it is for a group, a panel and a bar
 * button. Nineteen screens still draw with this box, so the flattening lands on all of them at once rather than
 * nineteen times.
 */
export function Card({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cx('rounded-xl bg-[var(--ph-surface)] p-4', className)}>
      {children}
    </section>
  );
}

export function Money({ minor, currency, className, tone }: { minor: number; currency: string; className?: string; tone?: 'auto' | 'none' }) {
  const color = tone === 'auto' ? (minor < 0 ? 'text-[var(--ph-alarm-tone)]' : minor > 0 ? 'text-[var(--ph-up-tone)]' : '') : '';
  return <span className={cx('tabular whitespace-nowrap', color, className)}>{formatMinor(minor, currency)}</span>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="rounded-lg bg-[var(--ph-alarm-panel)] px-3 py-2 text-subheadline text-[var(--ph-alarm-ink)]" role="alert">{errorMessage(error)}</p>;
}

/** The next step an empty list offers: a route to go to, or something to run. */
export interface EmptyAction {
  label: string;
  to?: LinkProps['to'];
  params?: LinkProps['params'];
  search?: LinkProps['search'];
  run?: () => void;
  testId?: string;
}

/**
 * The one grey pill an empty list offers its next step in (owner, 28 Nov 2026, 8b1): Apple's grey button, a grey fill
 * with a black word, as the Undo toast's Undo, with a whole fingertip's height to tap. The fill is the track's grey, one
 * step darker than the toast's: an empty list sits on the page's own grey ground, where the lighter fill all but vanished.
 */
const EMPTY_PILL = 'ph-focus inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--ph-track)] px-[18px] text-subheadline font-semibold text-[var(--ph-ink)]';

export function Empty({ children, action }: { children: ReactNode; action?: EmptyAction }) {
  if (!action) return <p className="py-8 text-center text-subheadline text-[var(--ph-ink-3)]">{children}</p>;
  return (
    <div className="flex flex-col items-center gap-[14px] py-8">
      <p className="text-center text-subheadline text-[var(--ph-ink-3)]">{children}</p>
      {action.to ? (
        <Link to={action.to} params={action.params} search={action.search} className={EMPTY_PILL} data-testid={action.testId}>
          {action.label}
        </Link>
      ) : (
        <button type="button" onClick={action.run} className={EMPTY_PILL} data-testid={action.testId}>
          {action.label}
        </button>
      )}
    </div>
  );
}
