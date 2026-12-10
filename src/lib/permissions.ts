import type { StaffRole } from './constants';

export type Permission =
  | 'purchase:review'
  | 'proof:view'
  | 'staff:manage'
  | 'settings:edit'
  | 'audit:view'
  | 'email:view'
  | 'export:run'
  | 'inventory:manual'
  | 'inventory:void';

/**
 * The UI matrix. Supabase RLS and the database functions enforce the same rules
 * on the server, so editing this file cannot grant real access.
 */
export const ROLE_PERMISSIONS: Record<StaffRole, Permission[]> = {
  SUPER_ADMIN: [
    'purchase:review',
    'proof:view',
    'staff:manage',
    'settings:edit',
    'audit:view',
    'email:view',
    'export:run',
    'inventory:manual',
    'inventory:void',
  ],
  APPROVAL_ADMIN: ['purchase:review', 'proof:view', 'export:run', 'inventory:manual'],
  VIEW_ONLY_ADMIN: ['export:run'],
};

export function can(role: StaffRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}
