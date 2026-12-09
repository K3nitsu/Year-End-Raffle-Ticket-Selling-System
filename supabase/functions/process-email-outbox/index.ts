// Sends queued approval/rejection emails through Brevo.
// Runs as a cron job (service role) or can resend one job for a Super Admin.
// A failure never changes the purchase or ticket rows.
import { corsHeaders, json } from '../_shared/http.ts';
import { requireStaff, serviceClient } from '../_shared/auth.ts';
import { buildApprovalEmail, buildRejectionEmail, type BuiltEmail } from '../_shared/emails.ts';

const BREVO_API_KEY = Deno.env.get('BREVO_API_KEY') ?? '';
const SENDER_EMAIL = Deno.env.get('BREVO_SENDER_EMAIL') ?? '';
const SENDER_NAME = Deno.env.get('BREVO_SENDER_NAME') ?? 'MPC Year-End Convocation 2026 Raffle';
const MAX_ATTEMPTS = 5;
const DISPLAY_TIMEZONE = Deno.env.get('DISPLAY_TIMEZONE') ?? 'Asia/Manila';

function formatDrawAt(value: string | null | undefined): string | null {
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
  notification_type: 'APPROVAL' | 'REJECTION';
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

  if (!isServiceCall) {
    const { error } = await requireStaff(request, ['SUPER_ADMIN']);
    if (error) return error;
  }

  if (!BREVO_API_KEY || !SENDER_EMAIL) {
    return json({ error: 'Brevo is not configured on the server.' }, 503);
  }

  const admin = serviceClient();
  const body = await request.json().catch(() => ({}));
  const singleId = typeof body.outboxId === 'string' ? body.outboxId : null;

  let query = admin
    .from('email_outbox')
    .select('id, purchase_id, notification_type, recipient_email, status, attempt_count')
    .in('status', ['PENDING', 'FAILED'])
    .order('created_at')
    .limit(singleId ? 1 : 20);

  // The cron run stops after MAX_ATTEMPTS; a Super Admin's manual retry of one
  // job is always allowed, otherwise the Retry button silently did nothing.
  if (singleId) query = query.eq('id', singleId);
  else query = query.lt('attempt_count', MAX_ATTEMPTS);

  const { data: jobs, error: jobsError } = await query;
  if (jobsError) return json({ error: 'The email queue could not be read.' }, 500);
  if (singleId && (jobs ?? []).length === 0) {
    return json({ error: 'This email job was not found or was already sent.' }, 404);
  }

  const { data: settings } = await admin.from('raffle_settings').select('*').eq('id', 1).maybeSingle();

  const results: Array<{ id: string; status: string; error?: string }> = [];

  for (const job of (jobs ?? []) as OutboxJob[]) {
    const { data: purchase } = await admin.from('purchases').select('*').eq('id', job.purchase_id).maybeSingle();
    if (!purchase) {
      await admin.from('email_outbox').update({ status: 'FAILED', last_error_summary: 'Purchase not found.' }).eq('id', job.id);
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
    const ticketNumbers = ((ticketRows as Array<{ ticket_number: number }> | null) ?? []).map((row) => row.ticket_number);

    // One bad job (for example a ticket count mismatch) must not stop the batch.
    let email: BuiltEmail;
    try {
      email =
        job.notification_type === 'APPROVAL'
          ? buildApprovalEmail({
              buyerName: purchase.buyer_full_name,
              reference: purchase.purchase_reference,
              program: purchase.program,
              section: purchase.section,
              quantity: purchase.quantity,
              ticketNumbers,
              amountPaid: purchase.total_amount,
              raffleTitle: settings?.raffle_title || 'MPC Year-End Convocation 2026',
              drawAt: formatDrawAt(settings?.draw_at),
              contactEmail: settings?.organizer_contact_email || 'the organizers',
            })
          : buildRejectionEmail({
              buyerName: purchase.buyer_full_name,
              reference: purchase.purchase_reference,
              reason: purchase.rejection_reason,
              raffleTitle: settings?.raffle_title || 'MPC Year-End Convocation 2026',
              contactEmail: settings?.organizer_contact_email || 'the organizers',
            });
    } catch (buildError) {
      const summary = buildError instanceof Error ? buildError.message : 'The email could not be built.';
      await admin
        .from('email_outbox')
        .update({ status: 'FAILED', attempt_count: job.attempt_count + 1, last_error_summary: summary })
        .eq('id', job.id);
      results.push({ id: job.id, status: 'FAILED', error: summary });
      continue;
    }

    const sendResult = await sendWithBrevo({
      sender: { name: SENDER_NAME, email: SENDER_EMAIL },
      to: [{ email: job.recipient_email, name: purchase.buyer_full_name }],
      subject: email.subject,
      htmlContent: email.html,
      textContent: email.text,
      headers: { 'X-Notification-Id': job.id },
    });

    if (sendResult.messageId) {
      await admin
        .from('email_outbox')
        .update({
          status: 'SENT',
          sent_at: new Date().toISOString(),
          provider_message_id: sendResult.messageId,
          attempt_count: job.attempt_count + 1,
          last_error_summary: null,
        })
        .eq('id', job.id);
      results.push({ id: job.id, status: 'SENT' });
    } else {
      await admin
        .from('email_outbox')
        .update({
          status: 'FAILED',
          attempt_count: job.attempt_count + 1,
          last_error_summary: sendResult.error ?? 'Unknown email error.',
        })
        .eq('id', job.id);
      results.push({ id: job.id, status: 'FAILED', error: sendResult.error });
    }
  }

  return json({ processed: results.length, results });
});
