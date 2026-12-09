import type { PaymentMethod } from './gcashReference';
import type { RaffleSettings } from '../types';

export type { PaymentMethod };

export interface PaymentAccount {
  method: PaymentMethod;
  /** Short name shown on buttons: "GCash" or "Maya". */
  label: string;
  /** What the account number is called on that app. */
  numberLabel: string;
  number: string;
  accountName: string;
  qrPath: string | null;
  /** What the app calls its reference on the receipt. */
  referenceLabel: string;
}

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  GCASH: 'GCash',
  MAYA: 'Maya',
};

export const REFERENCE_LABELS: Record<PaymentMethod, string> = {
  GCASH: 'Ref No.',
  MAYA: 'Reference ID',
};

export function methodLabel(method: string | null | undefined): string {
  return METHOD_LABELS[(method as PaymentMethod) ?? 'GCASH'] ?? 'GCash';
}

/**
 * The apps a buyer can pay with. There is one receiving account (the GCash
 * number and QR); the QR is a QR Ph code, so Maya users can pay it too. The
 * buyer picks the app they used so the right receipt format is read.
 */
export function paymentAccounts(settings: RaffleSettings | null | undefined): PaymentAccount[] {
  if (!settings || !settings.gcash_number?.trim()) return [];
  const shared = {
    numberLabel: 'GCash number',
    number: settings.gcash_number,
    accountName: settings.gcash_account_name,
    qrPath: settings.gcash_qr_path,
  };
  return [
    { method: 'GCASH', label: METHOD_LABELS.GCASH, referenceLabel: REFERENCE_LABELS.GCASH, ...shared },
    { method: 'MAYA', label: METHOD_LABELS.MAYA, referenceLabel: REFERENCE_LABELS.MAYA, ...shared },
  ];
}
