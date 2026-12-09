import { describe, expect, it } from 'vitest';
import { createPurchaseSchema, EMAIL_PATTERN, GCASH_REFERENCE_PATTERN, normalizePurchasePayload } from './validation';

const valid = {
  email: 'juan@example.com',
  fullName: 'Juan Dela Cruz',
  quantity: 2,
  gcashReference: '4756',
  paymentConfirmed: true,
  termsAccepted: true,
};

describe('purchase form validation', () => {
  it('accepts a complete purchase', () => {
    expect(createPurchaseSchema(125).safeParse(valid).success).toBe(true);
  });

  it('requires agreeing to the terms', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, termsAccepted: false }).success).toBe(false);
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

  it('does not ask for a program or section', () => {
    expect(createPurchaseSchema(125).safeParse(valid).success).toBe(true);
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

  it('requires exactly the last 4 digits of the GCash reference', () => {
    expect(createPurchaseSchema(125).safeParse({ ...valid, gcashReference: '' }).success).toBe(false);
    expect(createPurchaseSchema(125).safeParse({ ...valid, gcashReference: '123' }).success).toBe(false);
    expect(createPurchaseSchema(125).safeParse({ ...valid, gcashReference: '12345' }).success).toBe(false);
    expect(createPurchaseSchema(125).safeParse({ ...valid, gcashReference: '12a4' }).success).toBe(false);
    expect(createPurchaseSchema(125).safeParse({ ...valid, gcashReference: ' 0475 ' }).success).toBe(true);
  });

  it('normalizes the payload without a program or section', () => {
    const payload = normalizePurchasePayload({
      email: '  JUAN@Example.com ',
      fullName: ' Juan Dela Cruz ',
      quantity: 2,
      gcashReference: ' 0475 ',
      paymentConfirmed: true,
      termsAccepted: true,
    });
    expect(payload).not.toHaveProperty('program');
    expect(payload).not.toHaveProperty('section');
    expect(payload.email).toBe('juan@example.com');
    expect(payload.fullName).toBe('Juan Dela Cruz');
    expect(payload.gcashReference).toBe('0475');
  });

  it('uses a strict email pattern and GCash reference pattern', () => {
    expect(EMAIL_PATTERN.test('a b@example.com')).toBe(false);
    expect(GCASH_REFERENCE_PATTERN.test('4756')).toBe(true);
    expect(GCASH_REFERENCE_PATTERN.test('1234567890')).toBe(false);
    expect(GCASH_REFERENCE_PATTERN.test('12')).toBe(false);
  });
});
