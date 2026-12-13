/** 共通 UI コンポーネント */
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Info, Minus, Plus } from 'lucide-react';

type Variant = 'primary' | 'outline' | 'ghost' | 'danger' | 'default';

export function Button({
  variant = 'default',
  block,
  small,
  loading,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; block?: boolean; small?: boolean; loading?: boolean }) {
  const cls = [
    'btn',
    variant !== 'default' ? `btn-${variant}` : '',
    block ? 'btn-block' : '',
    small ? 'btn-sm' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button type="button" className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spinner sm" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function Card({ title, icon, children, className = '', action }: { title?: ReactNode; icon?: ReactNode; children: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <section className={`card ${className}`}>
      {title ? (
        <div className="row between">
          <h2 className="card-title">
            {icon}
            {title}
          </h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Chip({ pressed, onClick, children, disabled, label }: { pressed: boolean; onClick?: () => void; children: ReactNode; disabled?: boolean; label?: string }) {
  return (
    <button type="button" className="chip" aria-pressed={pressed} onClick={onClick} disabled={disabled} aria-label={label}>
      {children}
    </button>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, min, max, onChange, unit, label }: { value: number; min: number; max: number; onChange: (v: number) => void; unit: string; label: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <Button small variant="outline" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={`${label}を減らす`}>
        <Minus />
      </Button>
      <span className="value" aria-live="polite">
        {value}
        <span className="small muted"> {unit}</span>
      </span>
      <Button small variant="outline" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={`${label}を増やす`}>
        <Plus />
      </Button>
    </div>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return <span className={`spinner ${small ? 'sm' : ''}`} role="status" aria-label="読み込み中" />;
}

export function LoadingScreen({ label = '読み込み中…' }: { label?: string }) {
  return (
    <div className="loading-screen" role="status">
      <div className="stack" style={{ alignItems: 'center' }}>
        <span className="spinner" aria-hidden />
        <span className="small">{label}</span>
      </div>
    </div>
  );
}

export function Banner({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'danger'; children: ReactNode }) {
  const Icon = kind === 'info' ? Info : AlertTriangle;
  return (
    <div className={`banner ${kind !== 'info' ? `banner-${kind}` : ''}`} role={kind === 'danger' ? 'alert' : undefined}>
      <Icon aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: string; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="overlay" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? id : undefined}
        tabIndex={-1}
        ref={ref}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-handle" aria-hidden />
        {title ? (
          <h2 className="sheet-title" id={id}>
            {title}
          </h2>
        ) : null}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** 確認ダイアログ（破壊的操作向け） */
export function ConfirmSheet({
  open,
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
  children,
  confirmDisabled,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
  children?: ReactNode;
  confirmDisabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);
  return (
    <Sheet open={open} onClose={busy ? () => {} : onClose} title={title}>
      <div className="stack">
        <div className="muted" style={{ fontSize: 14 }}>
          {message}
        </div>
        {children}
        {error ? <Banner kind="danger">{error}</Banner> : null}
        <Button
          variant={danger ? 'danger' : 'primary'}
          block
          loading={busy}
          disabled={confirmDisabled}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onConfirm();
              onClose();
            } catch (e) {
              setError(e instanceof Error ? e.message : 'エラーが発生しました。');
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </Button>
        <Button variant="ghost" block onClick={onClose} disabled={busy}>
          キャンセル
        </Button>
      </div>
    </Sheet>
  );
}

export function PageHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub ? <div className="page-sub">{sub}</div> : null}
      </div>
      {right ? <div className="row">{right}</div> : null}
    </header>
  );
}
