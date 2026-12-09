import { describe, expect, it } from 'vitest';
import { createPurchaseSchema, EMAIL_PATTERN, GCASH_REFERENCE_PATTERN, normalizePurchasePayload } from './validation';

const valid = {
  email: 'juan@example.com',
  fullName: 'Juan Dela Cruz',
  section: 'Section 1-1' as const,
  quantity: 2,
  gcashReference: '1234567890',
  paymentConfirmed: true,
};

describe('purchase form validation', () => {
  it('accepts a complete purchase', () => {
    expect(createPurchaseSchema(125).safeParse(valid).success).toBe(true);
  });

  it('rejects a missing email', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, email: '' }).success).toBe(false);
  });

  it('rejects an invalid email', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, email: 'juan@' }).success).toBe(false);
  });

  it('rejects a missing full name', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, fullName: '   ' }).success).toBe(false);
  });

  it('only accepts the four sections', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, section: 'Section 4-1' }).success).toBe(false);
    expect(createPurchaseSchema(125).safeParse({ ...valid, section: 'Section 2-1' }).success).toBe(true);
  });

  it('requires a whole positive quantity', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, quantity: 0 }).success).toBe(false);
    expect(createPurchaseSchema(125).safeParse({ ...valid, quantity: 1.5 }).success).toBe(false);
    expect(createPurchaseSchema(125).safeParse({ ...valid, quantity: -3 }).success).toBe(false);
  });

  it('rejects a quantity above the available capacity', () => {
    const result = createPurchaseSchema(4).safeParse({ ...valid, quantity: 5 });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('Only 4 tickets');
    }
    expect(createPurchaseSchema(4).safeParse({ ...valid, quantity: 4 }).success).toBe(true);
  });

  it('rejects any request when nothing is available', () => {
    expect(createPurchaseSchema(0).safeParse({ ...valid, quantity: 1 }).success).toBe(false);
  });

  it('requires the payment confirmation checkbox', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, paymentConfirmed: false }).success).toBe(false);
  });

  it('accepts an empty optional GCash reference but rejects unsafe characters', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, gcashReference: '' }).success).toBe(true);
    expect(createPurchaseSchema(125).safeParse({ ...valid, gcashReference: '<script>' }).success).toBe(false);
  });

  it('keeps the program fixed at BSCpE and normalizes the payload', () => {
    const payload = normalizePurchasePayload({
      email: '  JUAN@Example.com ',
      fullName: ' Juan Dela Cruz ',
      section: 'Section 1-1',
      quantity: 2,
      gcashReference: ' abc-123 ',
      paymentConfirmed: true,
    });
    expect(payload.program).toBe('BSCpE');
    expect(payload.email).toBe('juan@example.com');
    expect(payload.fullName).toBe('Juan Dela Cruz');
    expect(payload.gcashReference).toBe('ABC-123');
  });

  it('uses a strict email pattern and GCash reference pattern', () => {
    expect(EMAIL_PATTERN.test('a b@example.com')).toBe(false);
    expect(GCASH_REFERENCE_PATTERN.test('1234567890')).toBe(true);
    expect(GCASH_REFERENCE_PATTERN.test('12')).toBe(false);
  });
});
