import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SECTIONS, STATUS_LABELS, type PurchaseStatus } from '../../lib/constants';
import { formatDateTime } from '../../lib/format';
import { formatPeso } from '../../lib/pricing';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { can } from '../../lib/permissions';
import { EmptyState, InlineAlert, Loading, StatusBadge } from '../../components/UI';
import { downloadCsv, PURCHASE_EXPORT_COLUMNS, toCsv } from './csv';
import { useAuth } from '../auth/AuthProvider';
import type { Purchase } from '../../types';

const PAGE_SIZE = 10;

export function PurchasesPage() {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<PurchaseStatus | ''>((params.get('status') as PurchaseStatus) ?? '');
  const [section, setSection] = useState(params.get('section') ?? '');
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Purchase[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const from = (page - 1) * PAGE_SIZE;
    let query = supabase
      .from('purchases')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: sort === 'oldest' })
      .range(from, from + PAGE_SIZE - 1);

    if (status) query = query.eq('status', status);
    if (section) query = query.eq('section', section);
    const cleanSearch = search.trim().replace(/[,()%*]/g, '');
    if (cleanSearch) {
      query = query.or(
        `buyer_full_name.ilike.%${cleanSearch}%,buyer_email.ilike.%${cleanSearch}%,purchase_reference.ilike.%${cleanSearch}%,gcash_reference.ilike.%${cleanSearch}%`,
      );
    }

    const { data, count: total, error: queryError } = await query;
    if (queryError) {
      setError(safeErrorMessage(queryError));
      setRows([]);
      setCount(0);
    } else {
      setRows((data as Purchase[]) ?? []);
      setCount(total ?? 0);
    }
    setLoading(false);
  }, [page, search, section, sort, status]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const next: Record<string, string> = {};
    if (status) next.status = status;
    if (section) next.section = section;
    if (search.trim()) next.q = search.trim();
    setParams(next, { replace: true });
  }, [status, section, search, setParams]);

  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    let query = supabase.from('purchases').select('*').order('created_at', { ascending: false }).limit(1000);
    if (status) query = query.eq('status', status);
    if (section) query = query.eq('section', section);
    const { data, error: exportError } = await query;
    setExporting(false);
    if (exportError) {
      setError(safeErrorMessage(exportError));
      return;
    }
    const list = (data as Purchase[]) ?? [];
    downloadCsv(`purchases-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(list, PURCHASE_EXPORT_COLUMNS));
    void supabase.rpc('record_audit_event', {
      p_action: 'PURCHASE_EXPORT',
      p_target_type: 'purchases',
      p_target_id: null,
      p_metadata: { rows: list.length, status: status || 'ALL', section: section || 'ALL' },
    });
  };

  const canExport = useMemo(() => can(profile?.role, 'export:run'), [profile]);

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Purchases</h1>
          <p className="small text-secondary mb-0">{count} record(s) match the current filters.</p>
        </div>
        {canExport ? (
          <button className="btn btn-outline-secondary btn-sm" onClick={() => void handleExport()} disabled={exporting}>
            {exporting ? 'Preparing\u2026' : 'Export CSV'}
          </button>
        ) : null}
      </header>

      <form
        className="card-clean p-3 mb-3"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          void load();
        }}
      >
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-4">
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
              placeholder="Name, email, reference or GCash ref"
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
            <label className="form-label small fw-semibold mb-1" htmlFor="section">
              Section
            </label>
            <select
              id="section"
              className="form-select form-select-sm"
              value={section}
              onChange={(event) => {
                setSection(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All</option>
              {SECTIONS.map((value) => (
                <option key={value} value={value}>
                  {value}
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
      {loading ? <Loading label="Loading purchases\u2026" /> : null}

      {!loading && rows.length === 0 ? (
        <div className="card-clean">
          <EmptyState title="No purchases found" hint="Change the filters or wait for new submissions." />
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="card-clean p-2 p-md-3">
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-2">
              <thead>
                <tr className="small text-secondary">
                  <th scope="col">Buyer</th>
                  <th scope="col">Section</th>
                  <th scope="col" className="text-end">
                    Qty
                  </th>
                  <th scope="col" className="text-end">
                    Amount
                  </th>
                  <th scope="col">Submitted</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="fw-semibold small">{row.buyer_full_name}</div>
                      <div className="small text-secondary">{row.buyer_email}</div>
                      <div className="small text-secondary">{row.purchase_reference}</div>
                    </td>
                    <td className="small">{row.section}</td>
                    <td className="small text-end">{row.quantity}</td>
                    <td className="small text-end">{formatPeso(row.total_amount)}</td>
                    <td className="small">{formatDateTime(row.created_at)}</td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="text-end">
                      <Link className="btn btn-outline-secondary btn-sm" to={`/staff/purchases/${row.id}`}>
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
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
