import { describe, expect, it } from 'vitest';
import { detectOtherPaymentApp } from './acceptedApps';

describe('detectOtherPaymentApp', () => {
  it('passes GCash and Maya receipts', () => {
    expect(detectOtherPaymentApp('GCash\nSent via GCash\nAmount 20.00\nRef No. 1234 567 890123')).toBeNull();
    expect(detectOtherPaymentApp('maya\nPayment successful\nReference ID 1A2B 3C4D 5E6F')).toBeNull();
    expect(detectOtherPaymentApp('')).toBeNull();
  });

  it('flags receipts from other apps', () => {
    expect(detectOtherPaymentApp('GoTyme Bank\nTransfer successful')).toBe('GoTyme');
    expect(detectOtherPaymentApp('ShopeePay\nPaid to QR Ph merchant')).toBe('ShopeePay');
    expect(detectOtherPaymentApp('BPI\nInstaPay transfer to GCash')).toBe('BPI');
    expect(detectOtherPaymentApp('UnionBank Online\nReference No. 1234')).toBe('UnionBank');
  });

  it('does not match parts of other words', () => {
    expect(detectOtherPaymentApp('bdox bpix landbanks')).toBeNull();
  });
});
