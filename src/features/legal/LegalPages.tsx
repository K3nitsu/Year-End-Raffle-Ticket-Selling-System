import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { OFFICIAL_ANNOUNCEMENT, RAFFLE_NAME } from '../../lib/constants';
import { formatDateTime } from '../../lib/format';
import { formatPeso } from '../../lib/pricing';
import { usePublicRaffle } from '../buyer/usePublicRaffle';

export const LEGAL_LAST_UPDATED = 'December 10, 2026';

function LegalShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="container py-4 py-md-5">
      <div className="legal-page mx-auto">
        <Link to="/" className="small text-decoration-none">
          {'←'} Back to buying tickets
        </Link>
        <h1 className="h3 fw-bold mt-3 mb-1">{title}</h1>
        <p className="small text-secondary mb-4">
          {RAFFLE_NAME} raffle {'·'} Last updated {LEGAL_LAST_UPDATED}
        </p>
        {children}
        <hr className="my-4" />
        <p className="small text-secondary mb-0">
          See also: <Link to="/privacy">Privacy notice</Link> {'·'} <Link to="/terms">Terms and conditions</Link>
        </p>
      </div>
    </div>
  );
}

function useContact() {
  const { settings } = usePublicRaffle();
  const email = settings?.organizer_contact_email?.trim();
  return {
    settings,
    contact: email ? (
      <>
        email <a href={`mailto:${email}`}>{email}</a> or visit the {OFFICIAL_ANNOUNCEMENT.inPerson}
      </>
    ) : (
      <>visit the {OFFICIAL_ANNOUNCEMENT.inPerson}</>
    ),
  };
}

export function PrivacyPage() {
  const { contact } = useContact();
  return (
    <LegalShell title="Privacy notice">
      <p>
        This notice explains what personal information the {RAFFLE_NAME} raffle collects when you buy tickets on
        this website, why we need it, and what you can do about it. The raffle is run by{' '}
        {OFFICIAL_ANNOUNCEMENT.publisher}. We handle your information in line with the Data Privacy Act of 2012
        (Republic Act No. 10173).
      </p>

      <h2 className="h5 fw-bold mt-4">What we collect</h2>
      <ul>
        <li>Your full name and email address.</li>
        <li>How many tickets you request and the ticket numbers you receive.</li>
        <li>The payment app you used (GCash, Maya or bank transfer) and the reference number on your receipt, which the website reads from your screenshot.</li>
        <li>
          The screenshot of your payment receipt. It may show your account name, part of your mobile number, the amount
          and the date.
        </li>
        <li>The time you submitted your purchase and its status.</li>
      </ul>
      <p>We do not ask for your password, PIN, OTP, or any card details. Never send these to anyone.</p>

      <h2 className="h5 fw-bold mt-4">Why we use it</h2>
      <ul>
        <li>To check that your payment arrived before we give you ticket numbers.</li>
        <li>To email you about your purchase: received, approved with your ticket numbers, or not approved.</li>
        <li>To identify and contact winners after the draw.</li>
        <li>To prevent fake receipts, duplicate claims and other abuse.</li>
      </ul>
      <p>We do not sell your information or use it for advertising.</p>

      <h2 className="h5 fw-bold mt-4">Who can see it</h2>
      <p>
        Only authorized raffle staff can see purchase details and receipt screenshots. Receipts are kept in private
        storage and are not public. Every approval and rejection is recorded with the staff member who made it.
      </p>
      <p>The website uses these service providers to store and send your information:</p>
      <ul>
        <li>Supabase, for the database and private file storage.</li>
        <li>Brevo, to send purchase emails.</li>
        <li>Vercel, to host the website.</li>
      </ul>
      <p>
        If you win, your name and ticket number may be announced at the convocation or on the official{' '}
        {OFFICIAL_ANNOUNCEMENT.publisher} page.
      </p>

      <h2 className="h5 fw-bold mt-4">How long we keep it</h2>
      <p>
        We keep your information until the raffle is finished and every prize and payment issue is settled. After
        that, the organizers delete the receipt screenshots and purchase records, except anything we must keep for
        accounting.
      </p>

      <h2 className="h5 fw-bold mt-4">Your rights</h2>
      <p>
        You can ask to see the information we hold about you, correct it, or have it deleted. You can also file a
        complaint with the National Privacy Commission. If you ask for deletion before the draw, your tickets may be
        cancelled because we can no longer match them to you.
      </p>

      <h2 className="h5 fw-bold mt-4">Contact</h2>
      <p className="mb-0">For any privacy question or request, {contact}.</p>
    </LegalShell>
  );
}

