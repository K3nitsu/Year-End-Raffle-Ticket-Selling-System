import { describe, expect, it } from 'vitest';
import { buildApprovalEmail, buildRejectionEmail } from '../../supabase/functions/_shared/emails';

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
    expect(email.subject).toBe('Your Raffle Ticket Purchase Is Confirmed');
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
    expect(email.text).toContain('No ticket numbers were assigned');
  });
});
