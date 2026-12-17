// Small building blocks shared by every view.
import type { ReactNode } from 'react';

export function Icon({ name, spin }: { name: string; spin?: boolean }) {
  return <span className={`codicon codicon-${name}${spin ? ' codicon-modifier-spin' : ''}`} aria-hidden="true" />;
}

export interface BtnProps {
  children?: ReactNode;
  /** Accessible name when the visible content is only an icon. */
  label?: string;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  /** Why the button is disabled, or a tooltip. */
  title?: string;
  icon?: string;
  onClick?: () => void;
  className?: string;
  /** Extra data-* attributes, for example to find the button again after a re-render. */
  data?: Record<string, string>;
}

/** A VS Code button. Disabled buttons ignore clicks even if the element does not. */
export function Btn({ children, label, variant = 'primary', disabled, title, icon, onClick, className, data }: BtnProps) {
  const cls = [variant === 'danger' ? 'danger' : '', children ? '' : 'icon-only', className ?? ''].filter(Boolean).join(' ');
  return (
    <vscode-button
      secondary={variant !== 'primary'}
      disabled={disabled}
      title={title}
      aria-label={label}
      aria-disabled={disabled ? 'true' : undefined}
      {...data}
      className={cls || undefined}
      onClick={() => {
        if (!disabled && onClick) onClick();
      }}
    >
      {icon ? <Icon name={icon} /> : null}
      {children}
    </vscode-button>
  );
}

export type ChipTone = 'ok' | 'warn' | 'err' | 'info' | 'mute';

export function Chip({ tone, icon, children }: { tone: ChipTone; icon?: string; children: ReactNode }) {
  return (
    <span className={`chip chip-${tone}`}>
      {icon ? <Icon name={icon} /> : null}
      {children}
    </span>
  );
}

export function Progress({ value, label }: { value?: number; label: string }) {
  const pct = value === undefined ? undefined : Math.max(0, Math.min(100, Math.round(value * 100)));
  return (
    <div
      className={`progress${pct === undefined ? ' indeterminate' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <div className="progress-fill" style={pct === undefined ? undefined : { width: `${pct}%` }} />
    </div>
  );
}

export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string | undefined; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? (
        <div className="hint" id={`${id}-hint`}>
          {hint}
        </div>
      ) : null}
      {error ? (
        <div className="field-error" id={`${id}-err`} role="alert">
          <Icon name="error" /> {error}
        </div>
      ) : null}
    </div>
  );
}

export function fmtSeconds(n: number): string {
  if (n < 60) return `${Math.round(n)} s`;
  const m = Math.floor(n / 60);
  const s = Math.round(n % 60);
  return s === 0 ? `${m} min` : `${m} min ${s} s`;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
