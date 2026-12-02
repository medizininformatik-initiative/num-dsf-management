/**
 * membershipRoles.ts — DSF organization-role codes and the roles each parent organization (Verbund)
 * allows, reproducing the legacy allow-list portal. Keep in sync with frontend/src/lib/membershipRoles.ts.
 * Code system: http://dsf.dev/fhir/CodeSystem/organization-role (DSF 2.x).
 * Dependencies: none.
 */

/** All DSF role codes with their display name, in CodeSystem order. */
export const MEMBERSHIP_ROLE_DISPLAYS = {
  UAC: 'Use-and-Access Committee',
  COS: 'Coordinating Site',
  CRR: 'Central Research Repository',
  DIC: 'Data Integration Center',
  DMS: 'Data Management Site',
  DTS: 'Data Transfer Site',
  HRP: 'Health Research Platform',
  TTP: 'Trusted Third Party',
  AMS: 'Allowlist Management Site',
  ASP: 'Analysis Service Provider',
  SPR: 'Service Provider Registry',
  TSP: 'Terminology Service Provider',
  PPH: 'Process Plugin Hub',
  BIO: 'Biobank',
} as const;

export type MembershipRole = keyof typeof MEMBERSHIP_ROLE_DISPLAYS;

export const MEMBERSHIP_ROLES = Object.keys(MEMBERSHIP_ROLE_DISPLAYS) as [
  MembershipRole,
  ...MembershipRole[],
];

/** Roles per parent identifier (lower-case), in display order. Other parents allow every role. */
const ROLES_BY_PARENT: Readonly<Record<string, readonly MembershipRole[]>> = {
  'omi.medizininformatik-initiative.de': ['AMS', 'DIC', 'DTS', 'CRR'],
  'bzkf.de': ['DIC', 'HRP', 'AMS'],
  'eyematics.org': ['DIC', 'AMS'],
  'medizininformatik-initiative.de': ['DIC', 'HRP', 'DMS', 'AMS'],
  'netzwerk-universitaetsmedizin.de': ['DIC', 'DTS', 'CRR', 'AMS', 'HRP'],
};

/** The roles a membership under the given parent may carry; all 14 for parents without a rule. */
export function allowedRolesFor(parent: string): readonly MembershipRole[] {
  // Own keys only: a parent such as "constructor" must not hit Object.prototype.
  const key = parent.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(ROLES_BY_PARENT, key)
    ? ROLES_BY_PARENT[key]
    : MEMBERSHIP_ROLES;
}
