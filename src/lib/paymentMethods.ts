import type { PaymentMethod } from './gcashReference';
import type { RaffleSettings } from '../types';

export type { PaymentMethod };

export interface PaymentAccount {
  method: PaymentMethod;
  /** Short name shown on buttons: "GCash", "Maya", "Bank transfer". */
  label: string;
  /** What the account number is called on that app. */
  numberLabel: string;
  number: string;
  accountName: string;
  bankName: string | null;
  qrPath: string | null;
  /** What the app calls its reference on the receipt. */
  referenceLabel: string;
}

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  GCASH: 'GCash',
  MAYA: 'Maya',
  BANK: 'Bank transfer',
};

export const REFERENCE_LABELS: Record<PaymentMethod, string> = {
  GCASH: 'Ref No.',
  MAYA: 'Reference ID',
  BANK: 'reference number',
};

export function methodLabel(method: string | null | undefined): string {
  return METHOD_LABELS[(method as PaymentMethod) ?? 'GCASH'] ?? 'GCash';
}

/** The payment accounts the organizers set up, in display order. */
export function paymentAccounts(settings: RaffleSettings | null | undefined): PaymentAccount[] {
  if (!settings) return [];
  const accounts: PaymentAccount[] = [];
  if (settings.gcash_number?.trim()) {
    accounts.push({
      method: 'GCASH',
      label: METHOD_LABELS.GCASH,
      numberLabel: 'GCash number',
      number: settings.gcash_number,
      accountName: settings.gcash_account_name,
      bankName: null,
      qrPath: settings.gcash_qr_path,
      referenceLabel: REFERENCE_LABELS.GCASH,
    });
  }
  if (settings.maya_number?.trim()) {
    accounts.push({
      method: 'MAYA',
      label: METHOD_LABELS.MAYA,
      numberLabel: 'Maya number',
      number: settings.maya_number,
      accountName: settings.maya_account_name ?? '',
      bankName: null,
      qrPath: settings.maya_qr_path ?? null,
      referenceLabel: REFERENCE_LABELS.MAYA,
    });
  }
  if (settings.bank_account_number?.trim()) {
    accounts.push({
      method: 'BANK',
      label: METHOD_LABELS.BANK,
      numberLabel: 'Account number',
      number: settings.bank_account_number,
      accountName: settings.bank_account_name ?? '',
      bankName: settings.bank_name?.trim() || null,
      qrPath: settings.bank_qr_path ?? null,
      referenceLabel: REFERENCE_LABELS.BANK,
    });
  }
  return accounts;
}
