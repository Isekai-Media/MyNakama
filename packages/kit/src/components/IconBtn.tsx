import type { ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from './icons.tsx';

export type IconBtnVariant = 'quiet' | 'secondary' | 'primary';

const VARIANT: Record<IconBtnVariant, string> = {
  quiet: 'bg-transparent text-ink-muted hover:text-ink hover:bg-surface-raised',
  secondary: 'bg-surface-raised text-ink border border-line hover:bg-line',
  primary: 'bg-accent text-on-accent shadow-control hover:brightness-110',
};

/** A square button with only an icon. `label` is its accessible name and tooltip; `badge` shows a count (the bell). */
export function IconBtn({
  icon,
  label,
  variant = 'quiet',
  badge,
  className = '',
  ...rest
}: {
  icon: IconName;
  label: string;
  variant?: IconBtnVariant;
  badge?: number;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return (
    <button
      type="button"
      aria-label={badge ? `${label} (${badge})` : label}
      title={label}
      data-kit="icon-btn"
      {...rest}
      className={[
        'relative inline-flex items-center justify-center size-9 rounded-control cursor-pointer',
        'transition-[background-color,filter,color] duration-200',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70',
        'disabled:opacity-40 disabled:cursor-not-allowed',
        VARIANT[variant],
        className,
      ].join(' ')}
    >
      <Icon name={icon} size="lg" />
      {badge ? (
        <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-pill bg-action text-on-accent text-badge flex items-center justify-center">
          {badge > 9 ? '9+' : badge}
        </span>
      ) : null}
    </button>
  );
}
