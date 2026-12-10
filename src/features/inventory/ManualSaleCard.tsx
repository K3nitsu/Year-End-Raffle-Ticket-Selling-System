import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ConfirmDialog, InlineAlert } from '../../components/UI';
import { can } from '../../lib/permissions';
import { formatDateTime } from '../../lib/format';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { formatPeso } from '../../lib/pricing';
import {
  formatTicketRanges,
  padTicketNumber,
  parseQuantity,
  parseTicketNumbers,
  pickTicketNumbers,
} from '../../lib/tickets';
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

  // 'numbers': staff type the numbers on the paper stubs. 'count': next free numbers.
  const [mode, setMode] = useState<'numbers' | 'count'>('numbers');
  const [numbersText, setNumbersText] = useState('');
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
      .select(
        'id, quantity, buyer_name, note, created_by_email, created_at, voided_at, void_reason, total_amount, raffle_tickets(ticket_number)',
      )
      .order('created_at', { ascending: false })
      .limit(20);
    if (!queryError) setSales((data as ManualSale[]) ?? []);
  }, []);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  if (!canAdd && sales.length === 0) return null;

  const available = summary?.available ?? 0;
  const soldNumbers = rows.filter((row) => row.state === 'SOLD').map((row) => row.ticket_number);
  const soldSet = new Set(soldNumbers);

  const parsed = parseTicketNumbers(numbersText);
  const alreadySold = parsed.numbers.filter((value) => soldSet.has(value));
  const quantity = mode === 'numbers' ? parsed.numbers.length || null : parseQuantity(quantityText);
  const tooMany = quantity !== null && quantity > available;

  let preview = '';
  if (mode === 'numbers') {
    preview = parsed.numbers.length ? formatTicketRanges(parsed.numbers) : '';
  } else if (quantity !== null && !tooMany) {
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
    if (mode === 'numbers' && parsed.error) {
      setError(parsed.error);
      return;
    }
    if (mode === 'numbers' && alreadySold.length) {
      setError(`Already sold: ${formatTicketRanges(alreadySold)}. Leave these out.`);
      return;
    }
    if (quantity === null) {
      setError(
        mode === 'numbers'
          ? 'Type the ticket numbers, for example 0751-0755.'
          : 'Type how many tickets were bought, for example 3.',
      );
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
    const details = { p_buyer_name: buyerName.trim() || null, p_note: note.trim() || null };
    const { data, error: rpcError } =
      mode === 'numbers'
        ? await supabase.rpc('add_manual_sale_numbers', { p_numbers: parsed.numbers, ...details })
        : await supabase.rpc('add_manual_sale', { p_quantity: quantity, ...details });
    setBusy(false);
    setConfirming(false);
    if (rpcError) {
      setError(safeErrorMessage(rpcError, 'The tickets could not be deducted. Nothing was changed.'));
      return;
    }
    const result = data as ManualSaleResult;
    setNotice(
      `Sold ${result.quantity} ticket(s): ${formatTicketRanges(result.ticket_numbers)}` +
        (result.total_amount != null ? ` (${formatPeso(Number(result.total_amount))} added to sales)` : '') +
        `. ${result.remaining_available} left.`,
    );
    setNumbersText('');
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
        Sold paper tickets face to face? Type the numbers on the stubs. They count as sold and are added to the sales
        total.
      </p>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}

      {canAdd ? (
        <form onSubmit={onSubmit} className="row g-2 align-items-end" noValidate>
          <div className="col-12">
            <div className="btn-group btn-group-sm" role="group" aria-label="How to pick numbers">
              <button
                type="button"
                className={`btn ${mode === 'numbers' ? 'btn-primary' : 'btn-outline-secondary'}`}
                aria-pressed={mode === 'numbers'}
                onClick={() => setMode('numbers')}
              >
                Numbers on the stubs
              </button>
              <button
                type="button"
                className={`btn ${mode === 'count' ? 'btn-primary' : 'btn-outline-secondary'}`}
                aria-pressed={mode === 'count'}
                onClick={() => setMode('count')}
              >
                Next free numbers
              </button>
            </div>
          </div>
          {mode === 'numbers' ? (
            <div className="col-12 col-sm-3">
              <label htmlFor="manual-numbers" className="form-label small fw-semibold mb-1">
                Ticket numbers
              </label>
              <input
                id="manual-numbers"
                className={`form-control ${parsed.error || alreadySold.length ? 'is-invalid' : ''}`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="0751-0755, 0760"
                value={numbersText}
                onChange={(event) => setNumbersText(event.target.value.slice(0, 600))}
                aria-describedby="manual-qty-hint"
              />
            </div>
          ) : (
            <div className="col-12 col-sm-3">
              <label htmlFor="manual-qty" className="form-label small fw-semibold mb-1">
                How many
              </label>
              <input
                id="manual-qty"
                className="form-control"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="3"
                value={quantityText}
                onChange={(event) => setQuantityText(event.target.value.replace(/[^\d]/g, '').slice(0, 3))}
                aria-describedby="manual-qty-hint"
              />
            </div>
          )}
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
              Mark sold
            </button>
          </div>
          <div className="col-12">
            <div id="manual-qty-hint" className="small text-secondary">
              {mode === 'numbers' && parsed.error
                ? parsed.error
                : mode === 'numbers' && alreadySold.length
                  ? `Already sold: ${formatTicketRanges(alreadySold)}.`
                  : tooMany
                    ? `Only ${available} available right now.`
                    : preview
                      ? `${quantity} ticket(s): ${preview}`
                      : `${available} available. Tickets held for pending online orders can't be used.`}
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
                    <td data-label="When" className="small">
                      {formatDateTime(sale.created_at)}
                    </td>
                    <td data-label="Tickets" className="small text-end">
                      <div>
                        {sale.raffle_tickets && sale.raffle_tickets.length ? (
                          <span className="mono">
                            {sale.raffle_tickets
                              .map((ticket) => ticket.ticket_number)
                              .sort((a, b) => a - b)
                              .map(padTicketNumber)
                              .join(', ')}
                          </span>
                        ) : (
                          sale.quantity
                        )}
                        {sale.total_amount != null && !sale.voided_at ? (
                          <span className="d-block text-secondary">{formatPeso(Number(sale.total_amount))}</span>
                        ) : null}
                      </div>
                    </td>
                    <td data-label="Buyer / note" className="small">
                      {[sale.buyer_name, sale.note].filter(Boolean).join(' - ') || '—'}
                      {sale.voided_at ? <span className="d-block">Undone: {sale.void_reason}</span> : null}
                    </td>
                    <td data-label="By" className="small">
                      {sale.created_by_email ?? '—'}
                    </td>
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
          title="Mark these tickets sold?"
          confirmLabel={`Mark ${quantity} sold`}
          busy={busy}
          onConfirm={() => void confirmSale()}
          onCancel={() => setConfirming(false)}
        >
          <p className="mb-2">
            {quantity} ticket(s) will be marked sold{buyerName.trim() ? ` to ${buyerName.trim()}` : ''}
            {preview ? `: ${preview}` : ''}. They are added to the sales total.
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
