import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { EmptyState, InlineAlert, Loading } from '../../components/UI';
import type { AuditLogRow } from '../../types';

const PAGE_SIZE = 25;

export function AuditPage() {
  const [rows, setRows] = useState<AuditLogRow[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const from = (page - 1) * PAGE_SIZE;
    const { data, error: queryError } = await supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (queryError) {
      setError(safeErrorMessage(queryError));
    } else {
      setRows((data as AuditLogRow[]) ?? []);
      setError(null);
    }
    setLoading(false);
  }, [page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Audit log</h1>
          <p className="small text-secondary mb-0">Append-only record of sensitive actions. Newest first.</p>
        </div>
        <button className="btn btn-outline-secondary btn-sm" onClick={() => void load()}>
          Refresh
        </button>
      </header>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {loading ? <Loading label="Loading audit entries..." /> : null}

      {!loading && rows.length === 0 ? (
        <div className="card-clean">
          <EmptyState title="No audit entries yet" />
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="card-clean p-3">
          <div className="table-responsive">
            <table className="table table-sm mb-2">
              <thead>
                <tr className="small text-secondary">
                  <th scope="col">Time</th>
                  <th scope="col">Action</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Target</th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="small text-nowrap">{formatDateTime(row.created_at)}</td>
                    <td className="small fw-semibold">{row.action}</td>
                    <td className="small text-secondary">{row.actor_email ?? 'System / buyer'}</td>
                    <td className="small">
                      {row.target_type ?? '-'}
                      {row.target_id ? (
                        <div className="text-secondary text-truncate" style={{ maxWidth: 160 }}>
                          {row.target_id}
                        </div>
                      ) : null}
                    </td>
                    <td className="small text-secondary">
                      <code className="small">{JSON.stringify(row.metadata)}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="d-flex justify-content-between small">
            <span className="text-secondary">Page {page}</span>
            <div className="d-flex gap-2">
              <button
                className="btn btn-outline-secondary btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((v) => v - 1)}
              >
                Previous
              </button>
              <button
                className="btn btn-outline-secondary btn-sm"
                disabled={rows.length < PAGE_SIZE}
                onClick={() => setPage((v) => v + 1)}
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
