import { describe, expect, it } from 'vitest';
import { PURCHASE_EXPORT_COLUMNS, purchaseSearchFilter, toCsv } from './csv';
import type { Purchase } from '../../types';

const purchase: Purchase = {
  id: 'internal-id',
  purchase_reference: 'YR-ABCDEF1234',
  buyer_email: 'juan@example.com',
  buyer_full_name: 'Dela Cruz, Juan',
  program: 'BSCpE',
  section: 'Section 1-1',
  quantity: 2,
  unit_price: 50,
  total_amount: 100,
  gcash_reference: '1234567890',
  status: 'APPROVED',
  payment_proof_path: '2026-12/secret-proof.png',
  rejection_reason: null,
  reviewed_by: 'staff-id',
  reviewed_at: '2026-12-09T10:00:00Z',
  reservation_expires_at: null,
  created_at: '2026-12-09T09:00:00Z',
  updated_at: '2026-12-09T10:00:00Z',
};

describe('purchase CSV export', () => {
  it('writes a header row and escapes commas', () => {
    const csv = toCsv([purchase], PURCHASE_EXPORT_COLUMNS);
    const [header, row] = csv.split('\r\n');
    expect(header.startsWith('Reference,Buyer name')).toBe(true);
    expect(row).toContain('"Dela Cruz, Juan"');
  });

  it('never includes the payment proof path or internal ids', () => {
    const csv = toCsv([purchase], PURCHASE_EXPORT_COLUMNS);
    expect(csv).not.toContain('secret-proof.png');
    expect(csv).not.toContain('internal-id');
  });

  it('keeps assigned status and reference in the export', () => {
    const csv = toCsv([purchase], PURCHASE_EXPORT_COLUMNS);
    expect(csv).toContain('YR-ABCDEF1234');
    expect(csv).toContain('APPROVED');
  });

  it('lists the assigned ticket numbers as ranges', () => {
    const csv = toCsv(
      [{ ...purchase, raffle_tickets: [{ ticket_number: 752 }, { ticket_number: 751 }] }],
      PURCHASE_EXPORT_COLUMNS,
    );
    expect(csv.split('\r\n')[0]).toContain('Ticket numbers');
    expect(csv).toContain('751-752');
  });

  it('neutralises spreadsheet formulas in buyer text', () => {
    const csv = toCsv([{ ...purchase, buyer_full_name: '=HYPERLINK("http://x")' }], PURCHASE_EXPORT_COLUMNS);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });

  it('builds a safe search filter', () => {
    expect(purchaseSearchFilter('   ')).toBeNull();
    expect(purchaseSearchFilter('ju,an()')).toContain('buyer_full_name.ilike.%juan%');
  });
});
