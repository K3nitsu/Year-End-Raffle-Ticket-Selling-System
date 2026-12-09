import type { Purchase } from '../../types';
import { formatTicketRanges } from '../../lib/tickets';
import { methodLabel } from '../../lib/paymentMethods';

/** A purchase row with its assigned tickets embedded (select '*, raffle_tickets(ticket_number)'). */
export type PurchaseWithTickets = Purchase & { raffle_tickets?: Array<{ ticket_number: number }> | null };

export interface CsvColumn<T> {
  key: keyof T | string;
  label: string;
  value: (row: T) => string | number | null | undefined;
}

function escapeCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  // Spreadsheet formula injection: buyer-supplied text such as "=HYPERLINK(...)"
  // must not run as a formula when the export is opened in Excel or Sheets.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const header = columns.map((column) => escapeCell(column.label)).join(',');
  const body = rows.map((row) => columns.map((column) => escapeCell(column.value(row))).join(','));
  return [header, ...body].join('\r\n');
}

/** Safe export columns: no payment proof path, no internal ids, no secrets. */
export const PURCHASE_EXPORT_COLUMNS: CsvColumn<PurchaseWithTickets>[] = [
  { key: 'purchase_reference', label: 'Reference', value: (row) => row.purchase_reference },
  { key: 'buyer_full_name', label: 'Buyer name', value: (row) => row.buyer_full_name },
  { key: 'buyer_email', label: 'Email', value: (row) => row.buyer_email },
  { key: 'quantity', label: 'Quantity', value: (row) => row.quantity },
  { key: 'total_amount', label: 'Amount', value: (row) => row.total_amount },
  { key: 'payment_method', label: 'Paid with', value: (row) => methodLabel(row.payment_method) },
  { key: 'gcash_reference', label: 'Payment reference', value: (row) => row.gcash_reference },
  { key: 'receipt_amount', label: 'Amount on receipt', value: (row) => row.receipt_amount ?? '' },
  { key: 'amount_paid', label: 'Paid in total', value: (row) => row.amount_paid ?? '' },
  { key: 'status', label: 'Status', value: (row) => row.status },
  {
    key: 'ticket_numbers',
    label: 'Ticket numbers',
    value: (row) => formatTicketRanges((row.raffle_tickets ?? []).map((ticket) => ticket.ticket_number)),
  },
  { key: 'created_at', label: 'Submitted (UTC)', value: (row) => row.created_at },
  { key: 'reviewed_at', label: 'Reviewed (UTC)', value: (row) => row.reviewed_at },
  { key: 'rejection_reason', label: 'Rejection reason', value: (row) => row.rejection_reason },
];

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking immediately can cancel the download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Strips characters that would break a PostgREST or() filter. */
export function cleanSearchTerm(value: string): string {
  return value.trim().replace(/[,()%*\\]/g, '');
}

/** The or() filter used by both the purchase list and the CSV export. */
export function purchaseSearchFilter(term: string): string | null {
  const clean = cleanSearchTerm(term);
  if (!clean) return null;
  return [
    `buyer_full_name.ilike.%${clean}%`,
    `buyer_email.ilike.%${clean}%`,
    `purchase_reference.ilike.%${clean}%`,
    `gcash_reference.ilike.%${clean}%`,
  ].join(',');
}
