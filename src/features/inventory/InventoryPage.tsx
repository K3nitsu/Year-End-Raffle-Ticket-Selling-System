import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { CapacityBar, EmptyState, InlineAlert, Loading, StatCard } from '../../components/UI';
import { formatTicketRanges } from '../../lib/tickets';
import type { InventoryRow, InventorySummary } from '../../types';
import { ManualSaleCard } from './ManualSaleCard';

export function InventoryPage() {
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'ALL' | 'AVAILABLE' | 'SOLD'>('ALL');

  const load = useCallback(async () => {
    setLoading(true);
    const [summaryResult, rowsResult] = await Promise.all([
      supabase.from('v_inventory_summary').select('*').maybeSingle(),
      supabase.from('v_ticket_inventory').select('*').order('ticket_number'),
    ]);
    if (summaryResult.error || rowsResult.error) {
      setError(safeErrorMessage(summaryResult.error ?? rowsResult.error));
    } else {
      setSummary(summaryResult.data as InventorySummary);
      setRows((rowsResult.data as InventoryRow[]) ?? []);
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = filter === 'ALL' ? rows : rows.filter((row) => row.state === filter);

  // One line per purchase instead of one per ticket.
  const assignments = Object.values(
    rows
      .filter((row) => row.state === 'SOLD')
      .reduce<Record<string, { reference: string; numbers: number[]; assignedAt: string | null }>>((acc, row) => {
        const key = row.purchase_id ?? row.manual_sale_id ?? String(row.ticket_number);
        acc[key] ??= { reference: row.purchase_reference ?? '\u2014', numbers: [], assignedAt: row.assigned_at };
        acc[key].numbers.push(row.ticket_number);
        return acc;
      }, {}),
  ).sort((a, b) => a.numbers[0] - b.numbers[0]);

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Raffle tickets</h1>
          <p className="small text-secondary mb-0">Numbers 751 to 875. Reserved tickets have no number until approval.</p>
        </div>
        <button className="btn btn-outline-secondary btn-sm" onClick={() => void load()}>
          Refresh
        </button>
      </header>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {loading ? <Loading label="Loading inventory..." /> : null}

      {summary ? (
        <div className="row g-3 mb-4">
          <div className="col-6 col-lg-3">
            <StatCard accent="slate" label="Capacity" value={summary.capacity} hint="Numbers 751 to 875" />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard accent="blue" label="Sold" value={summary.sold} hint="Numbered and approved" />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard accent="gold" label="Reserved" value={summary.reserved} hint="Pending, not yet numbered" />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard accent="green" label="Available" value={summary.available} hint="Can still be requested" />
          </div>
          <div className="col-12">
            <div className="card-clean p-3">
              <CapacityBar sold={summary.sold} reserved={summary.reserved} capacity={summary.capacity} />
            </div>
          </div>
        </div>
      ) : null}

      {summary && summary.available + summary.reserved + summary.sold !== summary.capacity ? (
        <InlineAlert tone="danger">Inventory does not reconcile to 125. Check the database records.</InlineAlert>
      ) : null}

      <ManualSaleCard summary={summary} rows={rows} onChanged={() => void load()} />

      <div className="card-clean p-3 p-md-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h2 className="section-title mb-1">All raffle ticket numbers</h2>
            <div className="ticket-legend small text-secondary d-flex gap-3">
              <span>
                <span className="swatch" style={{ background: '#0f2a5f' }} />
                Sold
              </span>
              <span>
                <span className="swatch" style={{ background: '#fff' }} />
                Free
              </span>
              <span>Hover a sold number to see its purchase.</span>
            </div>
          </div>
          <div className="btn-group btn-group-sm" role="group" aria-label="Filter ticket state">
            {(['ALL', 'AVAILABLE', 'SOLD'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`btn ${filter === value ? 'btn-primary' : 'btn-outline-secondary'}`}
                onClick={() => setFilter(value)}
                aria-pressed={filter === value}
              >
                {value === 'ALL' ? 'All' : value === 'SOLD' ? 'Sold' : 'Available'}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 && !loading ? (
          <EmptyState title="No tickets in this view" />
        ) : (
          <div className="ticket-grid mb-4">
            {visible.map((row) => (
              <div
                key={row.ticket_number}
                className="ticket-cell"
                data-state={row.state}
                title={row.purchase_reference ? `${row.state} - ${row.purchase_reference}` : row.state}
              >
                {row.ticket_number}
              </div>
            ))}
          </div>
        )}

        <h3 className="h6 fw-semibold">Sold ticket assignments</h3>
        {assignments.length === 0 ? (
          <p className="small text-secondary mb-0">No tickets assigned yet.</p>
        ) : (
          <div className="table-responsive">
            <table className="table table-stack table-modern table-sm mb-0">
              <thead>
                <tr>
                  <th scope="col">Ticket numbers</th>
                  <th scope="col" className="text-end">
                    Count
                  </th>
                  <th scope="col">Purchase reference</th>
                  <th scope="col">Assigned</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((item) => (
                  <tr key={item.reference + item.numbers[0]}>
                    <td data-label="Tickets" className="fw-semibold small">{formatTicketRanges(item.numbers)}</td>
                    <td data-label="Count" className="small text-end">{item.numbers.length}</td>
                    <td data-label="Reference" className="small mono">{item.reference}</td>
                    <td data-label="Assigned" className="small text-secondary">{formatDateTime(item.assignedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
