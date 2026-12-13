import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDateTime } from '../../lib/format';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { EmptyState, InlineAlert, Loading } from '../../components/UI';
import type { EmailOutboxRow } from '../../types';

const TYPE_LABELS: Record<string, string> = {
  RECEIVED: 'Order received',
  APPROVAL: 'Approved',
  REJECTION: 'Not approved',
};

const STATUS_LABELS: Record<string, string> = { SENT: 'Sent', FAILED: 'Failed', PENDING: 'Waiting' };

interface ComposeEmailLog {
  id: number;
  target_id: string | null;
  created_at: string;
  metadata: { recipient_email?: string; subject?: string };
}

export function EmailOutboxPage() {
  const [rows, setRows] = useState<EmailOutboxRow[]>([]);
  const [composeRows, setComposeRows] = useState<ComposeEmailLog[]>([]);
  const [composeError, setComposeError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data, error: queryError }, compose] = await Promise.all([
      supabase.from('email_outbox').select('*').order('created_at', { ascending: false }).limit(100),
      supabase
        .from('audit_logs')
        .select('id, target_id, created_at, metadata')
        .eq('action', 'BUYER_EMAIL_SENT')
        .order('created_at', { ascending: false })
        .limit(100),
    ]);
    setComposeError(Boolean(compose.error));
    setComposeRows((compose.data as ComposeEmailLog[] | null) ?? []);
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
    setNotice('Email sent.');
    void load();
  };

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Email delivery</h1>
          <p className="small text-secondary mb-0">
            Track automatic emails and messages sent from Compose email.
          </p>
        </div>
        <button className="btn btn-outline-secondary btn-sm" onClick={() => void load()}>
          Refresh
        </button>
      </header>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {loading ? <Loading label="Loading emails..." /> : null}

      {!loading && !error && !composeError && rows.length === 0 && composeRows.length === 0 ? (
        <div className="card-clean">
          <EmptyState title="No emails yet" hint="Emails show here after someone buys a raffle ticket." />
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="card-clean p-3">
          <div className="table-responsive">
            <table className="table table-stack table-sm align-middle mb-0">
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
                    <td data-label="Email" className="small fw-semibold">{TYPE_LABELS[row.notification_type] ?? row.notification_type}</td>
                    <td data-label="To" className="small">{row.recipient_email}</td>
                    <td data-label="Status" className="small">
                      <span
                        className={`badge ${
                          row.status === 'SENT'
                            ? 'text-bg-success'
                            : row.status === 'FAILED'
                              ? 'text-bg-danger'
                              : 'text-bg-warning'
                        }`}
                      >
                        {STATUS_LABELS[row.status] ?? row.status}
                      </span>
                    </td>
                    <td data-label="Tries" className="small">{row.attempt_count}</td>
                    <td data-label="Queued" className="small">{formatDateTime(row.created_at)}</td>
                    <td data-label="Error" className="small text-secondary">{row.last_error_summary ?? '-'}</td>
                    <td data-label="" className="text-end">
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
      {composeError && <InlineAlert tone="danger">Could not load Compose email history.</InlineAlert>}
      {composeRows.length > 0 && (
        <section className="card-clean p-3 mt-3">
          <h2 className="h5 fw-bold">Compose emails</h2>
          <div className="table-responsive">
            <table className="table table-stack table-sm align-middle mb-0">
              <thead>
                <tr className="small text-secondary">
                  <th scope="col">Subject</th>
                  <th scope="col">Recipient</th>
                  <th scope="col">Status</th>
                  <th scope="col">Sent at</th>
                </tr>
              </thead>
              <tbody>
                {composeRows.map((row) => (
                  <tr key={row.id}>
                    <td data-label="Subject" className="small fw-semibold">{row.metadata.subject ?? 'Custom email'}</td>
                    <td data-label="To" className="small">
                      {row.metadata.recipient_email ?? (
                        row.target_id ? <Link to={`/staff/purchases/${row.target_id}`}>View purchase</Link> : 'Unavailable'
                      )}
                    </td>
                    <td data-label="Status" className="small">
                      <span className="badge text-bg-success">Accepted by Brevo</span>
                    </td>
                    <td data-label="Sent at" className="small">{formatDateTime(row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
