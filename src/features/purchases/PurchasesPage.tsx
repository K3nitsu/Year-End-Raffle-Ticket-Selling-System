import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PURCHASE_STATUSES, STATUS_LABELS, type PurchaseStatus } from '../../lib/constants';
import { formatDateTime } from '../../lib/format';
import { formatPeso } from '../../lib/pricing';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { can } from '../../lib/permissions';
import { EmptyState, InlineAlert, Loading, StatusBadge } from '../../components/UI';
import { downloadCsv, PURCHASE_EXPORT_COLUMNS, purchaseSearchFilter, toCsv, type PurchaseWithTickets } from './csv';
import { formatTicketRanges } from '../../lib/tickets';
import { useAuth } from '../auth/AuthProvider';

const PAGE_SIZE = 10;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase();
}

function readStatus(value: string | null): PurchaseStatus | '' {
  return value && (PURCHASE_STATUSES as readonly string[]).includes(value) ? (value as PurchaseStatus) : '';
}

export function PurchasesPage() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<PurchaseStatus | ''>(readStatus(params.get('status')));
  const [search, setSearch] = useState(params.get('q') ?? '');
  // The query runs on the debounced value, not on every keystroke.
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const requestId = useRef(0);
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<PurchaseWithTickets[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    // Close short payments whose deadline passed (and ban those emails) first.
    await supabase.rpc('enforce_unpaid_balances').then(
      () => undefined,
      () => undefined,
    );
    const from = (page - 1) * PAGE_SIZE;
    let query = supabase
      .from('purchases')
      .select('*, raffle_tickets(ticket_number)', { count: 'exact' })
      .order('created_at', { ascending: sort === 'oldest' })
      .range(from, from + PAGE_SIZE - 1);

    if (status) query = query.eq('status', status);
    const searchFilter = purchaseSearchFilter(debouncedSearch);
    if (searchFilter) query = query.or(searchFilter);

    const { data, count: total, error: queryError } = await query;
    // A newer request was started while this one ran: drop the stale result.
    if (id !== requestId.current) return;
    if (queryError) {
      setError(safeErrorMessage(queryError));
      setRows([]);
      setCount(0);
    } else {
      setRows((data as PurchaseWithTickets[]) ?? []);
      setCount(total ?? 0);
    }
    setLoading(false);
  }, [page, debouncedSearch, sort, status]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const next: Record<string, string> = {};
    if (status) next.status = status;
    if (search.trim()) next.q = search.trim();
    setParams(next, { replace: true });
  }, [status, search, setParams]);

  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    let query = supabase
      .from('purchases')
      .select('*, raffle_tickets(ticket_number)')
      .order('created_at', { ascending: false })
      .limit(1000);
    if (status) query = query.eq('status', status);
    // Export exactly what the list shows, including the search box.
    const searchFilter = purchaseSearchFilter(search);
    if (searchFilter) query = query.or(searchFilter);
    const { data, error: exportError } = await query;
    setExporting(false);
    if (exportError) {
      setError(safeErrorMessage(exportError));
      return;
    }
    const list = (data as PurchaseWithTickets[]) ?? [];
    downloadCsv(`purchases-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(list, PURCHASE_EXPORT_COLUMNS));
    void supabase.rpc('record_audit_event', {
      p_action: 'PURCHASE_EXPORT',
      p_target_type: 'purchases',
      p_target_id: null,
      p_metadata: { rows: list.length, status: status || 'ALL', search: search.trim() || null },
    });
  };

  const canExport = useMemo(() => can(profile?.role, 'export:run'), [profile]);

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Purchases</h1>
          <p className="small text-secondary mb-0">
            {count} record{count === 1 ? '' : 's'} match the current filters.
          </p>
        </div>
        {canExport ? (
          <button className="btn btn-outline-secondary btn-sm" onClick={() => void handleExport()} disabled={exporting}>
            {exporting ? 'Preparing\u2026' : 'Export CSV'}
          </button>
        ) : null}
      </header>

      <div className="chip-scroll mb-3" role="group" aria-label="Quick status filter">
        {(['', ...PURCHASE_STATUSES] as Array<PurchaseStatus | ''>).map((value) => (
          <button
            key={value || 'ALL'}
            type="button"
            className={`btn btn-sm ${status === value ? 'btn-primary' : 'btn-outline-secondary'}`}
            aria-pressed={status === value}
            onClick={() => {
              setStatus(value);
              setPage(1);
            }}
          >
            {value ? STATUS_LABELS[value] : 'All purchases'}
          </button>
        ))}
      </div>

      <form
        className="card-clean p-3 mb-3"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setDebouncedSearch(search);
        }}
      >
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-6">
            <label className="form-label small fw-semibold mb-1" htmlFor="search">
              Search
            </label>
            <input
              id="search"
              className="form-control form-control-sm"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Name, email, reference or payment ref"
            />
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small fw-semibold mb-1" htmlFor="status">
              Status
            </label>
            <select
              id="status"
              className="form-select form-select-sm"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as PurchaseStatus | '');
                setPage(1);
              }}
            >
              <option value="">All</option>
              {(Object.keys(STATUS_LABELS) as PurchaseStatus[]).map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small fw-semibold mb-1" htmlFor="sort">
              Sort
            </label>
            <select
              id="sort"
              className="form-select form-select-sm"
              value={sort}
              onChange={(event) => setSort(event.target.value as 'newest' | 'oldest')}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <button className="btn btn-primary btn-sm w-100" type="submit">
              Apply
            </button>
          </div>
        </div>
      </form>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {loading ? <Loading label={'Loading purchases\u2026'} /> : null}

      {!loading && rows.length === 0 ? (
        <div className="card-clean">
          <EmptyState title="No purchases found" hint="Change the filters or wait for new submissions." />
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="card-clean p-2 p-md-3">
          <div className="d-md-none">
            {rows.map((row) => {
              const numbers = (row.raffle_tickets ?? []).map((ticket) => ticket.ticket_number);
              return (
                <Link key={row.id} to={`/staff/purchases/${row.id}`} className="purchase-card">
                  <div className="d-flex justify-content-between align-items-start gap-2">
                    <div className="d-flex align-items-center gap-2 min-w-0">
                      <span className="avatar" aria-hidden="true">
                        {initials(row.buyer_full_name)}
                      </span>
                      <div className="min-w-0">
                        <div className="fw-semibold small text-truncate">{row.buyer_full_name}</div>
                        <div className="small text-secondary mono">{row.purchase_reference}</div>
                      </div>
                    </div>
                    <StatusBadge status={row.status} />
                    {row.status === 'PENDING' && row.amount_paid != null && Number(row.amount_paid) < Number(row.total_amount) ? (
                      <span className="badge text-bg-danger ms-1">Owes balance</span>
                    ) : null}
                    {row.receipt_app ? (
                      <span className="badge text-bg-warning ms-1">{row.receipt_app} receipt</span>
                    ) : null}
                  </div>
                  <div className="d-flex justify-content-between small mt-2 ps-5">
                    <span className="text-secondary">
                      {row.quantity} ticket{row.quantity === 1 ? '' : 's'}
                      {numbers.length ? ` \u00b7 #${formatTicketRanges(numbers)}` : ''}
                    </span>
                    <span className="fw-semibold">{formatPeso(row.total_amount)}</span>
                  </div>
                  <div className="small text-secondary ps-5">{formatDateTime(row.created_at)}</div>
                </Link>
              );
            })}
          </div>
          <div className="table-responsive d-none d-md-block">
            <table className="table table-modern align-middle mb-2">
              <thead>
                <tr>
                  <th scope="col">Buyer</th>
                  <th scope="col">Reference</th>
                  <th scope="col" className="text-end">
                    Qty
                  </th>
                  <th scope="col" className="text-end">
                    Amount
                  </th>
                  <th scope="col">Raffle tickets</th>
                  <th scope="col">Submitted</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const numbers = (row.raffle_tickets ?? []).map((ticket) => ticket.ticket_number);
                  return (
                    <tr
                      key={row.id}
                      className="row-link"
                      onClick={(event) => {
                        if ((event.target as HTMLElement).closest('a')) return;
                        navigate(`/staff/purchases/${row.id}`);
                      }}
                    >
                      <td>
                        <div className="d-flex align-items-center gap-2">
                          <span className="avatar" aria-hidden="true">
                            {initials(row.buyer_full_name)}
                          </span>
                          <div className="min-w-0">
                            <Link
                              to={`/staff/purchases/${row.id}`}
                              className="fw-semibold small text-decoration-none text-body d-block"
                            >
                              {row.buyer_full_name}
                            </Link>
                            <div className="small text-secondary text-truncate" style={{ maxWidth: 240 }}>
                              {row.buyer_email}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="small mono text-nowrap">{row.purchase_reference}</td>
                      <td className="small text-end">{row.quantity}</td>
                      <td className="small text-end fw-semibold text-nowrap">{formatPeso(row.total_amount)}</td>
                      <td className="small text-nowrap">
                        {numbers.length ? formatTicketRanges(numbers) : <span className="text-secondary">{'\u2014'}</span>}
                      </td>
                      <td className="small text-secondary text-nowrap">{formatDateTime(row.created_at)}</td>
                      <td>
                        <StatusBadge status={row.status} />
                    {row.status === 'PENDING' && row.amount_paid != null && Number(row.amount_paid) < Number(row.total_amount) ? (
                      <span className="badge text-bg-danger ms-1">Owes balance</span>
                    ) : null}
                    {row.receipt_app ? (
                      <span className="badge text-bg-warning ms-1">{row.receipt_app} receipt</span>
                    ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="d-flex justify-content-between align-items-center small">
            <span className="text-secondary">
              Page {page} of {pageCount}
            </span>
            <div className="d-flex gap-2">
              <button
                className="btn btn-outline-secondary btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                Previous
              </button>
              <button
                className="btn btn-outline-secondary btn-sm"
                disabled={page >= pageCount}
                onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
