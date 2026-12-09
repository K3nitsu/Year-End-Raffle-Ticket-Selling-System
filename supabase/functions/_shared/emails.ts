/**
 * Email templates shared by the Edge Functions and the unit tests.
 * Plain text plus simple HTML. No secrets, no third-party template engine.
 */

export interface ApprovalEmailData {
  buyerName: string;
  reference: string;
  program?: string | null;
  section?: string | null;
  quantity: number;
  ticketNumbers: number[];
  amountPaid: number | null;
  raffleTitle: string;
  drawAt?: string | null;
  contactEmail: string;
}

export interface RejectionEmailData {
  buyerName: string;
  reference: string;
  reason?: string | null;
  raffleTitle: string;
  contactEmail: string;
}

export interface BuiltEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function peso(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return 'Not set';
  return `PHP ${amount.toFixed(2)}`;
}

function row(label: string, value: string): string {
  return `<tr><td style="padding:4px 8px 4px 0;color:#6b7280;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(value)}</td></tr>`;
}

function layout(title: string, bodyHtml: string): string {
  return [
    '<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1b2333;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;border:1px solid #e3e6eb;">',
    `<h1 style="font-size:20px;margin:0 0 16px;">${escapeHtml(title)}</h1>`,
    bodyHtml,
    '<p style="font-size:12px;color:#6b7280;margin-top:28px;">This is an automated message about your raffle ticket purchase.</p>',
    '</div></body></html>',
  ].join('');
}

export function buildApprovalEmail(data: ApprovalEmailData): BuiltEmail {
  if (data.ticketNumbers.length !== data.quantity) {
    throw new Error('Ticket number count does not match the approved quantity.');
  }
  const numbers = data.ticketNumbers.join(', ');
  const text = [
    `Hello ${data.buyerName},`,
    '',
    'Your payment has been checked and your raffle ticket purchase is confirmed.',
    '',
    `Raffle: ${data.raffleTitle}`,
    ...(data.program ? [`Program: ${data.program}`] : []),
    ...(data.section ? [`Section: ${data.section}`] : []),
    `Purchase reference: ${data.reference}`,
    `Approved ticket quantity: ${data.quantity}`,
    `Ticket numbers: ${numbers}`,
    `Amount paid: ${peso(data.amountPaid)}`,
    ...(data.drawAt ? [`Draw date and time: ${data.drawAt}`] : []),
    '',
    'Keep this message. It is your proof that these ticket numbers were assigned to you.',
    'A ticket receipt is proof of allocation only. It does not guarantee a winning ticket.',
    '',
    `Questions? Contact the organizers at ${data.contactEmail}.`,
    '',
    data.raffleTitle,
  ].join('\n');

  const html = layout(
    'Your raffle ticket purchase is confirmed',
    [
      `<p style="margin:0 0 12px;">Hello ${escapeHtml(data.buyerName)},</p>`,
      '<p style="margin:0 0 16px;">Your payment has been checked and your raffle ticket purchase is confirmed.</p>',
      '<table style="width:100%;font-size:14px;border-collapse:collapse;">',
      row('Raffle', data.raffleTitle),
      ...(data.program ? [row('Program', data.program)] : []),
      ...(data.section ? [row('Section', data.section)] : []),
      row('Purchase reference', data.reference),
      row('Approved quantity', String(data.quantity)),
      row('Ticket numbers', numbers),
      row('Amount paid', peso(data.amountPaid)),
      ...(data.drawAt ? [row('Draw date and time', data.drawAt)] : []),
      '</table>',
      '<p style="margin:16px 0 0;font-size:13px;">Keep this message. It is your proof that these ticket numbers were assigned to you. A ticket receipt is proof of allocation only. It does not guarantee a winning ticket.</p>',
      `<p style="margin:12px 0 0;font-size:13px;">Questions? Contact the organizers at ${escapeHtml(data.contactEmail)}.</p>`,
    ].join(''),
  );

  return { subject: 'Your Raffle Ticket Purchase Is Confirmed', text, html };
}

export function buildRejectionEmail(data: RejectionEmailData): BuiltEmail {
  const text = [
    `Hello ${data.buyerName},`,
    '',
    'Thank you for joining the raffle. After review, the organizers could not approve this purchase.',
    '',
    `Raffle: ${data.raffleTitle}`,
    `Purchase reference: ${data.reference}`,
    ...(data.reason ? [`Reason: ${data.reason}`] : []),
    '',
    'No ticket numbers were assigned for this purchase. The organizers handle any refund or follow-up',
    `directly. If you think this decision is incorrect, contact ${data.contactEmail}.`,
    '',
    data.raffleTitle,
  ].join('\n');

  const html = layout(
    'Update on your raffle ticket purchase',
    [
      `<p style="margin:0 0 12px;">Hello ${escapeHtml(data.buyerName)},</p>`,
      '<p style="margin:0 0 16px;">Thank you for joining the raffle. After review, the organizers could not approve this purchase.</p>',
      '<table style="width:100%;font-size:14px;border-collapse:collapse;">',
      row('Raffle', data.raffleTitle),
      row('Purchase reference', data.reference),
      ...(data.reason ? [row('Reason', data.reason)] : []),
      '</table>',
      '<p style="margin:16px 0 0;font-size:13px;">No ticket numbers were assigned for this purchase. The organizers handle any refund or follow-up directly. This email is not a refund notice.</p>',
      `<p style="margin:12px 0 0;font-size:13px;">If you think this decision is incorrect, contact ${escapeHtml(data.contactEmail)}.</p>`,
    ].join(''),
  );

  return { subject: 'Update on Your Raffle Ticket Purchase', text, html };
}
