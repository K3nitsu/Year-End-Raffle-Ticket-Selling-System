import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { formatDateTime } from '../../lib/format';
import { formatPeso } from '../../lib/pricing';
import { StatusBadge } from '../../components/UI';
import type { PurchaseStatusView } from '../../types';

export function PurchaseStatusPage() {
  const [params, setParams] = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [result, setResult] = useState<PurchaseStatusView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const lookup = useCallback(async (value: string) => {
    const clean = value.trim();
    if (!clean) {
      setError('Enter your status token or open the link from your purchase.');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    const { data, error: rpcError } = await supabase.rpc('get_purchase_status', { p_token: clean });
    setBusy(false);
    if (rpcError) {
      setError(safeErrorMessage(rpcError));
      return;
    }
    if (!data) {
      setError('No purchase matches this token. Check the full link from your purchase.');
      return;
    }
    setResult(data as PurchaseStatusView);
  }, []);

  useEffect(() => {
    const fromUrl = params.get('token');
    if (fromUrl) void lookup(fromUrl);
  }, [params, lookup]);

  return (
    <div className="container py-5" style={{ maxWidth: 760 }}>
      <h1 className="h3 fw-bold">Check your purchase status</h1>
      <p className="small text-secondary">
        Use the private link from your purchase. Your reference number or email alone is not enough.
      </p>

      <form
        className="card-clean p-4 mb-4"
        onSubmit={(event) => {
          event.preventDefault();
          setParams(token.trim() ? { token: token.trim() } : {});
          void lookup(token);
        }}
      >
        <label className="form-label small fw-semibold" htmlFor="token">
          Status token
        </label>
        <div className="d-flex flex-column flex-sm-row gap-2">
          <input
            id="token"
            className="form-control"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="off"
          />
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Checking\u2026' : 'Check status'}
          </button>
        </div>
      </form>

      {error ? (
        <div className="alert alert-warning small" role="alert">
          {error}
        </div>
      ) : null}

      {result ? (
        <div className="card-clean p-4">
          <div className="d-flex flex-wrap justify-content-between gap-2 align-items-center mb-3">
            <h2 className="h5 fw-bold mb-0">{result.purchase_reference}</h2>
            <StatusBadge status={result.status} />
          </div>
          <dl className="row small mb-0">
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Name</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{result.buyer_full_name}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Program</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{result.program}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Section</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{result.section}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Tickets</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{result.quantity}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Amount</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{formatPeso(result.total_amount)}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Submitted</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{formatDateTime(result.created_at)}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Ticket numbers</dt>
            <dd className="col-7 col-sm-8 fw-semibold">
              {result.status === 'APPROVED' && result.ticket_numbers.length > 0
                ? result.ticket_numbers.join(', ')
                : 'Not assigned yet'}
            </dd>
          </dl>

          {result.status === 'PENDING' ? (
            <p className="small text-secondary mt-3 mb-0">
              Your screenshot is under manual verification. Ticket numbers are not assigned yet.
            </p>
          ) : null}
          {result.status === 'REJECTED' ? (
            <div className="alert alert-danger small mt-3 mb-0">
              <strong>Rejected.</strong> {result.rejection_reason ?? 'Contact the organizers for details.'}
            </div>
          ) : null}
        </div>
      ) : null}

      <p className="small text-secondary mt-4 mb-0">
        <Link to="/">Back to the raffle purchase page</Link>
      </p>
    </div>
  );
}
