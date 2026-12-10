// Sends queued emails (order received, approved, not approved) through Brevo.
// Who can run it:
//   - the cron job (service role): the whole queue
//   - Super Admin / Approval Admin: the whole queue (the dashboard calls it after
//     approve/reject so the buyer gets the email right away); one-job Retry is Super Admin only
//   - anyone else (the buy page, right after submit): only fresh "order received" jobs
// Each job is claimed before sending, so two runs at the same time never send it twice.
// A failure never changes the purchase or ticket rows.
import { corsHeaders, json } from '../_shared/http.ts';
import { requireStaff, serviceClient } from '../_shared/auth.ts';
import {
  buildApprovalEmail,
  buildReceivedEmail,
  buildRejectionEmail,
  statusLink,
  type BuiltEmail,
} from '../_shared/emails.ts';
import { renderTicketAttachments, type TicketAttachment } from '../_shared/ticket-render.ts';

const BREVO_API_KEY = Deno.env.get('BREVO_API_KEY') ?? '';
const SENDER_EMAIL = Deno.env.get('BREVO_SENDER_EMAIL') ?? '';
const SENDER_NAME = Deno.env.get('BREVO_SENDER_NAME') ?? 'MPC Year-End Convocation 2026 Raffle';
const MAX_ATTEMPTS = 5;
// Ticket pictures cost CPU (about 0.07 s each) and edge functions get ~2 s of
// CPU per run. One email carries at most 10 pictures. A run starts another
// approval email only while it has drawn fewer than 5 pictures (worst case
// 14 in one run); the rest wait for the next run (the cron runs every minute).
const MAX_TICKET_PICTURES = 10;
const PICTURE_BUDGET_PER_RUN = 5;
const DISPLAY_TIMEZONE = Deno.env.get('DISPLAY_TIMEZONE') ?? 'Asia/Manila';
const APP_BASE_URL = Deno.env.get('APP_BASE_URL') ?? 'https://mpc-acel-raffle.vercel.app';

function formatDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: DISPLAY_TIMEZONE,
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(date);
}

interface OutboxJob {
  id: string;
  purchase_id: string;
  notification_type: 'RECEIVED' | 'APPROVAL' | 'REJECTION';
  recipient_email: string;
  status: string;
  attempt_count: number;
}

