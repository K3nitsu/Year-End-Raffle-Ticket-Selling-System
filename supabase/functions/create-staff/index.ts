// Super Admin only: invites a staff member by email and creates the profile row.
// The new account starts inactive; the Super Admin activates it after the invite
// is accepted. This function never returns or stores a password.
import { corsHeaders, json } from '../_shared/http.ts';
import { requireStaff, serviceClient } from '../_shared/auth.ts';

const APP_BASE_URL = Deno.env.get('APP_BASE_URL') ?? '';
const ROLES = ['APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN'];

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const { caller, error } = await requireStaff(request, ['SUPER_ADMIN']);
  if (error) return error;

  try {
    const body = await request.json().catch(() => ({}));
    const email = String(body.email ?? '').trim().toLowerCase();
    const fullName = String(body.fullName ?? '').trim();
    const role = String(body.role ?? '');

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Enter a valid email address.' }, 400);
    if (fullName.length < 2 || fullName.length > 120) return json({ error: 'Enter the staff full name.' }, 400);
    if (!ROLES.includes(role)) return json({ error: 'Choose Approval Admin or Records Viewer.' }, 400);

    const admin = serviceClient();

    const { data: existing } = await admin.from('staff_profiles').select('id').ilike('email', email).maybeSingle();
    if (existing) return json({ error: 'A staff account with this email already exists.' }, 409);

    const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      redirectTo: APP_BASE_URL ? `${APP_BASE_URL}/staff/login` : undefined,
      data: { full_name: fullName },
    });

    if (inviteError || !invited.user) {
      return json({ error: 'The invitation could not be sent. Check the email address and the Supabase SMTP setup.' }, 502);
    }

    const { error: profileError } = await admin.from('staff_profiles').insert({
      id: invited.user.id,
      email,
      full_name: fullName,
      role,
      is_active: false,
    });

    if (profileError) {
      await admin.auth.admin.deleteUser(invited.user.id).catch(() => undefined);
      return json({ error: 'The staff profile could not be created.' }, 500);
    }

    await admin.from('audit_logs').insert({
      actor_id: caller!.id,
      actor_email: caller!.email,
      action: 'STAFF_INVITED',
      target_type: 'staff_profile',
      target_id: invited.user.id,
      metadata: { email, role },
    });

    return json({ ok: true, staffId: invited.user.id, status: 'invited' }, 201);
  } catch {
    return json({ error: 'The staff account could not be created.' }, 500);
  }
});
