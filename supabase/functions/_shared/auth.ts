import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

export function serviceClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
}

export interface Caller {
  id: string;
  email: string;
  role: 'SUPER_ADMIN' | 'APPROVAL_ADMIN' | 'VIEW_ONLY_ADMIN';
}

/** Returns the caller only when they are an active staff member. */
export async function requireStaff(
  request: Request,
  roles: Array<Caller['role']>,
): Promise<{ caller?: Caller; error?: Response }> {
  const authHeader = request.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return { error: new Response(JSON.stringify({ error: 'Sign in is required.' }), { status: 401 }) };
  }

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return { error: new Response(JSON.stringify({ error: 'Sign in is required.' }), { status: 401 }) };
  }

  const admin = serviceClient();
  const { data: profile } = await admin
    .from('staff_profiles')
    .select('id, email, role, is_active')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (!profile || !profile.is_active) {
    return { error: new Response(JSON.stringify({ error: 'This staff account is not active.' }), { status: 403 }) };
  }
  if (!roles.includes(profile.role)) {
    return { error: new Response(JSON.stringify({ error: 'You do not have permission for this action.' }), { status: 403 }) };
  }

  return {
    caller: { id: profile.id, email: profile.email, role: profile.role },
  };
}
