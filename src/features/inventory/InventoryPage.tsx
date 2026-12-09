import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { EmptyState, InlineAlert, Loading, StatCard } from '../../components/UI';
import type { InventoryRow, InventorySummary } from '../../types';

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

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Ticket inventory</h1>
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
            <StatCard label="Capacity" value={summary.capacity} />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard label="Sold" value={summary.sold} />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard label="Reserved" value={summary.reserved} hint="Pending, not yet numbered" />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard label="Available" value={summary.available} />
          </div>
        </div>
      ) : null}

      {summary && summary.available + summary.reserved + summary.sold !== summary.capacity ? (
        <InlineAlert tone="danger">Inventory does not reconcile to 125. Check the database records.</InlineAlert>
      ) : null}

      <div className="card-clean p-3 p-md-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h2 className="section-title mb-0">All ticket numbers</h2>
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
        {rows.filter((row) => row.state === 'SOLD').length === 0 ? (
          <p className="small text-secondary mb-0">No tickets assigned yet.</p>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr className="small text-secondary">
                  <th scope="col">Ticket</th>
                  <th scope="col">Purchase reference</th>
                  <th scope="col">Assigned</th>
                </tr>
              </thead>
              <tbody>
                {rows
                  .filter((row) => row.state === 'SOLD')
                  .map((row) => (
                    <tr key={row.ticket_number}>
                      <td className="fw-semibold small">{row.ticket_number}</td>
                      <td className="small">{row.purchase_reference}</td>
                      <td className="small">{formatDateTime(row.assigned_at)}</td>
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
