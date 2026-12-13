/**
 * Email templates shared by the Edge Functions and the unit tests.
 * Plain text plus simple HTML. Short and plain on purpose: buyers read these on a phone.
 */

export interface ReceivedEmailData {
  buyerName: string;
  reference: string;
  quantity: number;
  totalAmount: number;
  amountPaid: number | null;
  /** Already formatted for display, for example "December 10, 2026 at 5:00 PM". */
  topUpDueAt?: string | null;
  raffleTitle: string;
  statusUrl: string;
  contactEmail: string;
}

export interface ApprovalEmailData {
  buyerName: string;
  reference: string;
  quantity: number;
  ticketNumbers: number[];
  amountPaid: number | null;
  totalAmount?: number | null;
  raffleTitle: string;
  drawAt?: string | null;
  statusUrl?: string | null;
  contactEmail: string;
  /** How many ticket pictures are attached (0 = none). */
  ticketPictures?: number;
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
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function peso(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return 'Not set';
  return `PHP ${amount.toFixed(2)}`;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Builds the link to the status page with the reference filled in. */
export function statusLink(baseUrl: string, reference: string): string {
  const base = (baseUrl || '').replace(/\/+$/, '');
  return `${base}/status?ref=${encodeURIComponent(reference)}`;
}

function row(label: string, value: string): string {
  return `<tr><td style="padding:4px 8px 4px 0;color:#6b7280;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(value)}</td></tr>`;
}

function para(text: string, extra = ''): string {
  return `<p style="margin:12px 0 0;font-size:14px;${extra}">${escapeHtml(text)}</p>`;
}

function button(label: string, url: string): string {
  return `<p style="margin:20px 0 0;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#1b2333;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">${escapeHtml(label)}</a></p>`;
}

function layout(title: string, raffleTitle: string, bodyHtml: string): string {
  return [
    '<!doctype html><html><body style="margin:0;padding:16px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1b2333;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border:1px solid #e3e6eb;">',
    `<p style="margin:0 0 6px;font-size:12px;color:#6b7280;">${escapeHtml(raffleTitle)}</p>`,
    `<h1 style="font-size:20px;margin:0 0 16px;">${escapeHtml(title)}</h1>`,
    bodyHtml,
    '<p style="font-size:12px;color:#6b7280;margin-top:24px;">This is an automatic email. Replies to it are not read.</p>',
    '</div></body></html>',
  ].join('');
}

/** Sent right after the buyer submits. The purchase is waiting for a staff check. */
export function buildReceivedEmail(data: ReceivedEmailData): BuiltEmail {
  const paid = data.amountPaid;
  const balance = paid === null ? 0 : Math.max(0, round2(data.totalAmount - paid));
  const change = paid === null ? 0 : Math.max(0, round2(paid - data.totalAmount));

  const next: string[] = [];
  if (balance > 0) {
    next.push(
      `You still owe ${peso(balance)}. Pay it and upload the new receipt on the status page` +
        (data.topUpDueAt ? ` before ${data.topUpDueAt}.` : '.'),
      'If you do not, this purchase becomes invalid and this email can no longer buy raffle tickets.',
    );
  } else {
    next.push('We will check your payment. You will get another email when it is approved.');
  }
  if (change > 0) {
    next.push(`You paid ${peso(change)} more than the total. Ask ACEL staff for your change.`);
  }

  const text = [
    `Hi ${data.buyerName},`,
    '',
    'We got your raffle ticket order. It is not approved yet.',
    '',
    `Reference: ${data.reference}`,
    `Raffle tickets: ${data.quantity}`,
    `Total: ${peso(data.totalAmount)}`,
    `Paid: ${peso(paid)}`,
    ...(balance > 0 ? [`Balance: ${peso(balance)}`] : []),
    '',
    ...next,
    '',
    `Check your order: ${data.statusUrl}`,
    'Use your reference and this email address.',
    '',
    `Questions? Email ${data.contactEmail}.`,
  ].join('\n');

  const html = layout(
    'We got your order',
    data.raffleTitle,
    [
      `<p style="margin:0;font-size:14px;">Hi ${escapeHtml(data.buyerName)},</p>`,
      para('We got your raffle ticket order. It is not approved yet.'),
      '<table style="width:100%;font-size:14px;border-collapse:collapse;margin-top:12px;">',
      row('Reference', data.reference),
      row('Raffle tickets', String(data.quantity)),
      row('Total', peso(data.totalAmount)),
      row('Paid', peso(paid)),
      ...(balance > 0 ? [row('Balance', peso(balance))] : []),
      '</table>',
      ...next.map((line, index) => para(line, index === 0 && balance > 0 ? 'color:#b45309;font-weight:600;' : '')),
      button('Check your order', data.statusUrl),
      para('Use your reference and this email address.', 'color:#6b7280;font-size:13px;'),
      para(`Questions? Email ${data.contactEmail}.`, 'font-size:13px;'),
    ].join(''),
  );

  return { subject: `Raffle ticket order received: ${data.reference}`, text, html };
}

function pictureNote(data: ApprovalEmailData): string {
  const count = data.ticketPictures ?? 0;
  if (count <= 0) return '';
  if (count >= data.quantity) {
    return count === 1
      ? 'Your raffle ticket is attached as a picture.'
      : 'Your raffle tickets are attached as pictures, one for each number.';
  }
  return `Pictures of your first ${count} raffle tickets are attached. All your numbers are listed above.`;
}

export function buildApprovalEmail(data: ApprovalEmailData): BuiltEmail {
  if (data.ticketNumbers.length !== data.quantity) {
    throw new Error('Ticket number count does not match the approved quantity.');
  }
  const numbers = data.ticketNumbers.join(', ');
  const change =
    data.amountPaid !== null && data.totalAmount != null ? Math.max(0, round2(data.amountPaid - data.totalAmount)) : 0;

  const text = [
    `Hi ${data.buyerName},`,
    '',
    'Your payment is approved. These are your raffle ticket numbers:',
    '',
    numbers,
    '',
    `Reference: ${data.reference}`,
    `Raffle tickets: ${data.quantity}`,
    `Paid: ${peso(data.amountPaid)}`,
    ...(data.drawAt ? [`Draw: ${data.drawAt}`] : []),
    ...(change > 0 ? ['', `Ask ACEL staff for your change of ${peso(change)}.`] : []),
    ...(pictureNote(data) ? ['', pictureNote(data)] : []),
    '',
    'Keep this email. It shows these numbers are yours.',
    ...(data.statusUrl ? ['', `Check your order: ${data.statusUrl}`] : []),
    '',
    `Questions? Email ${data.contactEmail}.`,
  ].join('\n');

  const html = layout(
    'Your raffle tickets are approved',
    data.raffleTitle,
    [
      `<p style="margin:0;font-size:14px;">Hi ${escapeHtml(data.buyerName)},</p>`,
      para('Your payment is approved. These are your raffle ticket numbers:'),
      `<p style="margin:12px 0 0;font-size:22px;font-weight:700;letter-spacing:0.5px;">${escapeHtml(numbers)}</p>`,
      '<table style="width:100%;font-size:14px;border-collapse:collapse;margin-top:12px;">',
      row('Reference', data.reference),
      row('Raffle tickets', String(data.quantity)),
      row('Paid', peso(data.amountPaid)),
      ...(data.drawAt ? [row('Draw', data.drawAt)] : []),
      '</table>',
      ...(change > 0 ? [para(`Ask ACEL staff for your change of ${peso(change)}.`, 'font-weight:600;')] : []),
      ...(pictureNote(data) ? [para(pictureNote(data))] : []),
      para('Keep this email. It shows these numbers are yours.'),
      ...(data.statusUrl ? [button('Check your order', data.statusUrl)] : []),
      para(`Questions? Email ${data.contactEmail}.`, 'font-size:13px;'),
    ].join(''),
  );

  return { subject: `Raffle tickets approved: ${data.reference}`, text, html };
}

export function buildRejectionEmail(data: RejectionEmailData): BuiltEmail {
  const text = [
    `Hi ${data.buyerName},`,
    '',
    'We could not approve your raffle ticket order.',
    '',
    `Reference: ${data.reference}`,
    ...(data.reason ? [`Reason: ${data.reason}`] : []),
    '',
    'No raffle ticket numbers were given for this order.',
    `If you think this is a mistake, email ${data.contactEmail} with your reference.`,
  ].join('\n');

  const html = layout(
    'Your order was not approved',
    data.raffleTitle,
    [
      `<p style="margin:0;font-size:14px;">Hi ${escapeHtml(data.buyerName)},</p>`,
      para('We could not approve your raffle ticket order.'),
      '<table style="width:100%;font-size:14px;border-collapse:collapse;margin-top:12px;">',
      row('Reference', data.reference),
      ...(data.reason ? [row('Reason', data.reason)] : []),
      '</table>',
      para('No raffle ticket numbers were given for this order.'),
      para(`If you think this is a mistake, email ${data.contactEmail} with your reference.`, 'font-size:13px;'),
    ].join(''),
  );

  return { subject: `Raffle ticket order not approved: ${data.reference}`, text, html };
}
