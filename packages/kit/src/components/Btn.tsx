// From ui/src/components/Btn.tsx@8f73630, re-tokened. The app's original is deleted; this is the only one (SPEC.md, Primitives that came from the app).
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { StatusDot } from './StatusDot.tsx';

/** primary / secondary / quiet / danger are the kit's names. positive, neutral and ghost are the app's older names,
 *  kept so no call site changes: neutral is secondary, ghost is quiet. */
export type BtnVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'positive' | 'neutral' | 'ghost';
export type BtnSize = 'sm' | 'md';

const SECONDARY =
  'bg-surface-raised text-ink border border-line hover:bg-line active:brightness-95';
const QUIET = 'bg-transparent text-ink-muted hover:text-ink hover:bg-surface-raised';

const VARIANT: Record<BtnVariant, string> = {
  primary:
    'bg-accent text-on-accent shadow-control shadow-accent/30 hover:brightness-110 active:brightness-95',
  positive:
    'bg-ok text-canvas shadow-control shadow-ok/30 hover:brightness-110 active:brightness-95',
  secondary: SECONDARY,
  neutral: SECONDARY,
  quiet: QUIET,
  ghost: QUIET,
  danger: 'bg-action text-on-accent shadow-control hover:brightness-110 active:brightness-95',
};

const SIZE: Record<BtnSize, string> = {
  sm: 'text-caption px-2.5 py-1.5 gap-1.5',
  md: 'text-body px-3.5 py-2 gap-2',
};

/** Solid, themeable, accessible button. Color shifts on hover (no layout-shifting
 *  scale); visible focus ring; cursor-pointer; respects disabled. `loading` swaps the icon for a pulsing dot and
 *  disables the button until the work it started reports back. */
export function Btn({
  variant = 'neutral',
  size = 'sm',
  icon,
  loading = false,
  children,
  className = '',
  disabled,
  ...rest
}: {
  variant?: BtnVariant;
  size?: BtnSize;
  icon?: ReactNode;
  loading?: boolean;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const lead = loading ? <StatusDot state="loading" label="Working" /> : icon;
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={[
        'inline-flex items-center justify-center rounded-control font-medium cursor-pointer',
        'transition-[background-color,filter,box-shadow,border-color] duration-200',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
        'disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:brightness-100',
        VARIANT[variant],
        SIZE[size],
        className,
      ].join(' ')}
    >
      {lead && <span className="shrink-0">{lead}</span>}
      {children}
    </button>
  );
}
