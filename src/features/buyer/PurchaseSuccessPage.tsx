import { Link, useLocation } from 'react-router-dom';
import { formatPeso } from '../../lib/pricing';
import { formatDateTime, relativeExpiry } from '../../lib/format';
import { CopyButton, InlineAlert } from '../../components/UI';

interface SuccessState {
  reference?: string;
  token?: string | null;
  duplicate?: boolean;
  quantity?: number | null;
  total?: number | null;
  expiresAt?: string | null;
  paid?: number | null;
  balanceDue?: number;
  changeDue?: number;
  topUpDueAt?: string | null;
}

export function PurchaseSuccessPage() {
  const location = useLocation();
  const state = (location.state ?? {}) as SuccessState;

  if (!state.reference) {
    return (
      <div className="container py-5" style={{ maxWidth: 720 }}>
        <div className="card-clean p-4">
          <h1 className="h4 fw-bold">No purchase details on this page</h1>
          <p className="small text-secondary mb-3">
            This page shows a purchase right after you submit it. To see an earlier purchase, use your status link.
          </p>
          <Link className="btn btn-primary btn-sm" to="/status">
            Check purchase status
          </Link>
        </div>
      </div>
    );
  }

  const statusLink = state.token ? `/status?token=${encodeURIComponent(state.token)}` : null;

  return (
    <div className="container py-5" style={{ maxWidth: 720 }}>
      <div className="card-clean p-4">
        <div className="d-flex align-items-center gap-3 mb-3">
          <span className="avatar" style={{ width: 48, height: 48, fontSize: '1.3rem' }} aria-hidden="true">
            {'\u2713'}
          </span>
          <div>
            <p className="small text-uppercase text-secondary fw-semibold mb-0">Purchase received</p>
            <h1 className="h3 fw-bold mb-0 mono">{state.reference}</h1>
          </div>
        </div>

        {state.duplicate ? (
          <InlineAlert tone="warning">
            This is a repeated submission. The first purchase was kept, so no new tickets were requested.
          </InlineAlert>
        ) : null}

        {(state.balanceDue ?? 0) > 0 ? (
          <div className="topup-card mb-3" role="alert">
            <h2 className="h6 fw-bold mb-1">You still owe {formatPeso(state.balanceDue ?? 0)}</h2>
            <p className="small mb-2">
              Send the remaining {formatPeso(state.balanceDue ?? 0)} by GCash, Maya or bank transfer, then open your status link and upload
              that receipt
              {state.topUpDueAt ? (
                <>
                  {' '}
                  before <strong>{formatDateTime(state.topUpDueAt)}</strong>
                </>
              ) : null}
              . If it is not paid in time, this purchase becomes invalid and your email can no longer buy raffle
              tickets.
            </p>
            {statusLink ? (
              <Link className="btn btn-primary btn-sm" to={statusLink}>
                Upload the receipt for the rest
              </Link>
            ) : null}
          </div>
        ) : null}
        {(state.changeDue ?? 0) > 0 ? (
          <InlineAlert tone="info">
            You paid {formatPeso(state.changeDue ?? 0)} more than the total. Contact the SSC staff to get your change.
          </InlineAlert>
        ) : null}

        <p className="small text-secondary">
          Your purchase is <strong>pending staff review</strong>. A staff member will compare your screenshot with the
          payment records. Ticket numbers are not given until the purchase is approved.
        </p>

        <dl className="row small mb-4">
          <dt className="col-5 col-sm-4 text-secondary fw-normal">Tickets requested</dt>
          <dd className="col-7 col-sm-8 fw-semibold">{state.quantity ?? '\u2014'}</dd>
          <dt className="col-5 col-sm-4 text-secondary fw-normal">Total</dt>
          <dd className="col-7 col-sm-8 fw-semibold">
            {state.total === null || state.total === undefined ? '\u2014' : formatPeso(state.total)}
          </dd>
          {state.paid != null ? (
            <>
              <dt className="col-5 col-sm-4 text-secondary fw-normal">Paid</dt>
              <dd className="col-7 col-sm-8 fw-semibold">{formatPeso(state.paid)}</dd>
            </>
          ) : null}
          <dt className="col-5 col-sm-4 text-secondary fw-normal">Review window</dt>
          <dd className="col-7 col-sm-8 fw-semibold">
            {state.expiresAt ? `Reservation ends in ${relativeExpiry(state.expiresAt).toLowerCase()}` : '\u2014'}
          </dd>
        </dl>

        {statusLink ? (
          <>
            <p className="small mb-2">Keep this link. It is the only way to see this purchase status.</p>
            <div className="d-flex flex-wrap gap-2">
              <Link className="btn btn-primary btn-sm" to={statusLink}>
                Open my purchase status
              </Link>
              <CopyButton text={`${window.location.origin}${statusLink}`} label="Copy status link" />
            </div>
          </>
        ) : (
          <p className="small text-secondary mb-0">
            Check your email for updates, or ask the organizers for your status link.
          </p>
        )}
      </div>
    </div>
  );
}
