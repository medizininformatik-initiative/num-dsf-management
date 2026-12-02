/**
 * membership.schema.test.ts — pure validation tests for the membership form
 * schema. Locks the required parent/endpoint and role-enum rules.
 */
import { describe, it, expect } from 'vitest';
import { membershipSchema } from '../membership.schema';
import { MEMBERSHIP_ROLES, allowedRolesFor } from '../../lib/membershipRoles';

const base = {
  parentOrganization: 'mii.example.de',
  endpointId: 'dsf-fhir.ukm.example.de',
  roles: ['DIC'],
};

describe('membershipSchema', () => {
  it('accepts a minimal valid membership', () => {
    expect(membershipSchema.safeParse(base).success).toBe(true);
  });

  it('requires a parent organization', () => {
    expect(membershipSchema.safeParse({ ...base, parentOrganization: '' }).success).toBe(false);
  });

  it('requires an endpoint', () => {
    expect(membershipSchema.safeParse({ ...base, endpointId: '' }).success).toBe(false);
  });

  it('requires at least one role', () => {
    expect(membershipSchema.safeParse({ ...base, roles: [] }).success).toBe(false);
  });

  it('accepts all 14 DSF roles under a custom parent', () => {
    for (const role of MEMBERSHIP_ROLES) {
      expect(membershipSchema.safeParse({ ...base, roles: [role] }).success).toBe(true);
    }
  });

  it('accepts DTS under omi.medizininformatik-initiative.de', () => {
    const parentOrganization = 'omi.medizininformatik-initiative.de';
    expect(
      membershipSchema.safeParse({ ...base, parentOrganization, roles: ['DTS'] }).success,
    ).toBe(true);
  });

  it('rejects a role the parent does not allow', () => {
    const result = membershipSchema.safeParse({
      ...base,
      parentOrganization: 'netzwerk-universitaetsmedizin.de',
      roles: ['DIC', 'DMS'],
    });
    expect(result.success).toBe(false);
    expect(!result.success && result.error.issues[0]).toMatchObject({
      message: 'membershipRoleNotAllowed',
      path: ['roles'],
    });
  });

  it('rejects an unknown role', () => {
    expect(membershipSchema.safeParse({ ...base, roles: ['KING'] }).success).toBe(false);
  });
});

describe('allowedRolesFor with Object.prototype names', () => {
  it.each(['constructor', 'toString', '__proto__'])('treats %s as an unknown parent', (parent) => {
    expect(allowedRolesFor(parent)).toEqual(MEMBERSHIP_ROLES);
  });
});
