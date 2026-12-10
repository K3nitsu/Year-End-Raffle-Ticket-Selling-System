import { describe, expect, it } from 'vitest';
import {
  allTicketNumbers,
  availableNumbers,
  formatTicketRanges,
  padTicketNumber,
  parseTicketNumbers,
  isValidTicketNumber,
  parseQuantity,
  pickTicketNumbers,
  reconcileInventory,
} from './tickets';

describe('ticket inventory', () => {
  it('has exactly 125 valid numbers from 751 to 875', () => {
    const numbers = allTicketNumbers();
    expect(numbers).toHaveLength(125);
    expect(numbers[0]).toBe(751);
    expect(numbers[124]).toBe(875);
  });

  it('rejects numbers outside 751-875', () => {
    expect(isValidTicketNumber(750)).toBe(false);
    expect(isValidTicketNumber(876)).toBe(false);
    expect(isValidTicketNumber(751)).toBe(true);
    expect(isValidTicketNumber(875)).toBe(true);
    expect(isValidTicketNumber(751.5)).toBe(false);
  });

  it('allocates the lowest available numbers in ascending order', () => {
    expect(pickTicketNumbers([], 3)).toEqual([751, 752, 753]);
    expect(pickTicketNumbers([751, 752], 2)).toEqual([753, 754]);
    expect(pickTicketNumbers([751, 753], 2)).toEqual([752, 754]);
  });

  it('allocates exactly the requested quantity with no duplicates', () => {
    const assigned = pickTicketNumbers([755], 10);
    expect(assigned).toHaveLength(10);
    expect(new Set(assigned).size).toBe(10);
  });

  it('fails instead of allocating beyond the capacity', () => {
    expect(() => pickTicketNumbers([], 126)).toThrow('Not enough tickets remain');
    expect(pickTicketNumbers([], 125)).toHaveLength(125);
  });

  it('rejects a non-positive quantity', () => {
    expect(() => pickTicketNumbers([], 0)).toThrow();
    expect(() => pickTicketNumbers([], 1.2)).toThrow();
  });

  it('lists the free numbers and never repeats an assigned number', () => {
    const free = availableNumbers([751, 875]);
    expect(free).toHaveLength(123);
    expect(free).not.toContain(751);
    expect(free).not.toContain(875);
  });

  it('reconciles capacity as available + reserved + sold', () => {
    const summary = reconcileInventory([751, 752, 753], 4);
    expect(summary).toEqual({ capacity: 125, sold: 3, reserved: 4, available: 118 });
  });

  it('detects an overbooked inventory', () => {
    expect(() => reconcileInventory([], 126)).toThrow('overbooked');
  });

  it('formats ticket numbers as compact ranges', () => {
    expect(formatTicketRanges([])).toBe('');
    expect(formatTicketRanges([751])).toBe('751');
    expect(formatTicketRanges([753, 751, 752, 760, 762, 761, 770])).toBe('751-753, 760-762, 770');
    expect(formatTicketRanges([751, 751, 752])).toBe('751-752');
  });
});

describe('parseQuantity', () => {
  it('accepts whole numbers of 1 or more', () => {
    expect(parseQuantity('3')).toBe(3);
    expect(parseQuantity(' 12 ')).toBe(12);
    expect(parseQuantity('125')).toBe(125);
  });

  it('rejects empty, zero, decimals, negatives and text', () => {
    expect(parseQuantity('')).toBeNull();
    expect(parseQuantity('0')).toBeNull();
    expect(parseQuantity('1.5')).toBeNull();
    expect(parseQuantity('-2')).toBeNull();
    expect(parseQuantity('abc')).toBeNull();
    expect(parseQuantity('1000')).toBeNull();
  });
});

describe('parseTicketNumbers', () => {
  it('reads single numbers, ranges and leading zeros', () => {
    expect(parseTicketNumbers('0751-0753, 760 0762').numbers).toEqual([751, 752, 753, 760, 762]);
  });
  it('drops duplicates and sorts', () => {
    expect(parseTicketNumbers('760, 751, 760').numbers).toEqual([751, 760]);
  });
  it('rejects numbers outside the range', () => {
    expect(parseTicketNumbers('750').error).toMatch(/outside/);
    expect(parseTicketNumbers('870-880').error).toMatch(/outside/);
  });
  it('rejects backwards ranges and words', () => {
    expect(parseTicketNumbers('760-751').error).toMatch(/backwards/);
    expect(parseTicketNumbers('abc').error).toMatch(/not a ticket number/);
  });
  it('is empty for blank input', () => {
    expect(parseTicketNumbers('  ')).toEqual({ numbers: [], error: null });
  });
  it('pads to four digits like the paper stubs', () => {
    expect(padTicketNumber(751)).toBe('0751');
  });
});