async function sendWithBrevo(payload: unknown): Promise<{ messageId?: string; error?: string }> {
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': BREVO_API_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      return { error: `Brevo rejected the request (HTTP ${response.status}).` };
    }
    const data = await response.json().catch(() => ({}));
    // A 2xx means Brevo accepted the email. Never treat it as a failure just
    // because the body had no messageId: that would retry and send it twice.
    return { messageId: typeof data?.messageId === 'string' ? data.messageId : 'accepted' };
  } catch {
    return { error: 'Brevo could not be reached.' };
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const authHeader = request.headers.get('Authorization') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const isServiceCall = serviceKey.length > 0 && authHeader === `Bearer ${serviceKey}`;

  const body = await request.json().catch(() => ({}));
  const singleId = typeof body.outboxId === 'string' ? body.outboxId : null;

  // 'all' = whole queue, 'received' = only fresh order-received emails.
  let scope: 'all' | 'received' = 'all';
  if (!isServiceCall) {
    const allowed: Array<'SUPER_ADMIN' | 'APPROVAL_ADMIN'> = singleId
      ? ['SUPER_ADMIN']
      : ['SUPER_ADMIN', 'APPROVAL_ADMIN'];
    const { error } = await requireStaff(request, allowed);
    if (error) {
      if (singleId) return error;
      scope = 'received';
    }
  }

  if (!BREVO_API_KEY || !SENDER_EMAIL) {
    return json({ error: 'Brevo is not configured on the server.' }, 503);
  }

  const admin = serviceClient();

  let query = admin
    .from('email_outbox')
    .select('id, purchase_id, notification_type, recipient_email, status, attempt_count')
    .in('status', ['PENDING', 'FAILED'])
    .order('created_at')
    .limit(singleId ? 1 : scope === 'received' ? 5 : 20);

  // The cron run stops after MAX_ATTEMPTS; a Super Admin's manual retry of one
  // job is always allowed, otherwise the Retry button silently did nothing.
  if (singleId) query = query.eq('id', singleId);
  else query = query.lt('attempt_count', MAX_ATTEMPTS);
  if (scope === 'received') {
    query = query
      .eq('notification_type', 'RECEIVED')
      .eq('status', 'PENDING')
      .eq('attempt_count', 0)
      .gte('created_at', new Date(Date.now() - 15 * 60 * 1000).toISOString());
  }

  const { data: jobs, error: jobsError } = await query;
  if (jobsError) return json({ error: 'The email queue could not be read.' }, 500);
  if (singleId && (jobs ?? []).length === 0) {
    return json({ error: 'This email job was not found or was already sent.' }, 404);
  }

  const { data: settings } = await admin.from('raffle_settings').select('*').eq('id', 1).maybeSingle();

  const results: Array<{ id: string; status: string; error?: string }> = [];

  let picturesDrawn = 0;

  for (const job of (jobs ?? []) as OutboxJob[]) {
    if (job.notification_type === 'APPROVAL' && !singleId && picturesDrawn >= PICTURE_BUDGET_PER_RUN) {
      results.push({ id: job.id, status: 'DEFERRED' });
      continue;
    }
    // Claim the job: only the run that bumps attempt_count from the value it
    // read may send it. A parallel run (cron + dashboard) skips it.
    const attempt = job.attempt_count + 1;
    const { data: claimed } = await admin
      .from('email_outbox')
      .update({ attempt_count: attempt })
      .eq('id', job.id)
      .eq('attempt_count', job.attempt_count)
      .in('status', ['PENDING', 'FAILED'])
      .select('id');
    if (!claimed || claimed.length === 0) continue;

    const { data: purchase } = await admin.from('purchases').select('*').eq('id', job.purchase_id).maybeSingle();
    if (!purchase) {
      await admin
        .from('email_outbox')
        .update({ status: 'FAILED', last_error_summary: 'Purchase not found.' })
        .eq('id', job.id);
      results.push({ id: job.id, status: 'FAILED', error: 'Purchase not found.' });
      continue;
    }

    if (job.notification_type === 'APPROVAL' && purchase.status !== 'APPROVED') {
      await admin
        .from('email_outbox')
        .update({ status: 'FAILED', last_error_summary: 'Purchase is not approved.' })
        .eq('id', job.id);
      results.push({ id: job.id, status: 'FAILED', error: 'Purchase is not approved.' });
      continue;
    }

    const { data: ticketRows } = await admin
      .from('raffle_tickets')
      .select('ticket_number')
      .eq('purchase_id', purchase.id)
      .order('ticket_number');
    const ticketNumbers = ((ticketRows as Array<{ ticket_number: number }> | null) ?? []).map(
      (row) => row.ticket_number,
    );

    // One bad job (for example a ticket count mismatch) must not stop the batch.
    const raffleTitle = settings?.raffle_title || 'MPC Year-End Convocation 2026';
    const replyToEmail = (settings?.organizer_contact_email || '').trim();
    const hasReplyTo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyToEmail);
    const contactEmail = replyToEmail || 'the SSC officers';
    const statusUrl = statusLink(APP_BASE_URL, purchase.purchase_reference);
    const amountPaid = purchase.amount_paid != null ? Number(purchase.amount_paid) : null;
    const totalAmount = Number(purchase.total_amount);

    let attachments: TicketAttachment[] = [];
    if (job.notification_type === 'APPROVAL' && ticketNumbers.length === purchase.quantity) {
      const rendered = await renderTicketAttachments(
        APP_BASE_URL,
        ticketNumbers.slice(0, MAX_TICKET_PICTURES),
        purchase.buyer_full_name,
        purchase.purchase_reference,
      );
      attachments = rendered.attachments;
      picturesDrawn += attachments.length;
      if (rendered.error) console.error('Ticket pictures skipped:', rendered.error);
    }

    let email: BuiltEmail;
    try {
      if (job.notification_type === 'RECEIVED') {
        email = buildReceivedEmail({
          buyerName: purchase.buyer_full_name,
          reference: purchase.purchase_reference,
          quantity: purchase.quantity,
          totalAmount,
          amountPaid,
          topUpDueAt: formatDateTime(purchase.top_up_due_at),
          raffleTitle,
          statusUrl,
          contactEmail,
        });
      } else if (job.notification_type === 'APPROVAL') {
        email = buildApprovalEmail({
          buyerName: purchase.buyer_full_name,
          reference: purchase.purchase_reference,
          quantity: purchase.quantity,
          ticketNumbers,
          amountPaid: amountPaid ?? totalAmount,
          totalAmount,
          raffleTitle,
          drawAt: formatDateTime(settings?.draw_at),
          statusUrl,
          contactEmail,
          ticketPictures: attachments.length,
        });
      } else {
        email = buildRejectionEmail({
          buyerName: purchase.buyer_full_name,
          reference: purchase.purchase_reference,
          reason: purchase.rejection_reason,
          raffleTitle,
          contactEmail,
        });
      }
    } catch (buildError) {
      const summary = buildError instanceof Error ? buildError.message : 'The email could not be built.';
      await admin.from('email_outbox').update({ status: 'FAILED', last_error_summary: summary }).eq('id', job.id);
      results.push({ id: job.id, status: 'FAILED', error: summary });
      continue;
    }

    const sendResult = await sendWithBrevo({
      sender: { name: SENDER_NAME, email: SENDER_EMAIL },
      to: [{ email: job.recipient_email, name: purchase.buyer_full_name }],
      // Replies from buyers go to the organizer's contact address (Raffle settings).
      ...(hasReplyTo ? { replyTo: { email: replyToEmail, name: SENDER_NAME } } : {}),
      subject: email.subject,
      htmlContent: email.html,
      textContent: email.text,
      headers: { 'X-Notification-Id': job.id },
      ...(attachments.length ? { attachment: attachments } : {}),
    });

    if (sendResult.messageId) {
      await admin
        .from('email_outbox')
        .update({
          status: 'SENT',
          sent_at: new Date().toISOString(),
          provider_message_id: sendResult.messageId,
          last_error_summary: null,
        })
        .eq('id', job.id);
      results.push({ id: job.id, status: 'SENT' });
    } else {
      await admin
        .from('email_outbox')
        .update({
          status: 'FAILED',
          last_error_summary: sendResult.error ?? 'Unknown email error.',
        })
        .eq('id', job.id);
      results.push({ id: job.id, status: 'FAILED', error: sendResult.error });
    }
  }

  // Buyers only learn how many were handled, never other buyers' job details.
  if (scope === 'received') return json({ processed: results.length });
  return json({ processed: results.length, results });
});
