/**
 * membership-schema.test.ts — pure Zod validation tests for membership input.
 * No DB. Locks the parent-organization identifier rule (lower-cased FQDN) and the per-parent roles.
 */
import { createMembershipSchema, updateMembershipSchema } from '../schemas/membership.schema';
import { MEMBERSHIP_ROLES, allowedRolesFor } from '../lib/membershipRoles';

const base = { parentOrganization: 'hackathon-hub.example.de', endpointId: 'ep', roles: ['DIC'] };

function parses(parentOrganization: string): boolean {
  return createMembershipSchema.safeParse({ ...base, parentOrganization }).success;
}

describe('createMembershipSchema parentOrganization', () => {
  it('accepts known and custom FQDN identifiers', () => {
    for (const id of ['medizininformatik-initiative.de', 'hackathon-hub.example.de', 'a.b']) {
      expect(parses(id)).toBe(true);
    }
  });

  it('lower-cases and trims before validating', () => {
    const r = createMembershipSchema.safeParse({ ...base, parentOrganization: ' Hub.Example.DE ' });
    expect(r.success && r.data.parentOrganization).toBe('hub.example.de');
  });

  it('rejects values that are not an identifier', () => {
    for (const id of [
      '',
      'nodots',
      'has space.de',
      '-a.de',
      'a-.de',
      'a..de',
      'a_b.de',
      'a.de/x',
    ]) {
      expect(parses(id)).toBe(false);
    }
  });

  it('rejects an identifier longer than 255 characters', () => {
    expect(parses(`${'a'.repeat(250)}.example.de`)).toBe(false);
  });

  it('applies the same rule on update', () => {
    expect(updateMembershipSchema.safeParse({ parentOrganization: 'bad value' }).success).toBe(
      false,
    );
    expect(updateMembershipSchema.safeParse({ parentOrganization: 'ok.example.de' }).success).toBe(
      true,
    );
    expect(updateMembershipSchema.safeParse({}).success).toBe(true);
  });
});

describe('createMembershipSchema roles', () => {
  it('accepts every DSF role code', () => {
    for (const role of MEMBERSHIP_ROLES) {
      expect(createMembershipSchema.safeParse({ ...base, roles: [role] }).success).toBe(true);
    }
    expect(MEMBERSHIP_ROLES).toHaveLength(14);
  });

  it('rejects an unknown role', () => {
    expect(createMembershipSchema.safeParse({ ...base, roles: ['KING'] }).success).toBe(false);
  });
});

describe('allowedRolesFor', () => {
  it.each([
    ['omi.medizininformatik-initiative.de', ['AMS', 'DIC', 'DTS', 'CRR']],
    ['bzkf.de', ['DIC', 'HRP', 'AMS']],
    ['eyematics.org', ['DIC', 'AMS']],
    ['medizininformatik-initiative.de', ['DIC', 'HRP', 'DMS', 'AMS']],
    ['netzwerk-universitaetsmedizin.de', ['DIC', 'DTS', 'CRR', 'AMS', 'HRP']],
  ])('restricts %s to its legacy roles in order', (parent, roles) => {
    expect(allowedRolesFor(parent)).toEqual(roles);
  });

  it('allows all 14 roles for other parents, including dktk.dkfz.de', () => {
    expect(allowedRolesFor('x.example.de')).toEqual(MEMBERSHIP_ROLES);
    expect(allowedRolesFor('dktk.dkfz.de')).toEqual(MEMBERSHIP_ROLES);
  });

  it('compares the parent case-insensitively', () => {
    expect(allowedRolesFor('BZKF.de')).toEqual(['DIC', 'HRP', 'AMS']);
  });
});

describe('allowedRolesFor with Object.prototype names', () => {
  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'treats %s as an unknown parent',
    (parent) => {
      expect(allowedRolesFor(parent)).toEqual(MEMBERSHIP_ROLES);
    },
  );
});
