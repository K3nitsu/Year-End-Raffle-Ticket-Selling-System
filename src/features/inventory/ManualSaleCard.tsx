import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ConfirmDialog, InlineAlert } from '../../components/UI';
import { can } from '../../lib/permissions';
import { formatDateTime } from '../../lib/format';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { formatTicketRanges, parseQuantity, pickTicketNumbers } from '../../lib/tickets';
import type { InventoryRow, InventorySummary, ManualSale, ManualSaleResult } from '../../types';
import { useAuth } from '../auth/AuthProvider';

interface Props {
  summary: InventorySummary | null;
  rows: InventoryRow[];
  /** Called after a sale is added or undone so the page reloads its numbers. */
  onChanged: () => void;
}

export function ManualSaleCard({ summary, rows, onChanged }: Props) {
  const { profile } = useAuth();
  const canAdd = can(profile?.role, 'inventory:manual');
  const canVoid = can(profile?.role, 'inventory:void');

  const [quantityText, setQuantityText] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [sales, setSales] = useState<ManualSale[]>([]);
  const [voiding, setVoiding] = useState<ManualSale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);

  const loadSales = useCallback(async () => {
    const { data, error: queryError } = await supabase
      .from('manual_ticket_sales')
      .select('id, quantity, buyer_name, note, created_by_email, created_at, voided_at, void_reason')
      .order('created_at', { ascending: false })
      .limit(20);
    if (!queryError) setSales((data as ManualSale[]) ?? []);
  }, []);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  if (!canAdd && sales.length === 0) return null;

  const available = summary?.available ?? 0;
  const quantity = parseQuantity(quantityText);
  const tooMany = quantity !== null && quantity > available;
  const soldNumbers = rows.filter((row) => row.state === 'SOLD').map((row) => row.ticket_number);

  let preview = '';
  if (quantity !== null && !tooMany) {
    try {
      preview = formatTicketRanges(pickTicketNumbers(soldNumbers, quantity));
    } catch {
      preview = '';
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (quantity === null) {
      setError('Type how many tickets were bought, for example 3.');
      return;
    }
    if (tooMany) {
      setError(`Only ${available} ticket(s) are available right now.`);
      return;
    }
    setConfirming(true);
  }

  async function confirmSale() {
    if (quantity === null) return;
    setBusy(true);
    const { data, error: rpcError } = await supabase.rpc('add_manual_sale', {
      p_quantity: quantity,
      p_buyer_name: buyerName.trim() || null,
      p_note: note.trim() || null,
    });
    setBusy(false);
    setConfirming(false);
    if (rpcError) {
      setError(safeErrorMessage(rpcError, 'The tickets could not be deducted. Nothing was changed.'));
      return;
    }
    const result = data as ManualSaleResult;
    setNotice(
      `Deducted ${result.quantity} ticket(s): ${formatTicketRanges(result.ticket_numbers)}. ${result.remaining_available} left.`,
    );
    setQuantityText('');
    setBuyerName('');
    setNote('');
    onChanged();
    void loadSales();
  }

  async function confirmVoid() {
    if (!voiding) return;
    if (voidReason.trim().length < 5) {
      setVoidError('Give a reason of at least 5 characters.');
      return;
    }
    setBusy(true);
    setVoidError(null);
    const { data, error: rpcError } = await supabase.rpc('void_manual_sale', {
      p_sale_id: voiding.id,
      p_reason: voidReason.trim(),
    });
    setBusy(false);
    if (rpcError) {
      setVoidError(safeErrorMessage(rpcError, 'The sale could not be undone.'));
      return;
    }
    const released = (data as { released_numbers: number[] }).released_numbers ?? [];
    setNotice(`Undone. Numbers ${formatTicketRanges(released)} are free again.`);
    setVoiding(null);
    setVoidReason('');
    onChanged();
    void loadSales();
  }

  return (
    <div className="card-clean p-3 p-md-4 mb-4">
      <h2 className="section-title mb-1">In-person sale</h2>
      <p className="small text-secondary mb-3">
        Sold tickets to someone face to face? Type how many. The next free numbers are taken off the available count.
      </p>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}

      {canAdd ? (
        <form onSubmit={onSubmit} className="row g-2 align-items-end" noValidate>
          <div className="col-12 col-sm-3">
            <label htmlFor="manual-qty" className="form-label small fw-semibold mb-1">
              Tickets bought
            </label>
            <input
              id="manual-qty"
              className="form-control"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="e.g. 3"
              value={quantityText}
              onChange={(event) => setQuantityText(event.target.value.replace(/[^\d]/g, '').slice(0, 3))}
              aria-describedby="manual-qty-hint"
            />
          </div>
          <div className="col-12 col-sm-4">
            <label htmlFor="manual-name" className="form-label small fw-semibold mb-1">
              Buyer name <span className="text-secondary fw-normal">(optional)</span>
            </label>
            <input
              id="manual-name"
              className="form-control"
              type="text"
              maxLength={120}
              value={buyerName}
              onChange={(event) => setBuyerName(event.target.value)}
            />
          </div>
          <div className="col-12 col-sm-3">
            <label htmlFor="manual-note" className="form-label small fw-semibold mb-1">
              Note <span className="text-secondary fw-normal">(optional)</span>
            </label>
            <input
              id="manual-note"
              className="form-control"
              type="text"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div className="col-12 col-sm-2 d-grid">
            <button type="submit" className="btn btn-primary" disabled={busy || !summary}>
              Deduct
            </button>
          </div>
          <div className="col-12">
            <div id="manual-qty-hint" className="small text-secondary">
              {tooMany
                ? `Only ${available} available right now.`
                : preview
                  ? `Will use ticket number(s): ${preview}`
                  : `${available} available. Tickets held for pending online purchases cannot be used.`}
            </div>
          </div>
        </form>
      ) : null}

      {sales.length > 0 ? (
        <div className="mt-4">
          <h3 className="h6 fw-semibold">Recent in-person sales</h3>
          <div className="table-responsive">
            <table className="table table-stack table-modern table-sm mb-0">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col" className="text-end">
                    Tickets
                  </th>
                  <th scope="col">Buyer / note</th>
                  <th scope="col">By</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr key={sale.id} className={sale.voided_at ? 'text-secondary' : undefined}>
                    <td data-label="When" className="small">{formatDateTime(sale.created_at)}</td>
                    <td data-label="Tickets" className="small text-end">{sale.quantity}</td>
                    <td data-label="Buyer / note" className="small">
                      {[sale.buyer_name, sale.note].filter(Boolean).join(' - ') || '—'}
                      {sale.voided_at ? <span className="d-block">Undone: {sale.void_reason}</span> : null}
                    </td>
                    <td data-label="By" className="small">{sale.created_by_email ?? '—'}</td>
                    <td className="text-end">
                      {canVoid && !sale.voided_at ? (
                        <button
                          type="button"
                          className="btn btn-outline-danger btn-sm"
                          onClick={() => {
                            setVoiding(sale);
                            setVoidReason('');
                            setVoidError(null);
                          }}
                        >
                          Undo
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {confirming && quantity !== null ? (
        <ConfirmDialog
          title="Deduct tickets?"
          confirmLabel={`Deduct ${quantity}`}
          busy={busy}
          onConfirm={() => void confirmSale()}
          onCancel={() => setConfirming(false)}
        >
          <p className="mb-2">
            {quantity} ticket(s) will be marked sold{buyerName.trim() ? ` to ${buyerName.trim()}` : ''}
            {preview ? `: ${preview}` : ''}.
          </p>
          <p className="mb-0">A Super Admin can undo this if it was a mistake.</p>
        </ConfirmDialog>
      ) : null}

      {voiding ? (
        <ConfirmDialog
          title="Undo this in-person sale?"
          confirmLabel="Undo sale"
          tone="danger"
          busy={busy}
          onConfirm={() => void confirmVoid()}
          onCancel={() => setVoiding(null)}
        >
          <p className="mb-2">The {voiding.quantity} ticket number(s) become available again.</p>
          <label htmlFor="void-reason" className="form-label small fw-semibold mb-1">
            Reason
          </label>
          <input
            id="void-reason"
            className="form-control form-control-sm"
            type="text"
            maxLength={500}
            value={voidReason}
            onChange={(event) => setVoidReason(event.target.value)}
          />
          {voidError ? <div className="text-danger small mt-2">{voidError}</div> : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
