// Returns a short-lived signed URL for one payment proof.
// The bucket stays private. Only active staff with the right role can ask.
import { corsHeaders, json } from '../_shared/http.ts';
import { serviceClient } from '../_shared/auth.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  try {
    const authHeader = request.headers.get('Authorization') ?? '';
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false },
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData } = await userClient.auth.getUser();
    if (!userData.user) return json({ error: 'Sign in is required.' }, 401);

    const admin = serviceClient();
    const { data: profile } = await admin
      .from('staff_profiles')
      .select('role, is_active')
      .eq('id', userData.user.id)
      .maybeSingle();

    if (!profile?.is_active) return json({ error: 'This staff account is not active.' }, 403);

    const { data: settings } = await admin
      .from('raffle_settings')
      .select('allow_viewer_proof_access')
      .eq('id', 1)
      .maybeSingle();

    const canView =
      profile.role === 'SUPER_ADMIN' ||
      profile.role === 'APPROVAL_ADMIN' ||
      (profile.role === 'VIEW_ONLY_ADMIN' && settings?.allow_viewer_proof_access === true);

    if (!canView) return json({ error: 'Your role cannot open payment proof.' }, 403);

    const body = await request.json().catch(() => ({}));
    const purchaseId = typeof body.purchaseId === 'string' ? body.purchaseId : '';
    if (!purchaseId) return json({ error: 'purchaseId is required.' }, 400);

    const { data: purchase } = await admin
      .from('purchases')
      .select('payment_proof_path')
      .eq('id', purchaseId)
      .maybeSingle();

    if (!purchase?.payment_proof_path) return json({ error: 'Payment proof not found.' }, 404);

    const { data: signed, error: signError } = await admin.storage
      .from('payment-proofs')
      .createSignedUrl(purchase.payment_proof_path, 60);

    if (signError || !signed?.signedUrl) return json({ error: 'The proof could not be opened.' }, 500);

    return json({ url: signed.signedUrl, expiresInSeconds: 60 });
  } catch {
    return json({ error: 'The proof could not be opened.' }, 500);
  }
});
