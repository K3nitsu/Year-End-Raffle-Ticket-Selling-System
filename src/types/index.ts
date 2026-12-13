import type { PurchaseStatus, SalesStatus, StaffRole } from '../lib/constants';

export interface StaffProfile {
  id: string;
  email: string;
  full_name: string;
  role: StaffRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Purchase {
  id: string;
  purchase_reference: string;
  buyer_email: string;
  buyer_full_name: string;
  /** No longer collected; set only on purchases made before the raffle opened to everyone. */
  program: string | null;
  section: string | null;
  quantity: number;
  unit_price: number;
  total_amount: number;
  gcash_reference: string | null;
  /** Amount read from the receipt screenshot (OCR); null on older purchases. */
  receipt_amount?: number | null;
  payment_method?: string | null;
  /** Another bank or wallet app read on the receipt: staff check GCash by hand. */
  receipt_app?: string | null;
  amount_paid?: number | null;
  top_up_due_at?: string | null;
  unpaid_balance_banned_at?: string | null;
  status: PurchaseStatus;
  payment_proof_path: string;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  reservation_expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface RaffleSettings {
  id: number;
  raffle_title: string;
  raffle_description: string;
  terms_text: string;
  prize_details: string;
  draw_at: string | null;
  organizer_contact_email: string;
  gcash_number: string;
  gcash_account_name: string;
  payment_instructions: string;
  gcash_qr_path: string | null;
  maya_number?: string;
  maya_account_name?: string;
  maya_qr_path?: string | null;
  ticket_price: number;
  reservation_hours: number;
  sales_status: SalesStatus;
  send_rejection_emails: boolean;
  allow_viewer_proof_access: boolean;
  updated_at: string;
}

export interface Availability {
  capacity: number;
  sold: number;
  reserved: number;
  available: number;
  sales_status: SalesStatus;
  ticket_price: number;
  reservation_hours: number;
}

export interface DashboardStats {
  capacity: number;
  sold: number;
  reserved: number;
  available: number;
  pending: number;
  /** Pending purchases whose reservation already expired (older databases omit it). */
  pending_expired?: number;
  approved: number;
  rejected: number;
  total_submissions: number;
  /** Online approved + in-person money. */
  approved_sales: number;
  /** Split of the total (older databases omit these). */
  online_sales?: number;
  in_person_sales?: number;
  in_person_tickets?: number;
}

export interface InventorySummary {
  capacity: number;
  sold: number;
  reserved: number;
  available: number;
}

export interface InventoryRow {
  ticket_number: number;
  state: 'AVAILABLE' | 'SOLD';
  purchase_id: string | null;
  purchase_reference: string | null;
  assigned_at: string | null;
  /** Set when the number was sold in person instead of through an online purchase. */
  manual_sale_id?: string | null;
}

export interface ManualSale {
  id: string;
  quantity: number;
  buyer_name: string | null;
  note: string | null;
  created_by_email: string | null;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
  /** Older databases omit these. */
  total_amount?: number | null;
  raffle_tickets?: { ticket_number: number }[];
}

export interface ManualSaleResult {
  sale_id: string;
  quantity: number;
  ticket_numbers: number[];
  total_amount?: number;
  remaining_available: number;
}

export interface EmailOutboxRow {
  id: string;
  purchase_id: string;
  notification_type: 'RECEIVED' | 'APPROVAL' | 'REJECTION';
  recipient_email: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  attempt_count: number;
  provider_message_id: string | null;
  last_error_summary: string | null;
  created_at: string;
  sent_at: string | null;
}

export interface AuditLogRow {
  id: number;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface PurchaseStatusView {
  purchase_reference: string;
  buyer_full_name: string;
  program: string | null;
  section: string | null;
  quantity: number;
  total_amount: number;
  status: PurchaseStatus;
  ticket_numbers: number[];
  created_at: string;
  reviewed_at: string | null;
  rejection_reason: string | null;
  amount_paid?: number | null;
  balance_due?: number | null;
  change_due?: number | null;
  top_up_due_at?: string | null;
  payment_method?: string | null;
}

export interface PurchaseTopUp {
  id: string;
  purchase_id: string;
  payment_method: string;
  gcash_reference: string;
  payment_proof_path: string;
  amount: number;
  created_at: string;
}

export interface TopUpResult {
  purchase_reference: string;
  amount_paid: number;
  total_amount: number;
  balance_due: number;
  change_due: number;
  top_up_due_at: string | null;
}

export interface CreatePurchaseResult {
  duplicate: boolean;
  purchase_id?: string;
  purchase_reference: string;
  status: PurchaseStatus;
  status_token?: string;
  quantity?: number;
  total_amount?: number;
  reservation_expires_at?: string;
  amount_paid?: number;
  balance_due?: number;
  change_due?: number;
  top_up_due_at?: string | null;
}
