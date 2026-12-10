import { TICKET_CAPACITY, TICKET_MAX, TICKET_MIN } from './constants';

export function isValidTicketNumber(value: number): boolean {
  return Number.isInteger(value) && value >= TICKET_MIN && value <= TICKET_MAX;
}

/** Every valid ticket number, ascending. */
export function allTicketNumbers(): number[] {
  return Array.from({ length: TICKET_CAPACITY }, (_, index) => TICKET_MIN + index);
}

/** Numbers that are not assigned yet, ascending. */
export function availableNumbers(assigned: Iterable<number>): number[] {
  const taken = new Set(assigned);
  return allTicketNumbers().filter((value) => !taken.has(value));
}

/**
 * Allocation policy: the lowest available numbers in ascending order.
 * The database does the real allocation; this mirrors it for previews and tests.
 */
export function pickTicketNumbers(assigned: Iterable<number>, quantity: number): number[] {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new Error('Quantity must be a positive whole number.');
  }
  const free = availableNumbers(assigned);
  if (quantity > free.length) {
    throw new Error('Not enough tickets remain.');
  }
  return free.slice(0, quantity);
}

export interface InventorySummary {
  capacity: number;
  sold: number;
  reserved: number;
  available: number;
}

/** available + reserved + sold must always equal the 125-ticket capacity. */
export function reconcileInventory(soldTicketNumbers: Iterable<number>, reservedQuantity: number): InventorySummary {
  const sold = new Set(soldTicketNumbers).size;
  const reserved = Math.max(0, Math.trunc(reservedQuantity));
  const available = TICKET_CAPACITY - sold - reserved;
  if (available < 0) {
    throw new Error('Inventory is overbooked.');
  }
  return { capacity: TICKET_CAPACITY, sold, reserved, available };
}

/** Formats ticket numbers as compact ranges, for example "751-753, 760". */
export function formatTicketRanges(numbers: Iterable<number>): string {
  const sorted = Array.from(new Set(numbers)).sort((a, b) => a - b);
  const parts: string[] = [];
  let start: number | null = null;
  let previous: number | null = null;
  for (const value of sorted) {
    if (start === null) {
      start = value;
    } else if (previous !== null && value !== previous + 1) {
      parts.push(start === previous ? String(start) : `${start}-${previous}`);
      start = value;
    }
    previous = value;
  }
  if (start !== null && previous !== null) parts.push(start === previous ? String(start) : `${start}-${previous}`);
  return parts.join(', ');
}

/** Parses a typed ticket quantity. Returns null unless it is a whole number from 1 to 999. */
export function parseQuantity(value: string): number | null {
  if (!/^\d{1,3}$/.test(value.trim())) return null;
  const parsed = Number(value);
  return parsed >= 1 ? parsed : null;
}
