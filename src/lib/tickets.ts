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
