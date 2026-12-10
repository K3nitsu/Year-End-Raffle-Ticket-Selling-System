import { describe, expect, it } from 'vitest';
import { buildApprovalEmail, buildReceivedEmail, buildRejectionEmail, statusLink } from '../../supabase/functions/_shared/emails';

const data = {
  buyerName: 'Juan Dela Cruz',
  reference: 'YR-ABC123',
  quantity: 3,
  ticketNumbers: [751, 752, 753],
  amountPaid: 150,
  raffleTitle: 'MPC Year-End Convocation 2026',
  contactEmail: 'raffle@example.com',
};

describe('approval email', () => {
  it('lists every assigned ticket number', () => {
    const email = buildApprovalEmail(data);
    expect(email.text).toContain('751, 752, 753');
    expect(email.html).toContain('751, 752, 753');
    expect(email.subject).toBe('Raffle tickets approved: YR-ABC123');
  });

  it('includes the buyer, reference, section, quantity and amount', () => {
    const email = buildApprovalEmail(data);
    expect(email.text).toContain('Juan Dela Cruz');
    expect(email.text).toContain('YR-ABC123');
    expect(email.text).not.toContain('Section:');
    expect(email.text).not.toContain('Program:');
    expect(email.text).toContain('PHP 150.00');
  });

  it('refuses to build an email when the numbers do not match the quantity', () => {
    expect(() => buildApprovalEmail({ ...data, quantity: 4 })).toThrow(/does not match/);
  });

  it('escapes buyer input in the HTML part', () => {
    const email = buildApprovalEmail({ ...data, buyerName: '<b>Juan</b>' });
    expect(email.html).not.toContain('<b>Juan</b>');
    expect(email.html).toContain('&lt;b&gt;Juan&lt;/b&gt;');
  });

  it('does not contain any secret or proof URL', () => {
    const email = buildApprovalEmail(data);
    expect(email.text.toLowerCase()).not.toContain('brevo');
    expect(email.text).not.toContain('/storage/');
  });
});

describe('rejection email', () => {
  it('includes the reference and the reason', () => {
    const email = buildRejectionEmail({
      buyerName: 'Ana',
      reference: 'YR-XYZ',
      reason: 'Payment not found in our GCash records.',
      raffleTitle: 'MPC Year-End Convocation 2026',
      contactEmail: 'raffle@example.com',
    });
    expect(email.text).toContain('YR-XYZ');
    expect(email.text).toContain('Payment not found');
    expect(email.text).toContain('raffle@example.com');
  });

  it('does not promise an automatic refund', () => {
    const email = buildRejectionEmail({
      buyerName: 'Ana',
      reference: 'YR-XYZ',
      raffleTitle: 'MPC Year-End Convocation 2026',
      contactEmail: 'raffle@example.com',
    });
    expect(email.text.toLowerCase()).not.toContain('refund has been processed');
    expect(email.text).toContain('No raffle ticket numbers were given');
  });
});

describe('order received email', () => {
  const base = {
    buyerName: 'Juan',
    reference: 'YR-ABC1234567',
    quantity: 2,
    totalAmount: 40,
    raffleTitle: 'MPC Year-End Convocation 2026',
    statusUrl: statusLink('https://example.com/', 'YR-ABC1234567'),
    contactEmail: 'raffle@example.com',
  };

  it('says it is not approved yet and links to the status page with the reference', () => {
    const email = buildReceivedEmail({ ...base, amountPaid: 40 });
    expect(email.subject).toBe('Raffle ticket order received: YR-ABC1234567');
    expect(email.text).toContain('not approved yet');
    expect(email.text).toContain('https://example.com/status?ref=YR-ABC1234567');
    expect(email.text).not.toContain('Balance');
  });

  it('shows the balance and the deadline when the buyer paid too little', () => {
    const email = buildReceivedEmail({ ...base, amountPaid: 20, topUpDueAt: 'December 10, 2026, 5:00 PM' });
    expect(email.text).toContain('Balance: PHP 20.00');
    expect(email.text).toContain('before December 10, 2026, 5:00 PM');
    expect(email.text).toContain('invalid');
  });

  it('tells the buyer to get change when they paid too much', () => {
    const email = buildReceivedEmail({ ...base, amountPaid: 50 });
    expect(email.text).toContain('change');
    expect(email.text).toContain('PHP 10.00');
  });

  it('escapes buyer input in the HTML part', () => {
    const email = buildReceivedEmail({ ...base, amountPaid: 40, buyerName: '<script>x</script>' });
    expect(email.html).not.toContain('<script>');
  });
});

describe('approval email ticket pictures', () => {
  it('says nothing about pictures when none are attached', () => {
    expect(buildApprovalEmail(data).text).not.toContain('attached');
  });
  it('says every ticket is attached', () => {
    const email = buildApprovalEmail({ ...data, ticketPictures: 3 });
    expect(email.text).toContain('one for each number');
    expect(email.html).toContain('one for each number');
  });
  it('says only the first pictures are attached when there are more tickets', () => {
    const email = buildApprovalEmail({ ...data, ticketPictures: 2 });
    expect(email.text).toContain('Pictures of your first 2 raffle tickets are attached');
  });
});
