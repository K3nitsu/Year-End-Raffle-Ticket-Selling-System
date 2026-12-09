import { useNavigate } from 'react-router-dom';
import { usePublicRaffle } from './usePublicRaffle';
import { PurchaseForm } from './PurchaseForm';
import { formatPeso } from '../../lib/pricing';
import { formatDateTime } from '../../lib/format';
import { publicAssetUrl } from '../../lib/supabase';
import { EmptyState, InlineAlert, Loading } from '../../components/UI';
import type { CreatePurchaseResult } from '../../types';

export function PurchasePage() {
  const { settings, availability, loading, error, needsSetup } = usePublicRaffle();
  const navigate = useNavigate();

  const handleSubmitted = (result: CreatePurchaseResult) => {
    navigate('/success', {
      state: {
        reference: result.purchase_reference,
        token: result.status_token ?? null,
        duplicate: result.duplicate,
        quantity: result.quantity ?? null,
        total: result.total_amount ?? null,
        expiresAt: result.reservation_expires_at ?? null,
      },
    });
  };

  const qrUrl = publicAssetUrl(settings?.gcash_qr_path);
  const salesOpen = availability?.sales_status === 'OPEN';

  return (
    <>
      <section className="public-hero pb-5">
        <div className="container py-4 py-lg-5">
          <div className="row g-4 align-items-center">
            <div className="col-lg-7">
              <p className="eyebrow mb-2">BSCpE &bull; Ticket numbers 751 to 875</p>
              <h1>{settings?.raffle_title || 'BSCpE Year-End Raffle'}</h1>
              <p className="text-white-50 mt-3 mb-4" style={{ maxWidth: '46ch' }}>
                {settings?.raffle_description ||
                  'One ticket, one chance. Pay through GCash, upload your proof, and a staff member will verify your purchase.'}
              </p>
              <div className="d-flex flex-wrap gap-3">
                <div className="ticket-stub">
                  <div className="label">Tickets left to request</div>
                  <div className="value">{loading ? '\u2014' : (availability?.available ?? 0)}</div>
                </div>
                <div className="ticket-stub">
                  <div className="label">Price per ticket</div>
                  <div className="value">{formatPeso(settings?.ticket_price ?? 0)}</div>
                </div>
                <div className="ticket-stub">
                  <div className="label">Approved tickets</div>
                  <div className="value">{loading ? '\u2014' : (availability?.sold ?? 0)} / 125</div>
                </div>
              </div>
              {settings?.draw_at ? (
                <p className="small text-white-50 mt-3 mb-0">Draw date and time: {formatDateTime(settings.draw_at)}</p>
              ) : null}
            </div>
            <div className="col-lg-5">
              <div className="bg-white text-dark rounded-4 p-3 p-lg-4">
                <h2 className="h6 fw-bold mb-2">How it works</h2>
                <ol className="small ps-3 mb-0">
                  <li className="mb-2">Choose how many tickets you want.</li>
                  <li className="mb-2">Send the exact total with GCash to the number below.</li>
                  <li className="mb-2">Upload the screenshot of your GCash receipt.</li>
                  <li>Wait for staff approval. Your ticket numbers come by email after approval.</li>
                </ol>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="container py-4 py-lg-5">
        {needsSetup ? (
          <div className="card-clean p-4 mb-3" role="status">
            <h2 className="section-title mb-2">Database is not set up yet</h2>
            <p className="small text-secondary mb-2">
              This website is connected to Supabase, but the raffle tables are missing. Open the Supabase
              dashboard, go to <strong>SQL Editor</strong>, then paste and run the file{' '}
              <code>supabase/apply_all.sql</code> from this repository.
            </p>
            <p className="small text-secondary mb-0">
              After that, reload this page. Then set the GCash details, price, terms and draw date in{' '}
              <strong>Raffle settings</strong> and open ticket sales.
            </p>
          </div>
        ) : null}
        {error && !needsSetup ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        {loading ? (
          <Loading label="Loading raffle details..." />
        ) : needsSetup ? null : (
          <div className="row g-4">
            <div className="col-lg-5">
              <div className="card-clean p-4 mb-4">
                <h2 className="section-title mb-3">Pay with GCash</h2>
                <p className="small text-secondary mb-3">
                  GCash payments are checked by a person. The website does not confirm payment automatically.
                </p>
                {qrUrl ? (
                  <div className="qr-frame mb-3">
                    <img src={qrUrl} alt="GCash payment QR code" />
                  </div>
                ) : (
                  <p className="small text-secondary">No GCash QR image has been set yet.</p>
                )}
                <dl className="row small mb-3">
                  <dt className="col-5 text-secondary fw-normal">GCash number</dt>
                  <dd className="col-7 fw-semibold">{settings?.gcash_number || 'Not set'}</dd>
                  <dt className="col-5 text-secondary fw-normal">Account name</dt>
                  <dd className="col-7 fw-semibold">{settings?.gcash_account_name || 'Not set'}</dd>
                  <dt className="col-5 text-secondary fw-normal">Price per ticket</dt>
                  <dd className="col-7 fw-semibold">{formatPeso(settings?.ticket_price ?? 0)}</dd>
                </dl>
                {settings?.payment_instructions ? (
                  <p className="small mb-3" style={{ whiteSpace: 'pre-line' }}>
                    {settings.payment_instructions}
                  </p>
                ) : null}
                <p className="small text-secondary mb-0">
                  Status of an uploaded screenshot: <strong>for manual verification</strong>.
                </p>
              </div>

              {settings?.terms_text || settings?.prize_details ? (
                <div className="card-clean p-4">
                  <h2 className="section-title mb-3">Raffle details</h2>
                  {settings?.prize_details ? (
                    <>
                      <h3 className="h6 fw-semibold">Prizes</h3>
                      <p className="small text-secondary" style={{ whiteSpace: 'pre-line' }}>
                        {settings.prize_details}
                      </p>
                    </>
                  ) : null}
                  {settings?.terms_text ? (
                    <>
                      <h3 className="h6 fw-semibold">Terms and draw</h3>
                      <p className="small text-secondary mb-0" style={{ whiteSpace: 'pre-line' }}>
                        {settings.terms_text}
                      </p>
                    </>
                  ) : null}
                  <p className="small text-secondary mt-3 mb-0">
                    Questions? {settings?.organizer_contact_email || 'Contact the organizers.'}
                  </p>
                </div>
              ) : null}
            </div>

            <div className="col-lg-7">
              {!settings ? (
                <EmptyState title="Raffle settings are not ready" hint="The organizers have not published the details yet." />
              ) : !salesOpen ? (
                <div className="card-clean p-4">
                  <h2 className="section-title mb-2">Ticket sales are closed</h2>
                  <p className="small text-secondary mb-0">
                    New purchases are not accepted now. If you already submitted a purchase, you can{' '}
                    <a href="/status">check your purchase status</a>.
                  </p>
                </div>
              ) : availability && availability.available > 0 ? (
                <PurchaseForm settings={settings} availability={availability} onSubmitted={handleSubmitted} />
              ) : (
                <div className="card-clean p-4">
                  <h2 className="section-title mb-2">No tickets can be requested right now</h2>
                  <p className="small text-secondary mb-0">
                    All ticket numbers are sold or reserved for purchases under review. Check again later.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </>
  );
}
