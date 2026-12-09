import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { formatDateTime } from '../../lib/format';
import { formatPeso } from '../../lib/pricing';
import { StatusBadge, TicketChips } from '../../components/UI';
import type { PurchaseStatusView, RaffleSettings } from '../../types';
import { paymentAccounts } from '../../lib/paymentMethods';
import { TopUpForm } from './TopUpForm';

export function PurchaseStatusPage() {
  const [params, setParams] = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [result, setResult] = useState<PurchaseStatusView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState<RaffleSettings | null>(null);

  useEffect(() => {
    void supabase
      .from('raffle_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data }) => setSettings((data as RaffleSettings | null) ?? null));
  }, []);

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
            spellCheck={false}
            placeholder="Paste the token from your status link"
          />
          <button className="btn btn-primary text-nowrap px-4" type="submit" disabled={busy}>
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
          <div className="d-flex flex-wrap justify-content-between gap-2 align-items-center mb-4">
            <div>
              <div className="small text-secondary">Purchase reference</div>
              <h2 className="h4 fw-bold mb-0 mono">{result.purchase_reference}</h2>
            </div>
            <StatusBadge status={result.status} />
          </div>

          <ol className="timeline mb-4" aria-label="Purchase progress">
            <li className="done">
              <span className="node">{'\u2713'}</span>
              Submitted
            </li>
            <li className={result.status === 'PENDING' ? 'current' : 'done'}>
              <span className="node">{result.status === 'PENDING' ? '2' : '\u2713'}</span>
              Payment check
            </li>
            <li className={result.status === 'APPROVED' ? 'done' : result.status === 'REJECTED' ? 'failed' : ''}>
              <span className="node">
                {result.status === 'APPROVED' ? '\u2713' : result.status === 'REJECTED' ? '\u2715' : '3'}
              </span>
              {result.status === 'REJECTED' ? 'Not approved' : 'Tickets assigned'}
            </li>
          </ol>

          {result.status === 'APPROVED' && result.ticket_numbers.length > 0 ? (
            <div className="mb-4">
              <div className="small fw-semibold mb-2">
                Your ticket number{result.ticket_numbers.length === 1 ? '' : 's'}
              </div>
              <TicketChips numbers={result.ticket_numbers} />
            </div>
          ) : null}

          {result.status === 'PENDING' && Number(result.balance_due ?? 0) > 0 ? (
            <TopUpForm
              token={(params.get('token') ?? token).trim()}
              accounts={paymentAccounts(settings)}
              balanceDue={Number(result.balance_due)}
              dueAt={result.top_up_due_at ?? null}
              onPaid={() => void lookup((params.get('token') ?? token).trim())}
            />
          ) : result.status === 'PENDING' ? (
            <div className="alert alert-warning small">
              Your screenshot is under manual verification. Ticket numbers are assigned after approval.
            </div>
          ) : null}
          {result.status !== 'REJECTED' && Number(result.change_due ?? 0) > 0 ? (
            <div className="alert alert-info small">
              You paid {formatPeso(Number(result.change_due))} more than the total. Contact the SSC staff to get your
              change.
            </div>
          ) : null}
          {result.status === 'REJECTED' ? (
            <div className="alert alert-danger small">
              <strong>Not approved.</strong> {result.rejection_reason ?? 'Contact the organizers for details.'}
            </div>
          ) : null}

          <dl className="row small mb-0">
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Name</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{result.buyer_full_name}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Tickets</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{result.quantity}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Amount</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{formatPeso(result.total_amount)}</dd>
            {result.amount_paid != null ? (
              <>
                <dt className="col-5 col-sm-4 text-secondary fw-normal">Paid so far</dt>
                <dd className="col-7 col-sm-8 fw-semibold">{formatPeso(Number(result.amount_paid))}</dd>
              </>
            ) : null}
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Submitted</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{formatDateTime(result.created_at)}</dd>
            {result.reviewed_at ? (
              <>
                <dt className="col-5 col-sm-4 text-secondary fw-normal">Reviewed</dt>
                <dd className="col-7 col-sm-8 fw-semibold">{formatDateTime(result.reviewed_at)}</dd>
              </>
            ) : null}
          </dl>
        </div>
      ) : null}

      <p className="small text-secondary mt-4 mb-0">
        <Link to="/">Back to the raffle purchase page</Link>
      </p>
    </div>
  );
}
