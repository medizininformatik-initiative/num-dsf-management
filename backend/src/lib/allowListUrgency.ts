/**
 * allowListUrgency.ts – how urgent a changed allow list is for a site.
 * A site that misses a change to a partner with role HRP (e.g. the FDPG)
 * rejects that partner's feasibility queries, so those changes are URGENT;
 * DMS partners make data transfers fail (IMPORTANT); everything else is NORMAL.
 * Pure. No dependencies.
 */

export type NoticeUrgency = 'NORMAL' | 'IMPORTANT' | 'URGENT';

/** Organization identifier -> role codes it holds in any affiliation of one view. */
export type RolesByOrg = Map<string, Set<string>>;

export interface UrgencyDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

export interface UrgencyResult {
  urgency: NoticeUrgency;
  /** Affected organizations (identifiers) holding HRP / DMS in the old or new view. */
  hrp: string[];
  dms: string[];
}

function holders(orgs: string[], role: string, before: RolesByOrg, after: RolesByOrg): string[] {
  return orgs.filter((o) => before.get(o)?.has(role) || after.get(o)?.has(role));
}

/** URGENT if an affected organization holds HRP in either view, else IMPORTANT for DMS, else NORMAL. */
export function classifyUrgency(
  diff: UrgencyDiff,
  before: RolesByOrg,
  after: RolesByOrg,
): UrgencyResult {
  const affected = [...new Set([...diff.added, ...diff.removed, ...diff.changed])];
  const hrp = holders(affected, 'HRP', before, after);
  const dms = holders(affected, 'DMS', before, after);
  const urgency: NoticeUrgency =
    hrp.length > 0 ? 'URGENT' : dms.length > 0 ? 'IMPORTANT' : 'NORMAL';
  return { urgency, hrp, dms };
}
