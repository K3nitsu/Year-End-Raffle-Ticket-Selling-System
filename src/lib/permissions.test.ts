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

  it('denies everything to a missing role', () => {
    expect(can(null, 'purchase:review')).toBe(false);
    expect(can(undefined, 'export:run')).toBe(false);
  });
});
