import { Icon, type IconName } from './icons.tsx';

/** A labelled range with its value in words on the right. `format` turns the number into those words. `onChange`
 *  follows the thumb as it moves; `onCommit` fires once when the person lets go (a pointer or key release, or leaving
 *  the control), so a screen that saves to a service saves once per change, never once per step. */
export function Slider({ label, value, min = 0, max = 100, step = 1, onChange, onCommit, format = (v) => String(v), icon, disabled = false }: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange?: (v: number) => void;
  onCommit?: (v: number) => void;
  format?: (v: number) => string;
  icon?: IconName;
  disabled?: boolean;
}) {
  const commit = (e: { currentTarget: HTMLInputElement }) => onCommit?.(Number(e.currentTarget.value));
  return (
    <label data-kit="slider" className={`flex items-center gap-3 ${disabled ? 'opacity-40' : ''}`}>
      {icon && <span className="text-ink-muted"><Icon name={icon} /></span>}
      <span className="sr-only">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange?.(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="flex-1 accent-accent cursor-pointer disabled:cursor-not-allowed"
      />
      <span className="text-caption text-ink tabular-nums w-12 text-right">{format(value)}</span>
    </label>
  );
}
