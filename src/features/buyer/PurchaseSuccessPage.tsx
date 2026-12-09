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
          <h1 className="h4 fw-bold">Nothing to show here</h1>
          <p className="small text-secondary mb-3">To see an order, check it with your reference and email.</p>
          <Link className="btn btn-primary btn-sm" to="/status">
            Check my order
          </Link>
        </div>
      </div>
    );
  }

  const statusLink = `/status?ref=${encodeURIComponent(state.reference)}`;
  const balanceDue = state.balanceDue ?? 0;
  const changeDue = state.changeDue ?? 0;

  return (
    <div className="container py-4 py-md-5" style={{ maxWidth: 720 }}>
      <div className="card-clean p-4">
        <div className="d-flex align-items-center gap-3 mb-3">
          <span className="avatar" style={{ width: 48, height: 48, fontSize: '1.3rem' }} aria-hidden="true">
            {'\u2713'}
          </span>
          <div>
            <h1 className="h4 fw-bold mb-0">Order sent</h1>
            <p className="small text-secondary mb-0">We will check your payment and email you.</p>
          </div>
        </div>

        {state.duplicate ? (
          <InlineAlert tone="warning">You already sent this order. We kept the first one.</InlineAlert>
        ) : null}

        <div className="reference-box mb-3">
          <div className="small text-secondary">Your reference</div>
          <div className="d-flex flex-wrap align-items-center gap-2">
            <span className="h3 fw-bold mb-0 mono">{state.reference}</span>
            <CopyButton text={state.reference} label="Copy" />
          </div>
          <div className="small text-secondary mt-1">Save it. You need it and your email to check your order.</div>
        </div>

        {balanceDue > 0 ? (
          <div className="topup-card mb-3" role="alert">
            <h2 className="h6 fw-bold mb-1">You still owe {formatPeso(balanceDue)}</h2>
            <p className="small mb-2">
              Pay the rest and upload the receipt
              {state.topUpDueAt ? (
                <>
                  {' '}
                  before <strong>{formatDateTime(state.topUpDueAt)}</strong>
                </>
              ) : null}
              . If you don&apos;t, this order becomes invalid and your email can no longer buy raffle tickets.
            </p>
            <Link className="btn btn-primary btn-sm" to={statusLink}>
              Upload the receipt
            </Link>
          </div>
        ) : null}
        {changeDue > 0 ? (
          <InlineAlert tone="info">You paid {formatPeso(changeDue)} extra. Ask SSC staff for your change.</InlineAlert>
        ) : null}

        <dl className="row small mb-4">
          <dt className="col-5 col-sm-4 text-secondary fw-normal">Raffle tickets</dt>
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
          <dt className="col-5 col-sm-4 text-secondary fw-normal">Status</dt>
          <dd className="col-7 col-sm-8 fw-semibold">Waiting for approval</dd>
          {state.expiresAt ? (
            <>
              <dt className="col-5 col-sm-4 text-secondary fw-normal">Tickets held</dt>
              <dd className="col-7 col-sm-8 fw-semibold">{relativeExpiry(state.expiresAt).toLowerCase()}</dd>
            </>
          ) : null}
        </dl>

        <p className="small text-secondary">Your raffle ticket numbers come by email once approved.</p>

        <div className="d-flex flex-wrap gap-2">
          <Link className="btn btn-primary btn-sm" to={statusLink}>
            Check my order
          </Link>
          <Link className="btn btn-outline-secondary btn-sm" to="/">
            Back to home
          </Link>
        </div>
      </div>
    </div>
  );
}
