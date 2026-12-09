import { describe, expect, it } from 'vitest';
import { detectImageType, safeProofPath, validateProofFile } from './files';

describe('payment screenshot checks', () => {
  it('detects real JPEG, PNG and WebP headers', () => {
    expect(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(
      detectImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
    ).toBe('image/webp');
  });

  it('rejects a renamed HTML or SVG file', () => {
    expect(detectImageType(new TextEncoder().encode('<html><script>alert(1)</script>'))).toBeNull();
    expect(detectImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(detectImageType(new Uint8Array([]))).toBeNull();
  });

  it('rejects other types and oversized files', () => {
    expect(validateProofFile({ name: 'a.gif', size: 10, type: 'image/gif' })).not.toBeNull();
    expect(validateProofFile({ name: 'a.png', size: 6 * 1024 * 1024, type: 'image/png' })).not.toBeNull();
    expect(validateProofFile({ name: 'a.png', size: 10, type: 'image/png' })).toBeNull();
  });

  it('builds a storage path that matches the database rule', () => {
    const path = safeProofPath({ name: '../../evil.png', size: 10, type: 'image/png' }, 'abc-123/../x');
    expect(path).toMatch(/^[0-9]{4}-[0-9]{2}\/[A-Za-z0-9-]{1,64}\.(jpg|jpeg|png|webp)$/);
  });
});
