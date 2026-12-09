import { supabase } from './supabase';

/**
 * Asks the server to send queued emails now instead of waiting for the cron job.
 * Fire and forget: if it fails, the cron job still sends them a minute later.
 */
export function sendQueuedEmailsNow(): void {
  void supabase.functions.invoke('process-email-outbox', { body: {} }).catch(() => undefined);
}
