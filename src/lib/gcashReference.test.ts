import { describe, expect, it } from 'vitest';
import { extractGcashReference, formatGcashReference } from './gcashReference';

describe('GCash reference from OCR text', () => {
  it('reads the number after "Ref No." with GCash grouping', () => {
    const text = 'Sent via GCash\nAmount 40.00\nTotal Amount Sent  P40.00\nRef No. 6028 871 884223   Dec 10, 2026 12:41 AM';
    expect(extractGcashReference(text)).toBe('6028871884223');
  });

  it('reads the number on the line after the label', () => {
    expect(extractGcashReference('Reference No.\n1029 384 756123\nDec 10, 2026')).toBe('1029384756123');
  });

  it('fixes common OCR letter mix-ups inside the number', () => {
    expect(extractGcashReference('Ref No. 6O28 871 88422B')).toBe('6028871884228');
    expect(extractGcashReference('Ref. No: l029384756123')).toBe('1029384756123');
  });

  it('accepts a continuous number and older 10-digit references', () => {
    expect(extractGcashReference('Ref No.6028871884223')).toBe('6028871884223');
    expect(extractGcashReference('Ref No. 1029384756')).toBe('1029384756');
  });

  it('falls back to the 4-3-6 grouping when the label is unreadable', () => {
    expect(extractGcashReference('R3f N0 :\n6028 871 884223 Dec 10')).toBe('6028871884223');
  });

  it('returns null when the number is cropped, missing or too short', () => {
    expect(extractGcashReference('Sent via GCash\nAmount 40.00\nTotal 40.00')).toBeNull();
    expect(extractGcashReference('Ref No. 6028 871')).toBeNull();
    expect(extractGcashReference('Ref No.')).toBeNull();
    expect(extractGcashReference('')).toBeNull();
  });

  it('does not mistake a phone number or amount for the reference', () => {
    expect(extractGcashReference('To +63 917 123 4567\nAmount 1,000.00')).toBeNull();
  });

  it('formats a 13-digit reference for display', () => {
    expect(formatGcashReference('6028871884223')).toBe('6028 871 884223');
    expect(formatGcashReference('1029384756')).toBe('1029384756');
  });
});

import { extractGcashAmount } from './gcashReference';

describe('GCash amount from OCR text', () => {
  it('reads the Amount line, or Total Amount Sent', () => {
    expect(extractGcashAmount('Amount 60.00\nTotal Amount Sent £60.00\nRef No. 6028 871 884223')).toBe(60);
    expect(extractGcashAmount('Amount 20.00\nSend Money Fee 0.00\nTotal Amount Sent ₱ 20.00')).toBe(20);
    expect(extractGcashAmount('Sent via GCash\nTotal Amount Sent ₱ 60.00')).toBe(60);
  });

  it('falls back to the Amount line and handles thousands and OCR slips', () => {
    expect(extractGcashAmount('Amount PHP 1,000.00')).toBe(1000);
    expect(extractGcashAmount('Amount 6O.00')).toBe(60);
    expect(extractGcashAmount('Total Amount Sent\nP140.00')).toBe(140);
  });

  it('ignores phone numbers and dates without centavos', () => {
    expect(extractGcashAmount('To +63 917 123 4567\nDec 10, 2026 12:41 AM')).toBeNull();
    expect(extractGcashAmount('')).toBeNull();
  });
});
