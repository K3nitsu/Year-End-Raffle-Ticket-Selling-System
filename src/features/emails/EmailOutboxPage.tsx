import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { EmptyState, InlineAlert, Loading } from '../../components/UI';
import type { EmailOutboxRow } from '../../types';

export function EmailOutboxPage() {
  const [rows, setRows] = useState<EmailOutboxRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: queryError } = await supabase
      .from('email_outbox')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (queryError) {
      setError(safeErrorMessage(queryError));
    } else {
      setRows((data as EmailOutboxRow[]) ?? []);
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const retry = async (row: EmailOutboxRow) => {
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    const { data, error: functionError } = await supabase.functions.invoke('process-email-outbox', {
      body: { outboxId: row.id },
    });
    setBusyId(null);
    const result = (data?.results as Array<{ status: string; error?: string }> | undefined)?.[0];
    if (functionError || data?.error || !result || result.status !== 'SENT') {
      setError(
        data?.error ??
          result?.error ??
          (functionError ? functionError.message : null) ??
          'The email was not sent. Check the error column and try again.',
      );
      void load();
      return;
    }
    setNotice('The email was accepted by Brevo. Ticket numbers were not changed.');
    void load();
  };

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Email delivery</h1>
          <p className="small text-secondary mb-0">
            Approval emails queue after the purchase is approved. Failures never undo an approval.
          </p>
        </div>
        <button className="btn btn-outline-secondary btn-sm" onClick={() => void load()}>
          Refresh
        </button>
      </header>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {loading ? <Loading label="Loading email jobs..." /> : null}

      {!loading && rows.length === 0 ? (
        <div className="card-clean">
          <EmptyState title="No email jobs yet" hint="Approved or rejected purchases appear here." />
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="card-clean p-3">
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr className="small text-secondary">
                  <th scope="col">Type</th>
                  <th scope="col">Recipient</th>
                  <th scope="col">Status</th>
                  <th scope="col">Attempts</th>
                  <th scope="col">Created</th>
                  <th scope="col">Last error</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="small fw-semibold">{row.notification_type}</td>
                    <td className="small">{row.recipient_email}</td>
                    <td className="small">
                      <span
                        className={`badge ${
                          row.status === 'SENT'
                            ? 'text-bg-success'
                            : row.status === 'FAILED'
                              ? 'text-bg-danger'
                              : 'text-bg-warning'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="small">{row.attempt_count}</td>
                    <td className="small">{formatDateTime(row.created_at)}</td>
                    <td className="small text-secondary">{row.last_error_summary ?? '-'}</td>
                    <td className="text-end">
                      {row.status !== 'SENT' ? (
                        <button
                          className="btn btn-outline-secondary btn-sm"
                          onClick={() => void retry(row)}
                          disabled={busyId === row.id}
                        >
                          {busyId === row.id ? 'Sending...' : 'Retry'}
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
    </>
  );
}
