import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(url && anonKey);

// The client is always created so imports stay simple. Without configuration the
// app shows a setup notice instead of failing with a blank screen.
export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-anon-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export const PROOF_BUCKET = 'payment-proofs';
export const ASSET_BUCKET = 'raffle-assets';

export function publicAssetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  const { data } = supabase.storage.from(ASSET_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

/** True when the database has not been set up yet (missing tables or functions). */
export function isDatabaseSetupError(error: unknown): boolean {
  if (!error) return false;
  const code = (error as { code?: string }).code ?? '';
  const message =
    typeof error === 'string' ? error : ((error as { message?: string }).message ?? '');
  if (code === '42P01' || code === 'PGRST205' || code === 'PGRST202') return true;
  return /could not find the table|in the schema cache|schema cache/i.test(message);
}

/** Turns a Supabase/Postgres error into a short, safe message for the UI. */
export function safeErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!error) return fallback;
  const message =
    typeof error === 'string'
      ? error
      : typeof (error as { message?: string }).message === 'string'
        ? (error as { message: string }).message
        : '';
  if (!message) return fallback;
  // Never surface raw SQL details or stack traces.
  if (/duplicate key|violates|relation|column|constraint|SQLSTATE|stack/i.test(message)) {
    if (/ticket_number/i.test(message)) return 'That ticket number is already assigned.';
    return fallback;
  }
  return message;
}
