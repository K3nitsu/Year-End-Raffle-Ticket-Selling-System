import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { STATUS_LABELS } from '../lib/constants';
import type { PurchaseStatus } from '../lib/constants';

export function StatusBadge({ status }: { status: PurchaseStatus }) {
  const icon = status === 'APPROVED' ? '\u2713' : status === 'REJECTED' ? '\u2715' : '\u2022';
  return (
    <span className="badge-status" data-status={status}>
      <span aria-hidden="true">{icon}</span>
      {STATUS_LABELS[status]}
    </span>
  );
}

export function InlineAlert({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  children: ReactNode;
}) {
  return (
    <div className={`alert alert-${tone} small py-2 mb-3`} role={tone === 'danger' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function Loading({ label = 'Loading\u2026' }: { label?: string }) {
  return (
    <div className="d-flex align-items-center gap-2 text-secondary small py-3" role="status">
      <span className="spinner-border spinner-border-sm" aria-hidden="true" />
      {label}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="text-center text-secondary py-5">
      <p className="fw-semibold mb-1">{title}</p>
      {hint ? <p className="small mb-0">{hint}</p> : null}
    </div>
  );
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div
      className="modal-backdrop-custom"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}
    >
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        tabIndex={-1}
        ref={panelRef}
      >
        <h2 id="confirm-title" className="h5 fw-bold">
          {title}
        </h2>
        <div className="small text-secondary">{children}</div>
        <div className="d-flex justify-content-end gap-2 mt-4">
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={`btn btn-${tone} btn-sm`} onClick={onConfirm} disabled={busy}>
            {busy ? 'Working\u2026' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function StatCard({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="card-clean stat-card p-3 h-100">
      <div className="stat-label">{label}</div>
      <div className="stat-value mt-2">{value}</div>
      {hint ? <div className="small text-secondary mt-1">{hint}</div> : null}
    </div>
  );
}

export function SetupNotice() {
  return (
    <div className="container py-5">
      <div className="card-clean p-4">
        <h1 className="h4 fw-bold">Supabase is not configured yet</h1>
        <p className="text-secondary small mb-2">
          Copy <code>.env.example</code> to <code>.env</code> and set <code>VITE_SUPABASE_URL</code> and{' '}
          <code>VITE_SUPABASE_ANON_KEY</code>. Then run the migrations in <code>supabase/migrations</code>.
        </p>
        <p className="text-secondary small mb-0">See <code>README.md</code> for the full setup steps.</p>
      </div>
    </div>
  );
}
