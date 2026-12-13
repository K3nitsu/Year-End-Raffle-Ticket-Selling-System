import { requireStaff, serviceClient } from '../_shared/auth.ts';
import { isBrevoConfigured, sendWithBrevo, SENDER_EMAIL, SENDER_NAME } from '../_shared/brevo.ts';
import { corsHeaders, json } from '../_shared/http.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const { caller, error: authError } = await requireStaff(request, ['SUPER_ADMIN', 'APPROVAL_ADMIN']);
  if (!caller) {
    return json(await authError?.json() ?? { error: 'Sign in is required.' }, authError?.status ?? 401);
  }

  const body = await request.json().catch(() => null);
  const purchaseId = typeof body?.purchaseId === 'string' ? body.purchaseId : '';
  const subject = typeof body?.subject === 'string' ? body.subject.trim() : '';
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(purchaseId)) {
    return json({ error: 'Choose a valid purchase.' }, 400);
  }
  if (!subject || subject.length > 150 || /[\r\n]/.test(subject) || !message || message.length > 10000) {
    return json({ error: 'Enter a subject up to 150 characters and a message up to 10,000 characters.' }, 400);
  }
  if (!isBrevoConfigured) return json({ error: 'Brevo is not configured on the server.' }, 503);

  const admin = serviceClient();
  const { data: purchase, error: purchaseError } = await admin
    .from('purchases')
    .select('buyer_email')
    .eq('id', purchaseId)
    .maybeSingle();
  if (purchaseError) return json({ error: 'The purchase could not be loaded.' }, 500);
  if (!purchase) return json({ error: 'Purchase not found.' }, 404);

  const { data: settings, error: settingsError } = await admin
    .from('raffle_settings')
    .select('organizer_contact_email')
    .eq('id', 1)
    .maybeSingle();
  if (settingsError) return json({ error: 'The raffle email settings could not be loaded.' }, 500);

  const replyTo = settings?.organizer_contact_email?.trim() ?? '';
  const result = await sendWithBrevo({
    sender: { email: SENDER_EMAIL, name: SENDER_NAME },
    to: [{ email: purchase.buyer_email }],
    subject,
    textContent: message,
    ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo) ? { replyTo: { email: replyTo } } : {}),
  }, AbortSignal.timeout(15_000));
  if (result.error) return json({ error: result.error, checkBeforeRetry: true }, 502);

  const { error: auditError } = await admin.from('audit_logs').insert({
    actor_id: caller.id,
    actor_email: caller.email,
    action: 'BUYER_EMAIL_SENT',
    target_type: 'purchase',
    target_id: purchaseId,
    metadata: {
      brevo_message_id: result.messageId,
      recipient_email: purchase.buyer_email,
      subject,
    },
  });
  if (auditError) console.error('Could not record buyer email in the audit log.', auditError.code);
  return json({ accepted: true });
});
