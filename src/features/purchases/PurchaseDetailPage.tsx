import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useParams } from 'react-router-dom';
import { rejectSchema, type RejectFormValues } from '../../lib/validation';
import { can } from '../../lib/permissions';
import { formatDateTime, relativeExpiry } from '../../lib/format';
import { formatPeso } from '../../lib/pricing';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { ConfirmDialog, InlineAlert, Loading, StatusBadge, TicketChips, useAnimatedClose } from '../../components/UI';
import { useAuth } from '../auth/AuthProvider';
import { formatPaymentReference } from '../../lib/gcashReference';
import { methodLabel } from '../../lib/paymentMethods';
import type { Purchase, PurchaseTopUp } from '../../types';
import { sendQueuedEmailsNow } from '../../lib/sendEmails';

export function PurchaseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [tickets, setTickets] = useState<number[]>([]);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [topUps, setTopUps] = useState<PurchaseTopUp[]>([]);
  const [duplicateReference, setDuplicateReference] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showApprove, setShowApprove] = useState(false);
  const [showReject, setShowReject] = useState(false);
  const [busy, setBusy] = useState(false);
  const [markFake, setMarkFake] = useState(false);
  const [ban, setBan] = useState<{ reason: string; banned_at: string } | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors: rejectErrors },
  } = useForm<RejectFormValues>({
    resolver: zodResolver(rejectSchema),
    defaultValues: { reason: '' },
  });

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    const { data, error: queryError } = await supabase.from('purchases').select('*').eq('id', id).maybeSingle();
    if (queryError || !data) {
      setError(safeErrorMessage(queryError, 'This purchase could not be loaded.'));
      setLoading(false);
      return;
    }
    const row = data as Purchase;
    setPurchase(row);
    setLoading(false);

    const { data: ticketRows } = await supabase
      .from('raffle_tickets')
      .select('ticket_number')
      .eq('purchase_id', row.id)
      .order('ticket_number');
    setTickets(((ticketRows as Array<{ ticket_number: number }> | null) ?? []).map((item) => item.ticket_number));

    const { data: banRow } = await supabase
      .from('banned_buyers')
      .select('reason, banned_at')
      .eq('email_normalized', (row.buyer_email || '').trim().toLowerCase())
      .maybeSingle();
    setBan((banRow as { reason: string; banned_at: string } | null) ?? null);

    const { data: topUpRows } = await supabase
      .from('purchase_top_ups')
      .select('*')
      .eq('purchase_id', row.id)
      .order('created_at');
    setTopUps((topUpRows as PurchaseTopUp[] | null) ?? []);

    if (row.gcash_reference) {
      const { count } = await supabase
        .from('purchases')
        .select('id', { count: 'exact', head: true })
        .eq('gcash_reference', row.gcash_reference)
        .neq('id', row.id)
        .neq('status', 'REJECTED');
      setDuplicateReference((count ?? 0) > 0);
    } else {
      setDuplicateReference(false);
    }

    if (can(profile?.role, 'proof:view')) {
      const { data: signed, error: functionError } = await supabase.functions.invoke('get-payment-proof-url', {
        body: { purchaseId: row.id },
      });
      if (functionError || !signed?.url) {
        setProofError('The payment proof could not be opened.');
      } else {
        setProofUrl(signed.url as string);
      }
    }
  }, [id, profile?.role]);

  useEffect(() => {
    void load();
  }, [load]);

  const openTopUpProof = async (topUpId: string) => {
    if (!purchase) return;
    // Open the tab now (inside the click) so pop-up blockers allow it.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    const { data: signed, error: functionError } = await supabase.functions.invoke('get-payment-proof-url', {
      body: { purchaseId: purchase.id, topUpId },
    });
    if (functionError || !signed?.url) {
      tab?.close();
      setError('That receipt could not be opened.');
      return;
    }
    if (tab) tab.location.href = signed.url as string;
    else window.open(signed.url as string, '_blank', 'noopener,noreferrer');
  };

  const paid = purchase?.amount_paid != null ? Number(purchase.amount_paid) : null;
  const balanceDue =
    purchase && paid !== null ? Math.max(0, Math.round((Number(purchase.total_amount) - paid) * 100) / 100) : 0;
  const changeDue =
    purchase && paid !== null ? Math.max(0, Math.round((paid - Number(purchase.total_amount)) * 100) / 100) : 0;

  const approve = async () => {
    if (!purchase) return;
    setBusy(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('approve_purchase', {
      p_purchase_id: purchase.id,
    });
    setBusy(false);
    setShowApprove(false);
    if (rpcError) {
      setError(safeErrorMessage(rpcError, 'Approval failed. No ticket numbers were changed.'));
      return;
    }
    const numbers = ((data as { ticket_numbers?: number[] }).ticket_numbers ?? []).join(', ');
    setNotice(`Approved. Ticket numbers: ${numbers}. The buyer's email is being sent.`);
    sendQueuedEmailsNow();
    void load();
  };

  const reject = async (values: RejectFormValues) => {
    if (!purchase) return;
    setBusy(true);
    setError(null);
    const { data: result, error: rpcError } = await supabase.rpc(
      markFake ? 'reject_purchase_as_fake' : 'reject_purchase',
      { p_purchase_id: purchase.id, p_reason: values.reason.trim() },
    );
    setBusy(false);
    setShowReject(false);
    if (rpcError) {
      setError(safeErrorMessage(rpcError, 'The purchase could not be rejected.'));
      return;
    }
    if (markFake) {
      const others = (result as { other_pending_rejected?: number } | null)?.other_pending_rejected ?? 0;
      setNotice(
        `Rejected as a fake payment. ${purchase.buyer_email} can no longer join the raffle` +
          (others > 0 ? `, and ${others} other pending purchase(s) from this email were rejected.` : '.'),
      );
    } else {
      setNotice('Rejected. The reservation is released and no ticket numbers were assigned.');
    }
    setMarkFake(false);
    sendQueuedEmailsNow();
    void load();
  };

  const unban = async () => {
    if (!purchase) return;
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('unban_buyer', {
      p_email: purchase.buyer_email,
    });
    setBusy(false);
    if (rpcError) {
      setError(safeErrorMessage(rpcError, 'The ban could not be removed.'));
      return;
    }
    setNotice(`${purchase.buyer_email} can join the raffle again.`);
    void load();
  };

  const renew = async () => {
    if (!purchase) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('renew_reservation', {
      p_purchase_id: purchase.id,
    });
    setBusy(false);
    if (rpcError) {
      setError(safeErrorMessage(rpcError, 'The reservation could not be renewed.'));
      return;
    }
    setError(null);
    setNotice('Reservation renewed. The purchase can be approved now.');
    void load();
  };

  if (loading) return <Loading label={'Loading purchase\u2026'} />;
  if (!purchase) {
    return (
      <>
        <InlineAlert tone="danger">{error ?? 'Purchase not found.'}</InlineAlert>
        <Link to="/staff/purchases" className="btn btn-outline-secondary btn-sm">
          Back to purchases
        </Link>
      </>
    );
  }

  const expired =
    purchase.status === 'PENDING' &&
    !!purchase.reservation_expires_at &&
    new Date(purchase.reservation_expires_at) <= new Date();
  const canReview = can(profile?.role, 'purchase:review');
  const canRenew = can(profile?.role, 'settings:edit');

  return (
    <>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
        <div>
          <Link to="/staff/purchases" className="small text-decoration-none">
            {'\u2190'} Back to purchases
          </Link>
          <div className="d-flex flex-wrap align-items-center gap-2 mt-1">
            <h1 className="h3 fw-bold mb-0 mono">{purchase.purchase_reference}</h1>
            <StatusBadge status={purchase.status} />
          </div>
        </div>
        <div className="small text-secondary text-end">
          Submitted {formatDateTime(purchase.created_at)}
          {purchase.status === 'PENDING' ? (
            <>
              <br />
              Reservation:{' '}
              <span className={expired ? 'text-danger fw-semibold' : 'fw-semibold'}>
                {relativeExpiry(purchase.reservation_expires_at)}
              </span>
            </>
          ) : null}
        </div>
      </div>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {ban ? (
        <InlineAlert tone="danger">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
            <span>
              <strong>Banned buyer.</strong> This email can no longer join the raffle (fake payment found{' '}
              {formatDateTime(ban.banned_at)}: {ban.reason}).
            </span>
            {canRenew ? (
              <button
                type="button"
                className="btn btn-outline-danger btn-sm"
                disabled={busy}
                onClick={() => void unban()}
              >
                Remove ban
              </button>
            ) : null}
          </div>
        </InlineAlert>
      ) : null}
      {duplicateReference ? (
        <InlineAlert tone="warning">This Ref No. is also on another purchase. It may be a reused receipt.</InlineAlert>
      ) : null}

      <div className="row g-3">
        <div className="col-lg-7">
          {purchase.receipt_app ? (
            <div className="alert alert-warning small mb-3" role="note">
              <strong className="d-block mb-1">{purchase.receipt_app} receipt: check GCash by hand</strong>
              The buyer paid with {purchase.receipt_app}, not GCash or Maya. Before approving, open the GCash app and find
              an incoming <strong>{formatPeso(purchase.receipt_amount ?? purchase.total_amount)}</strong> at about{' '}
              <strong>{formatDateTime(purchase.created_at)}</strong>. The bank&apos;s Ref No. will not match GCash. Not
              there? Reject it.
            </div>
          ) : null}
          <div className="card-clean p-4 mb-3">
            <h2 className="section-title mb-3">Buyer and payment</h2>
            <dl className="row small mb-0">
              <dt className="col-5 text-secondary fw-normal">Full name</dt>
              <dd className="col-7 fw-semibold">{purchase.buyer_full_name}</dd>
              <dt className="col-5 text-secondary fw-normal">Email</dt>
              <dd className="col-7 fw-semibold">{purchase.buyer_email}</dd>
              <dt className="col-5 text-secondary fw-normal">Quantity</dt>
              <dd className="col-7 fw-semibold">{purchase.quantity}</dd>
              <dt className="col-5 text-secondary fw-normal">Expected amount</dt>
              <dd className="col-7 fw-semibold">{formatPeso(purchase.total_amount)}</dd>
              <dt className="col-5 text-secondary fw-normal">Amount on receipt</dt>
              <dd className="col-7 fw-semibold">
                {purchase.receipt_amount != null ? (
                  <>
                    {formatPeso(purchase.receipt_amount)}
                    <div className="small text-secondary fw-normal">
                      Read automatically. Confirm it on the screenshot.
                    </div>
                  </>
                ) : (
                  'Not recorded'
                )}
              </dd>
              {paid !== null ? (
                <>
                  <dt className="col-5 text-secondary fw-normal">Paid in total</dt>
                  <dd className="col-7 fw-semibold">
                    {formatPeso(paid)}
                    {balanceDue > 0 ? (
                      <span className="badge text-bg-danger ms-2">Owes {formatPeso(balanceDue)}</span>
                    ) : changeDue > 0 ? (
                      <span className="badge text-bg-warning ms-2">Give {formatPeso(changeDue)} change</span>
                    ) : (
                      <span className="badge text-bg-success ms-2">Exact</span>
                    )}
                    {balanceDue > 0 && purchase.top_up_due_at ? (
                      <div className="small text-secondary fw-normal">
                        Must be paid by {formatDateTime(purchase.top_up_due_at)}. If not, the purchase becomes invalid
                        and the email is banned.
                      </div>
                    ) : null}
                    {purchase.unpaid_balance_banned_at ? (
                      <div className="small text-danger fw-normal">
                        Balance not paid in time. Email banned on {formatDateTime(purchase.unpaid_balance_banned_at)}.
                      </div>
                    ) : null}
                  </dd>
                </>
              ) : null}
              {topUps.length > 0 ? (
                <>
                  <dt className="col-5 text-secondary fw-normal">Extra receipts</dt>
                  <dd className="col-7 fw-semibold">
                    <ul className="list-unstyled mb-0">
                      {topUps.map((item) => (
                        <li key={item.id} className="mb-1">
                          {formatPeso(item.amount)} {'\u00b7'} {methodLabel(item.payment_method)}{' '}
                          <span className="mono">
                            {formatPaymentReference(item.gcash_reference, item.payment_method)}
                          </span>
                          {can(profile?.role, 'proof:view') ? (
                            <button
                              type="button"
                              className="btn btn-link btn-sm p-0 ms-2 align-baseline"
                              onClick={() => void openTopUpProof(item.id)}
                            >
                              View
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </>
              ) : null}
              <dt className="col-5 text-secondary fw-normal">Paid with</dt>
              <dd className="col-7 fw-semibold">
                {purchase.receipt_app ? `${purchase.receipt_app} (not GCash or Maya)` : methodLabel(purchase.payment_method)}
              </dd>
              <dt className="col-5 text-secondary fw-normal">{methodLabel(purchase.payment_method)} reference</dt>
              <dd className="col-7 fw-semibold">
                {purchase.gcash_reference ? (
                  <>
                    <span className="mono">
                      {formatPaymentReference(purchase.gcash_reference, purchase.payment_method)}
                    </span>
                    <div className="small text-secondary fw-normal">
                      Read automatically from the screenshot. Check that it matches the receipt and the account history
                      in that app.
                    </div>
                  </>
                ) : (
                  'Not supplied'
                )}
              </dd>
              <dt className="col-5 text-secondary fw-normal">Payment status</dt>
              <dd className="col-7 fw-semibold">
                {purchase.status === 'PENDING'
                  ? 'For manual verification'
                  : purchase.status === 'APPROVED'
                    ? 'Checked and approved'
                    : 'Not accepted'}
              </dd>
              <dt className="col-5 text-secondary fw-normal">Ticket numbers</dt>
              <dd className="col-7 fw-semibold">
                {tickets.length > 0 ? <TicketChips numbers={tickets} /> : 'None assigned'}
              </dd>
              {purchase.reviewed_at ? (
                <>
                  <dt className="col-5 text-secondary fw-normal">Reviewed</dt>
                  <dd className="col-7 fw-semibold">{formatDateTime(purchase.reviewed_at)}</dd>
                </>
              ) : null}
              {purchase.rejection_reason ? (
                <>
                  <dt className="col-5 text-secondary fw-normal">Rejection reason</dt>
                  <dd className="col-7 fw-semibold">{purchase.rejection_reason}</dd>
                </>
              ) : null}
            </dl>
          </div>

          <div className="card-clean p-4">
            <h2 className="section-title mb-2">Payment proof</h2>
            {!can(profile?.role, 'proof:view') ? (
              <p className="small text-secondary mb-0">Your role cannot open payment screenshots.</p>
            ) : proofUrl ? (
              <a href={proofUrl} target="_blank" rel="noreferrer">
                <img src={proofUrl} alt="Uploaded payment screenshot" className="img-fluid rounded border proof-full" />
                <span className="d-block small mt-2">Open the full image in a new tab</span>
              </a>
            ) : (
              <p className="small text-secondary mb-0">{proofError ?? 'Loading the screenshot\u2026'}</p>
            )}
          </div>
        </div>

        <div className="col-lg-5">
          <div className="card-clean p-4 decision-card">
            <h2 className="section-title mb-3">Review decision</h2>
            <div className="amount-callout mb-3">
              <div className="small text-secondary">Expected payment</div>
              <div className="value">{formatPeso(purchase.total_amount)}</div>
              <div className="small text-secondary">
                {purchase.quantity} {'\u00d7'} {formatPeso(purchase.unit_price)}
                {purchase.gcash_reference ? (
                  <>
                    {` \u00b7 ${methodLabel(purchase.payment_method)} ref `}
                    <span className="mono">
                      {formatPaymentReference(purchase.gcash_reference, purchase.payment_method)}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
            <p className="small text-secondary">Check this payment in the GCash app before you decide.</p>

            {!canReview ? (
              <p className="small text-secondary mb-0">Your role can view records only.</p>
            ) : purchase.status !== 'PENDING' ? (
              <p className="small text-secondary mb-0">This purchase is final. It cannot be changed here.</p>
            ) : (
              <>
                {expired ? (
                  <InlineAlert tone="warning">
                    This reservation expired.{' '}
                    {canRenew ? 'Renew it or reject it.' : 'Ask a Super Admin to renew it, or reject it.'}
                  </InlineAlert>
                ) : null}
                {balanceDue > 0 ? (
                  <InlineAlert tone="warning">
                    The buyer still owes {formatPeso(balanceDue)}. You can approve once they upload the rest.
                  </InlineAlert>
                ) : changeDue > 0 ? (
                  <InlineAlert tone="info">
                    The buyer paid {formatPeso(changeDue)} extra. Give their change in person.
                  </InlineAlert>
                ) : null}
                <div className="d-grid gap-2">
                  {expired ? (
                    canRenew ? (
                      <button className="btn btn-outline-primary" onClick={() => void renew()} disabled={busy}>
                        Renew reservation
                      </button>
                    ) : null
                  ) : (
                    <button
                      className="btn btn-success"
                      onClick={() => setShowApprove(true)}
                      disabled={busy || balanceDue > 0}
                    >
                      {'\u2713'} Approve and assign {purchase.quantity} raffle ticket
                      {purchase.quantity === 1 ? '' : 's'}
                    </button>
                  )}
                  <button className="btn btn-outline-danger" onClick={() => setShowReject(true)} disabled={busy}>
                    Reject purchase
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {showApprove ? (
        <ConfirmDialog
          title="Approve this purchase?"
          confirmLabel="Approve and assign raffle tickets"
          busy={busy}
          onCancel={() => setShowApprove(false)}
          onConfirm={() => void approve()}
        >
          This assigns {purchase.quantity} ticket number(s) and queues the confirmation email to {purchase.buyer_email}.
          This cannot be undone from this page.
        </ConfirmDialog>
      ) : null}

      {showReject ? (
        <RejectDialog
          onClose={() => {
            setShowReject(false);
            setMarkFake(false);
          }}
        >
          {(close) => (
            <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="reject-title">
              <h2 id="reject-title" className="h5 fw-bold">
                Reject this purchase
              </h2>
              <p className="small text-secondary">
                The reservation is released and no ticket numbers are assigned. A reason is required and may be sent to
                the buyer.
              </p>
              <form onSubmit={handleSubmit(reject)}>
                <label className="form-label small fw-semibold" htmlFor="reason">
                  Reason
                </label>
                <textarea
                  id="reason"
                  rows={3}
                  className={`form-control ${rejectErrors.reason ? 'is-invalid' : ''}`}
                  {...register('reason')}
                />
                {rejectErrors.reason ? (
                  <div className="invalid-feedback d-block">{rejectErrors.reason.message}</div>
                ) : null}
                <div className="form-check mt-3">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="markFake"
                    checked={markFake}
                    onChange={(event) => setMarkFake(event.target.checked)}
                  />
                  <label className="form-check-label small" htmlFor="markFake">
                    <strong>Fake, edited or reused payment.</strong> Ban {purchase.buyer_email} from the raffle and
                    reject their other pending purchases.
                  </label>
                </div>
                <div className="d-flex justify-content-end gap-2 mt-3">
                  <button type="button" className="btn btn-outline-secondary btn-sm" onClick={close}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-danger btn-sm" disabled={busy}>
                    {busy ? 'Rejecting\u2026' : markFake ? 'Reject and ban' : 'Reject purchase'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </RejectDialog>
      ) : null}
    </>
  );
}

/** Backdrop for the reject form, with the same open and close animation as other dialogs. */
function RejectDialog({ onClose, children }: { onClose: () => void; children: (close: () => void) => ReactNode }) {
  const [closing, close] = useAnimatedClose(onClose);
  return (
    <div className={`modal-backdrop-custom ${closing ? 'is-closing' : ''}`} role="presentation">
      {children(close)}
    </div>
  );
}
