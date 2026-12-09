import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RAFFLE_NAME } from '../../lib/constants';
import { usePublicRaffle } from './usePublicRaffle';
import { PurchaseForm } from './PurchaseForm';
import { formatPeso } from '../../lib/pricing';
import { formatDateTime } from '../../lib/format';
import { publicAssetUrl } from '../../lib/supabase';
import { CopyButton, EmptyState, InlineAlert, Loading, OfficialAnnouncementCard } from '../../components/UI';
import type { CreatePurchaseResult } from '../../types';
import { paymentAccounts, type PaymentMethod } from '../../lib/paymentMethods';

export function PurchasePage() {
  const { settings, availability, loading, error, needsSetup, reload } = usePublicRaffle();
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
        paid: result.amount_paid ?? null,
        balanceDue: result.balance_due ?? 0,
        changeDue: result.change_due ?? 0,
        topUpDueAt: result.top_up_due_at ?? null,
      },
    });
  };

  const accounts = paymentAccounts(settings);
  const [chosenMethod, setChosenMethod] = useState<PaymentMethod | null>(null);
  const account = accounts.find((item) => item.method === chosenMethod) ?? accounts[0] ?? null;
  const qrUrl = publicAssetUrl(account?.qrPath);
  const canBuy = salesOpenFlag(availability);

  const salesOpen = availability?.sales_status === 'OPEN';

  const raffleDetails =
    settings?.terms_text || settings?.prize_details ? (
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
    ) : null;


  return (
    <>
      <section className="public-hero pb-5">
        <div className="container py-4 py-lg-5">
          <div className="row g-4 align-items-center">
            <div className="col-lg-7">
              <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
                <span className="sales-pill" data-status={availability?.sales_status ?? 'DRAFT'}>
                  <span className="dot" aria-hidden="true" />
                  {loading ? 'Checking sales' : salesOpen ? 'Sales are open' : 'Sales are closed'}
                </span>
                <span className="eyebrow">Ticket numbers 751 to 875</span>
              </div>
              <h1>{settings?.raffle_title || RAFFLE_NAME}</h1>
              <p className="text-white-50 mt-3 mb-4" style={{ maxWidth: '50ch' }}>
                {settings?.raffle_description ||
                  'One ticket, one chance. Pay online (GCash, Maya or bank transfer), upload your proof, and a staff member will verify your purchase.'}
              </p>
              <div className="d-flex flex-wrap gap-3 mb-4 hero-stats">
                <div className="ticket-stub">
                  <div className="label">Tickets left</div>
                  <div className="value">{loading ? '\u2014' : (availability?.available ?? 0)}</div>
                </div>
                <div className="ticket-stub">
                  <div className="label">Price per ticket</div>
                  <div className="value">{formatPeso(settings?.ticket_price ?? 0)}</div>
                </div>
                {settings?.draw_at ? (
                  <div className="ticket-stub wide">
                    <div className="label">Draw date</div>
                    <div className="value" style={{ fontSize: '1.05rem', paddingTop: '0.4rem' }}>
                      {formatDateTime(settings.draw_at)}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="col-lg-5">
              <div className="hero-panel d-none d-lg-block">
                <h2 className="h6 fw-bold mb-2 text-white">How it works</h2>
                <ol className="hero-steps">
                  <li>Choose how many tickets you want.</li>
                  <li>Send the exact total to one of the payment accounts on this page.</li>
                  <li>Upload the screenshot of your receipt.</li>
                  <li>A staff member checks your payment. Your ticket numbers arrive by email after approval.</li>
                </ol>
              </div>
              <details className="hero-panel d-lg-none">
                <summary>How it works</summary>
                <ol className="hero-steps">
                  <li>Choose how many tickets you want.</li>
                  <li>Send the exact total to one of the payment accounts on this page.</li>
                  <li>Upload the screenshot of your receipt.</li>
                  <li>A staff member checks your payment. Your ticket numbers arrive by email after approval.</li>
                </ol>
              </details>
            </div>
          </div>
        </div>
      </section>

      <section className="container py-4 py-lg-5 public-main">
        {needsSetup ? (
          <div className="card-clean p-4 mb-3" role="status">
            <h2 className="section-title mb-2">Database is not set up yet</h2>
            <p className="small text-secondary mb-2">
              This website is connected to Supabase, but the raffle tables are missing. Open the Supabase
              dashboard, go to <strong>SQL Editor</strong>, then paste and run the file{' '}
              <code>supabase/apply_all.sql</code> from this repository.
            </p>
            <p className="small text-secondary mb-0">
              After that, reload this page. Then set the payment accounts (GCash, Maya or bank), price, terms and draw date in{' '}
              <strong>Raffle settings</strong> and open ticket sales.
            </p>
          </div>
        ) : null}
        {error && !needsSetup ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        {!needsSetup ? <OfficialAnnouncementCard className="mb-4" /> : null}
        {loading ? (
          <Loading label="Loading raffle details..." />
        ) : needsSetup ? null : (
          <div className="row g-4">
            <div className="col-lg-5">
              <div className="card-clean p-4 mb-4">
                <h2 className="section-title mb-3">How to pay</h2>
                {accounts.length > 1 ? (
                  <div className="method-tabs mb-3" role="radiogroup" aria-label="Payment method">
                    {accounts.map((item) => (
                      <button
                        key={item.method}
                        type="button"
                        role="radio"
                        aria-checked={account?.method === item.method}
                        className={`method-tab ${account?.method === item.method ? 'active' : ''}`}
                        onClick={() => setChosenMethod(item.method)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                <p className="small text-secondary mb-3">
                  Payments are checked by a person. The website does not confirm payment automatically.
                </p>
                {!account ? (
                  <p className="small text-secondary">No payment account has been set yet.</p>
                ) : qrUrl ? (
                  <div className="qr-frame mb-3">
                    <img src={qrUrl} alt={`${account.label} payment QR code`} />
                  </div>
                ) : account.method === 'BANK' ? null : (
                  <p className="small text-secondary">No {account.label} QR image has been set yet.</p>
                )}
                <div className="mb-3">
                  {account?.bankName ? (
                    <div className="copy-row">
                      <div>
                        <div className="small text-secondary">Bank</div>
                        <div className="fw-semibold">{account.bankName}</div>
                      </div>
                    </div>
                  ) : null}
                  <div className="copy-row">
                    <div>
                      <div className="small text-secondary">{account?.numberLabel ?? 'Account number'}</div>
                      <div className="fw-bold fs-5 mono">{account?.number || 'Not set'}</div>
                    </div>
                    {account?.number ? (
                      <CopyButton text={account.number.replace(/\s+/g, '')} label="Copy number" />
                    ) : null}
                  </div>
                  <div className="copy-row">
                    <div>
                      <div className="small text-secondary">Account name</div>
                      <div className="fw-semibold">{account?.accountName || 'Not set'}</div>
                    </div>
                  </div>
                  <div className="copy-row">
                    <div>
                      <div className="small text-secondary">Price per ticket</div>
                      <div className="fw-semibold">{formatPeso(settings?.ticket_price ?? 0)}</div>
                    </div>
                  </div>
                </div>
                {settings?.payment_instructions ? (
                  <p className="small mb-3" style={{ whiteSpace: 'pre-line' }}>
                    {settings.payment_instructions}
                  </p>
                ) : null}
                <p className="small text-secondary mb-0">
                  Uploaded screenshots are <strong>for manual verification</strong> by a staff member.
                </p>
              </div>

              <div className="d-none d-lg-block">{raffleDetails}</div>
            </div>

            <div className="col-lg-7" id="buy">
              {!settings ? (
                <EmptyState title="Raffle settings are not ready" hint="The organizers have not published the details yet." />
              ) : !salesOpen ? (
                <div className="card-clean p-4">
                  <h2 className="section-title mb-2">Ticket sales are closed</h2>
                  <p className="small text-secondary mb-0">
                    New purchases are not accepted now. If you already submitted a purchase, you can{' '}
                    <Link to="/status">check your purchase status</Link>.
                  </p>
                </div>
              ) : availability && availability.available > 0 ? (
                <PurchaseForm
                  settings={settings}
                  accounts={accounts}
                  method={account?.method ?? 'GCASH'}
                  onMethodChange={setChosenMethod}
                  availability={availability}
                  onSubmitted={handleSubmitted}
                  onCapacityChanged={() => void reload()}
                />
              ) : (
                <div className="card-clean p-4">
                  <h2 className="section-title mb-2">No tickets can be requested right now</h2>
                  <p className="small text-secondary mb-0">
                    All ticket numbers are sold or reserved for purchases under review. Check again later.
                  </p>
                </div>
              )}
              <div className="d-lg-none mt-4">{raffleDetails}</div>
            </div>
          </div>
        )}
      </section>
      {canBuy && settings ? <MobileBuyBar price={settings.ticket_price} /> : null}
    </>
  );
}

function salesOpenFlag(availability: { sales_status: string; available: number } | null): boolean {
  return !!availability && availability.sales_status === 'OPEN' && availability.available > 0;
}

/** Phone-only bar that jumps to the form; it hides while the form is on screen. */
function MobileBuyBar({ price }: { price: number }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const target = document.getElementById('buy');
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setHidden(entry.isIntersecting), { threshold: 0.05 });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  return (
    <div className={`mobile-cta d-lg-none ${hidden ? 'is-hidden' : ''}`} aria-hidden={hidden}>
      <div className="small">
        <div className="fw-bold">{formatPeso(price)} per ticket</div>
        <div className="text-secondary">Pay online, get numbers by email</div>
      </div>
      <a
        href="#buy"
        className="btn btn-primary fw-semibold px-4 text-nowrap"
        tabIndex={hidden ? -1 : 0}
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('buy')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      >
        Buy tickets
      </a>
    </div>
  );
}
