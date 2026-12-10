import { describe, expect, it } from 'vitest';
import { can } from './permissions';

describe('role permissions', () => {
  it('lets the Super Admin do everything', () => {
    expect(can('SUPER_ADMIN', 'staff:manage')).toBe(true);
    expect(can('SUPER_ADMIN', 'settings:edit')).toBe(true);
    expect(can('SUPER_ADMIN', 'audit:view')).toBe(true);
    expect(can('SUPER_ADMIN', 'purchase:review')).toBe(true);
    expect(can('SUPER_ADMIN', 'proof:view')).toBe(true);
  });

  it('lets the Approval Admin review and see proofs only', () => {
    expect(can('APPROVAL_ADMIN', 'purchase:review')).toBe(true);
    expect(can('APPROVAL_ADMIN', 'proof:view')).toBe(true);
    expect(can('APPROVAL_ADMIN', 'staff:manage')).toBe(false);
    expect(can('APPROVAL_ADMIN', 'settings:edit')).toBe(false);
    expect(can('APPROVAL_ADMIN', 'audit:view')).toBe(false);
    expect(can('APPROVAL_ADMIN', 'email:view')).toBe(false);
  });

  it('gives the records viewer no review or management rights', () => {
    expect(can('VIEW_ONLY_ADMIN', 'purchase:review')).toBe(false);
    expect(can('VIEW_ONLY_ADMIN', 'proof:view')).toBe(false);
    expect(can('VIEW_ONLY_ADMIN', 'staff:manage')).toBe(false);
    expect(can('VIEW_ONLY_ADMIN', 'settings:edit')).toBe(false);
    expect(can('VIEW_ONLY_ADMIN', 'export:run')).toBe(true);
  });

  it('lets only Super Admin and Approval Admin record in-person sales', () => {
    expect(can('SUPER_ADMIN', 'inventory:manual')).toBe(true);
    expect(can('APPROVAL_ADMIN', 'inventory:manual')).toBe(true);
    expect(can('VIEW_ONLY_ADMIN', 'inventory:manual')).toBe(false);
  });

  it('lets only the Super Admin undo an in-person sale', () => {
    expect(can('SUPER_ADMIN', 'inventory:void')).toBe(true);
    expect(can('APPROVAL_ADMIN', 'inventory:void')).toBe(false);
    expect(can('VIEW_ONLY_ADMIN', 'inventory:void')).toBe(false);
  });

  it('denies everything to a missing role', () => {
    expect(can(null, 'purchase:review')).toBe(false);
    expect(can(undefined, 'export:run')).toBe(false);
  });
});
