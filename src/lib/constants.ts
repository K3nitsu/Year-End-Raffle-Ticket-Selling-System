export const TICKET_MIN = 751;
export const TICKET_MAX = 875;
export const TICKET_CAPACITY = TICKET_MAX - TICKET_MIN + 1; // 125

export const PROGRAM = 'BSCpE';

export const SECTIONS = ['Section 1-1', 'Section 1-2', 'Section 1-3', 'Section 2-1'] as const;
export type Section = (typeof SECTIONS)[number];

export const STAFF_ROLES = ['SUPER_ADMIN', 'APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const PURCHASE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

export const SALES_STATUSES = ['DRAFT', 'OPEN', 'PAUSED', 'CLOSED'] as const;
export type SalesStatus = (typeof SALES_STATUSES)[number];

export const ROLE_LABELS: Record<StaffRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  APPROVAL_ADMIN: 'Approval Admin',
  VIEW_ONLY_ADMIN: 'Records Viewer',
};

export const STATUS_LABELS: Record<PurchaseStatus, string> = {
  PENDING: 'Pending review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};