export function TermsPage() {
  const { settings, contact } = useContact();
  const price = settings ? formatPeso(settings.ticket_price) : 'the price shown on the buying page';
  const hours = settings?.reservation_hours;
  const drawAt = settings?.draw_at ? formatDateTime(settings.draw_at) : null;

  return (
    <LegalShell title="Terms and conditions">
      <p>
        These terms apply to everyone who buys {RAFFLE_NAME} raffle tickets on this website. By submitting a
        purchase you agree to them. The raffle is run by {OFFICIAL_ANNOUNCEMENT.publisher}.
      </p>

      <h2 className="h5 fw-bold mt-4">1. Who can join</h2>
      <p>Anyone can buy tickets. You must give your real name and an email address you can check.</p>

      <h2 className="h5 fw-bold mt-4">2. Price and payment</h2>
      <ul>
        <li>Each ticket costs {price}.</li>
        <li>Pay only through GCash, Maya or bank transfer (InstaPay), to the accounts shown on the buying page.</li>
        <li>Send the exact total for the number of tickets you request, then upload a clear screenshot of the receipt.</li>
        <li>
          The screenshot must show the whole receipt with the reference number (GCash Ref No., Maya Reference ID or bank reference number) and the amount clearly visible. A receipt
          whose Ref No. or amount is missing, cropped or unreadable is not accepted, and each receipt can be used for
          only one purchase.
        </li>
        <li>
          <strong>If you pay less than the total,</strong> your purchase is saved but not approved. You must send the
          remaining balance by any of these methods and upload that receipt from your status link
          {hours ? ` within ${hours} hours` : ' before your reservation ends'}.{' '}
          <strong>
            If the balance is not paid in time, the purchase becomes invalid
            and your email can no longer buy raffle tickets.
          </strong>
        </li>
        <li>
          If you pay more than the total, your purchase is accepted. Contact the SSC staff to collect your change.
        </li>
        <li>Payments sent to any other number or account are not our responsibility.</li>
      </ul>

      <h2 className="h5 fw-bold mt-4">3. Review and approval</h2>
      <ul>
        <li>Every purchase starts as pending. A staff member checks that the payment arrived before approving it.</li>
        <li>
          Pending requests hold their tickets for a limited time
          {hours ? ` (currently ${hours} hours)` : ''}. If a request is not approved in time, it can expire and the
          tickets go back on sale.
        </li>
        <li>You only own ticket numbers after approval. They are sent to your email and shown on the status page.</li>
        <li>
          We may reject a purchase if the payment cannot be found, the amount is wrong, the receipt is unclear, reused
          or edited, or the details look false.
        </li>
      </ul>

      <h2 className="h5 fw-bold mt-4">4. Refunds</h2>
      <p>
        Approved tickets cannot be refunded or exchanged, except if the raffle is cancelled. If your purchase is
        rejected or expires after you paid, contact the organizers and they will handle it directly. The website
        does not send refunds by itself.
      </p>

      <h2 className="h5 fw-bold mt-4">5. The draw and prizes</h2>
      <ul>
        <li>
          The draw happens at the {RAFFLE_NAME}
          {drawAt ? ` on ${drawAt}` : ''}. The organizers will announce any change of date.
        </li>
        <li>Only approved ticket numbers are included. Each ticket number can win once.</li>
        <li>Winners are contacted by email and announced through official channels.</li>
        <li>Prizes cannot be exchanged for cash unless the organizers say otherwise.</li>
        <li>The organizers' decision on the draw and prizes is final.</li>
      </ul>

      <h2 className="h5 fw-bold mt-4">6. Fair use</h2>
      <p>
        Do not submit fake or edited receipts, use someone else's details without permission, or try to break or
        overload the website.
      </p>
      <p>
        <strong>If we find a fake, edited or reused payment, you can no longer join the raffle.</strong> The purchase
        is rejected, the email you used is banned from buying more tickets, and your other pending purchases are
        rejected too. We may also cancel tickets linked to the fraud. Fake payments are not refunded because no money
        was received. If you think this is a mistake, contact the organizers.
      </p>

      <h2 className="h5 fw-bold mt-4">7. Changes</h2>
      <p>
        We may update these terms if something changes, such as the draw date. The date at the top shows the latest
        version.
      </p>

      <h2 className="h5 fw-bold mt-4">8. Contact</h2>
      <p className="mb-0">For questions about your purchase or these terms, {contact}.</p>
    </LegalShell>
  );
}
