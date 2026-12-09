import type { Purchase } from '../../types';

export interface CsvColumn<T> {
  key: keyof T | string;
  label: string;
  value: (row: T) => string | number | null | undefined;
}

function escapeCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const header = columns.map((column) => escapeCell(column.label)).join(',');
  const body = rows.map((row) => columns.map((column) => escapeCell(column.value(row))).join(','));
  return [header, ...body].join('\r\n');
}

/** Safe export columns: no payment proof path, no internal ids, no secrets. */
export const PURCHASE_EXPORT_COLUMNS: CsvColumn<Purchase>[] = [
  { key: 'purchase_reference', label: 'Reference', value: (row) => row.purchase_reference },
  { key: 'buyer_full_name', label: 'Buyer name', value: (row) => row.buyer_full_name },
  { key: 'buyer_email', label: 'Email', value: (row) => row.buyer_email },
  { key: 'program', label: 'Program', value: (row) => row.program },
  { key: 'section', label: 'Section', value: (row) => row.section },
  { key: 'quantity', label: 'Quantity', value: (row) => row.quantity },
  { key: 'total_amount', label: 'Amount', value: (row) => row.total_amount },
  { key: 'gcash_reference', label: 'GCash reference', value: (row) => row.gcash_reference },
  { key: 'status', label: 'Status', value: (row) => row.status },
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
  link.click();
  URL.revokeObjectURL(url);
}
