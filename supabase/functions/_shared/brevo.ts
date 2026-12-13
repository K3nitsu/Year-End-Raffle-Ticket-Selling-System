const BREVO_API_KEY = Deno.env.get('BREVO_API_KEY') ?? '';
export const SENDER_EMAIL = Deno.env.get('BREVO_SENDER_EMAIL') ?? '';
export const SENDER_NAME = Deno.env.get('BREVO_SENDER_NAME') ?? 'MPC Year-End Convocation 2026 Raffle';

export const isBrevoConfigured = Boolean(BREVO_API_KEY && SENDER_EMAIL);

export async function sendWithBrevo(payload: unknown, signal?: AbortSignal): Promise<{ messageId?: string; error?: string }> {
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': BREVO_API_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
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
