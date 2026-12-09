import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { formatDateTime } from '../../lib/format';
import { formatPeso } from '../../lib/pricing';
import { StatusBadge, TicketChips } from '../../components/UI';
import type { PurchaseStatusView, RaffleSettings } from '../../types';
import { methodLabel, paymentAccounts } from '../../lib/paymentMethods';
import { TopUpForm, type PurchaseAccess } from './TopUpForm';

export function PurchaseStatusPage() {
  const [params] = useSearchParams();
  const linkToken = params.get('token')?.trim() || '';
  const [reference, setReference] = useState(params.get('ref') ?? '');
  const [email, setEmail] = useState('');
  const [access, setAccess] = useState<PurchaseAccess | null>(null);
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

  const lookup = useCallback(async (next: PurchaseAccess) => {
    setBusy(true);
    setError(null);
    const { data, error: rpcError } =
      'token' in next
        ? await supabase.rpc('get_purchase_status', { p_token: next.token })
        : await supabase.rpc('get_purchase_status_by_reference', {
            p_reference: next.reference,
            p_email: next.email,
          });
    setBusy(false);
    if (rpcError) {
      setResult(null);
      setError(safeErrorMessage(rpcError));
      return;
    }
    if (!data) {
      setResult(null);
      setError(
        'token' in next
          ? 'This link does not match any purchase. Use your purchase reference and email instead.'
          : 'No purchase matches this reference and email. Check both and try again.',
      );
      return;
    }
    setAccess(next);
    setResult(data as PurchaseStatusView);
  }, []);

  // Old links from earlier purchases still work.
  useEffect(() => {
    if (linkToken) void lookup({ token: linkToken });
  }, [linkToken, lookup]);

  const balanceDue = Number(result?.balance_due ?? 0);
  const changeDue = Number(result?.change_due ?? 0);

  return (
    <div className="container py-4 py-md-5" style={{ maxWidth: 760 }}>
      <h1 className="h3 fw-bold">Check your order</h1>
      <p className="small text-secondary">Enter your purchase reference and the email you used.</p>

      <form
        className="card-clean p-4 mb-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!reference.trim() || !email.trim()) {
            setError('Enter both your purchase reference and your email.');
            return;
          }
          void lookup({ reference: reference.trim(), email: email.trim() });
        }}
      >
        <div className="row g-3">
          <div className="col-12 col-sm-6">
            <label className="form-label small fw-semibold" htmlFor="reference">
              Purchase reference
            </label>
            <input
              id="reference"
              className="form-control mono"
              value={reference}
              onChange={(event) => setReference(event.target.value.toUpperCase())}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="YR-XXXXXXXXXX"
            />
          </div>
          <div className="col-12 col-sm-6">
            <label className="form-label small fw-semibold" htmlFor="lookup-email">
              Email
            </label>
            <input
              id="lookup-email"
              type="email"
              className="form-control"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              placeholder="you@example.com"
            />
          </div>
        </div>
        <button className="btn btn-primary w-100 mt-3" type="submit" disabled={busy}>
          {busy ? 'Checking…' : 'Check'}
        </button>
        <p className="small text-secondary mb-0 mt-2">Your reference is in the email we sent after you bought.</p>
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
              <span className="node">{'✓'}</span>
              Submitted
            </li>
            <li className={result.status === 'PENDING' ? 'current' : 'done'}>
              <span className="node">{result.status === 'PENDING' ? '2' : '✓'}</span>
              Payment check
            </li>
            <li className={result.status === 'APPROVED' ? 'done' : result.status === 'REJECTED' ? 'failed' : ''}>
              <span className="node">
                {result.status === 'APPROVED' ? '✓' : result.status === 'REJECTED' ? '✕' : '3'}
              </span>
              {result.status === 'REJECTED' ? 'Not approved' : 'Raffle tickets assigned'}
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

          {result.status === 'PENDING' && balanceDue > 0 && access ? (
            <TopUpForm
              access={access}
              accounts={paymentAccounts(settings)}
              balanceDue={balanceDue}
              dueAt={result.top_up_due_at ?? null}
              onPaid={() => void lookup(access)}
            />
          ) : result.status === 'PENDING' ? (
            <div className="alert alert-warning small">
              We are checking your payment. You get your raffle ticket numbers by email once it is approved.
            </div>
          ) : null}
          {result.status !== 'REJECTED' && changeDue > 0 ? (
            <div className="alert alert-info small">
              You paid {formatPeso(changeDue)} extra. Get your change from the SSC staff.
            </div>
          ) : null}
          {result.status === 'REJECTED' ? (
            <div className="alert alert-danger small">
              <strong>Not approved.</strong> {result.rejection_reason ?? 'Contact the organizers.'}
            </div>
          ) : null}

          <dl className="row small mb-0">
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Name</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{result.buyer_full_name}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Raffle tickets</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{result.quantity}</dd>
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Total</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{formatPeso(result.total_amount)}</dd>
            {result.amount_paid != null ? (
              <>
                <dt className="col-5 col-sm-4 text-secondary fw-normal">Paid</dt>
                <dd className="col-7 col-sm-8 fw-semibold">
                  {formatPeso(Number(result.amount_paid))}
                  {result.payment_method ? ` (${methodLabel(result.payment_method)})` : ''}
                </dd>
              </>
            ) : null}
            <dt className="col-5 col-sm-4 text-secondary fw-normal">Submitted</dt>
            <dd className="col-7 col-sm-8 fw-semibold">{formatDateTime(result.created_at)}</dd>
            {result.reviewed_at ? (
              <>
                <dt className="col-5 col-sm-4 text-secondary fw-normal">Checked</dt>
                <dd className="col-7 col-sm-8 fw-semibold">{formatDateTime(result.reviewed_at)}</dd>
              </>
            ) : null}
          </dl>
        </div>
      ) : null}

      <p className="small mt-4 mb-0">
        <Link to="/">Back to buying raffle tickets</Link>
      </p>
    </div>
  );
}
