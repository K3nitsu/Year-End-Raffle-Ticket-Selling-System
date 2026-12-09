import { describe, expect, it } from 'vitest';
import { computeTotal, formatPeso } from './pricing';

describe('pricing', () => {
  it('computes the total from the configured unit price', () => {
    expect(computeTotal(50, 3)).toBe(150);
    expect(computeTotal(49.995, 2)).toBe(99.99);
  });

  it('rejects invalid input', () => {
    expect(() => computeTotal(-1, 2)).toThrow();
    expect(() => computeTotal(50, 0)).toThrow();
  });

  it('formats pesos for the UI', () => {
    expect(formatPeso(150)).toMatch(/150\.00/);
    expect(formatPeso(null)).toBe('Not set');
  });
});
