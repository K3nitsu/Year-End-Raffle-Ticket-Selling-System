// Scheduled job: release expired pending reservations through the audited
// database function. Schedule with pg_cron or a Supabase cron trigger.
import { corsHeaders, json } from '../_shared/http.ts';
import { serviceClient } from '../_shared/auth.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const authHeader = request.headers.get('Authorization') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!serviceKey || authHeader !== `Bearer ${serviceKey}`) {
    return json({ error: 'This job requires the service role.' }, 403);
  }

  const { data, error } = await serviceClient().rpc('expire_reservations');
  if (error) return json({ error: 'Expiry job failed.' }, 500);
  return json({ expired: data ?? 0 });
});
