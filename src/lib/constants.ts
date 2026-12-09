export const TICKET_MIN = 751;
export const TICKET_MAX = 875;
export const TICKET_CAPACITY = TICKET_MAX - TICKET_MIN + 1; // 125

/** Public name of the event and raffle, used wherever the site names itself. */
export const RAFFLE_NAME = 'MPC Year-End Convocation 2026';
export const RAFFLE_SHORT_NAME = 'MPC Raffle';
export const BRAND_NAME = 'Marikina Polytechnic College';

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

/**
 * Public announcement of the raffle by the organizing student council. Shown on
 * the buyer page so buyers can check that the raffle is real. Override with
 * VITE_OFFICIAL_POST_URL, or set it to an empty string to hide the card.
 */
export const OFFICIAL_ANNOUNCEMENT = {
  url:
    (import.meta.env?.VITE_OFFICIAL_POST_URL as string | undefined) ??
    'https://www.facebook.com/story.php?story_fbid=122188648334806193&id=61574185812919',
  publisher: 'MPC - Supreme Student Council',
  title: 'Raffle tickets for the MPC Year-End Convocation 2026 are now officially available',
  postedOn: 'December 9, 2026',
  inPerson: 'SSC Office, Graduate School Building, Room GE 102',
};
