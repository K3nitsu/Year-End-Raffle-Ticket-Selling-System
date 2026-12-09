import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { OFFICIAL_ANNOUNCEMENT, STATUS_LABELS } from '../lib/constants';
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
    <div className="d-flex align-items-center gap-2 text-secondary small py-3 loading-fade" role="status">
      <span className="spinner-border spinner-border-sm" aria-hidden="true" />
      {label}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="text-center text-secondary py-5 empty-fade">
      <p className="fw-semibold mb-1">{title}</p>
      {hint ? <p className="small mb-0">{hint}</p> : null}
    </div>
  );
}

/**
 * For dialogs: returns [closing, close]. close() plays the 160 ms close
 * animation (add "is-closing" to the backdrop), then calls onClose.
 * Instant when the device asks for reduced motion.
 */
export function useAnimatedClose(onClose: () => void): [boolean, () => void] {
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => {
    if (closing) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      onClose();
      return;
    }
    setClosing(true);
    window.setTimeout(onClose, 160);
  }, [closing, onClose]);
  return [closing, close];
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
  const [closing, close] = useAnimatedClose(onCancel);

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, close]);

  return (
    <div
      className={`modal-backdrop-custom ${closing ? 'is-closing' : ''}`}
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}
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
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={close} disabled={busy}>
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

export function StatCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  accent?: 'blue' | 'gold' | 'green' | 'red' | 'slate';
}) {
  return (
    <div className={`card-clean stat-card p-3 h-100 ${accent ? `accent-${accent}` : ''}`}>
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
        <p className="text-secondary small mb-0">
          See <code>README.md</code> for the full setup steps.
        </p>
      </div>
    </div>
  );
}

/** Sold / reserved / available bar. Widths are clamped so a bad count never overflows. */
export function CapacityBar({
  sold,
  reserved,
  capacity,
  dark = false,
  showLegend = true,
}: {
  sold: number;
  reserved: number;
  capacity: number;
  dark?: boolean;
  showLegend?: boolean;
}) {
  const safeCapacity = Math.max(1, capacity);
  const soldPct = Math.min(100, Math.max(0, (sold / safeCapacity) * 100));
  const reservedPct = Math.min(100 - soldPct, Math.max(0, (reserved / safeCapacity) * 100));
  const available = Math.max(0, capacity - sold - reserved);
  return (
    <div>
      <div
        className={`capacity-bar ${dark ? 'on-dark' : ''}`}
        role="img"
        aria-label={`${sold} sold, ${reserved} reserved, ${available} available out of ${capacity}`}
      >
        <span className="sold" style={{ width: `${soldPct}%` }} />
        <span className="reserved" style={{ width: `${reservedPct}%` }} />
      </div>
      {showLegend ? (
        <div className={`capacity-legend mt-2 ${dark ? 'text-white-50' : 'text-secondary'}`}>
          <span>
            <span
              className="swatch"
              style={{
                background: dark ? 'var(--gold)' : 'var(--brand-bright)',
              }}
            />
            {sold} sold
          </span>
          <span>
            <span className="swatch" style={{ background: dark ? 'rgba(217,164,65,.45)' : '#f2b84b' }} />
            {reserved} under review
          </span>
          <span>
            <span
              className="swatch"
              style={{
                background: dark ? 'rgba(255,255,255,.16)' : 'var(--line)',
                border: '1px solid rgba(0,0,0,.08)',
              }}
            />
            {available} available
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** Small button that copies text and confirms for two seconds. */
export function CopyButton({
  text,
  label = 'Copy',
  className = '',
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className={`btn btn-sm ${copied ? 'btn-success is-copied' : 'btn-outline-secondary'} ${className}`}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => setCopied(true))
          .catch(() => undefined);
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

/** Lists assigned ticket numbers as ticket-style chips. */
export function TicketChips({ numbers }: { numbers: number[] }) {
  if (numbers.length === 0) return null;
  return (
    <div className="ticket-chips">
      {numbers.map((value) => (
        <span key={value} className="ticket-chip">
          #{value}
        </span>
      ))}
    </div>
  );
}

/** Links buyers to the organizers' public announcement so they can check the raffle is real. */
export function OfficialAnnouncementCard({ className = '' }: { className?: string }) {
  if (!OFFICIAL_ANNOUNCEMENT.url) return null;
  return (
    <aside className={`card-clean p-4 official-card ${className}`} aria-labelledby="official-title">
      <span className="badge-icon" aria-hidden="true">
        {'\u2713'}
      </span>
      <div className="flex-grow-1">
        <p className="small text-uppercase text-secondary fw-semibold mb-1">Official announcement</p>
        <h2 id="official-title" className="h6 fw-bold mb-1">
          {OFFICIAL_ANNOUNCEMENT.title}
        </h2>
        <p className="small text-secondary mb-3">
          Posted by <strong>{OFFICIAL_ANNOUNCEMENT.publisher}</strong> on its Facebook page,{' '}
          {OFFICIAL_ANNOUNCEMENT.postedOn}. You can also buy tickets in person at the {OFFICIAL_ANNOUNCEMENT.inPerson}.
        </p>
        <a
          className="btn btn-sm btn-outline-primary"
          href={OFFICIAL_ANNOUNCEMENT.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          View the announcement on Facebook {'\u2197'}
        </a>
      </div>
    </aside>
  );
}
