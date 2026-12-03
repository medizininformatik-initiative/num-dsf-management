/**
 * allowListScope.ts – Limits a receiver's allow-list view to the networks
 * (parent organizations) its receiving endpoint belongs to.
 *
 * Data minimisation: a site only gets the organizations, endpoints and roles
 * of the parents it shares with them. Everything outside that scope is
 * deleted, in every bundle (stateless): a DELETE of something the site does
 * not hold is a no-op in DSF, and sites that still hold entries from older,
 * wider bundles are cleaned up.
 * - Member without a shared parent: removed completely (Organization,
 *   Endpoints, OrganizationAffiliations).
 * - Member with a shared parent: reduced to the shared affiliations and the
 *   endpoints they reference; the rest is deleted.
 * - Parent organization outside the scope: deleted, unless it is itself a
 *   visible member (the builder never deletes what it publishes).
 * Withdrawn organizations stay as they are.
 * Dependencies: lib/allowListBundle (types only)
 */
import type { AllowListMember, AllowListRemoval } from './allowListBundle';

export interface ScopedMembers {
  members: AllowListMember[];
  removed: AllowListRemoval[];
}

/**
 * @param others every stored member except the receiver
 * @param receiverMember the receiver's own stored entry, if it is a member
 * @param parents the parents of the receiver's affiliations on the requested endpoint
 */
export function scopeToParents(
  others: AllowListMember[],
  receiverMember: AllowListMember | undefined,
  receiverOrganization: string,
  stored: { removed: AllowListRemoval[] },
  parents: ReadonlySet<string>,
): ScopedMembers {
  const members: AllowListMember[] = [];
  const removed: AllowListRemoval[] = [...stored.removed];

  for (const m of others) {
    const shared = m.affiliations.filter((a) => parents.has(a.parent));
    if (shared.length === 0) {
      removed.push({
        identifier: m.identifier,
        endpoints: m.endpoints.map((e) => e.identifier),
        affiliations: m.affiliations.map((a) => ({ parent: a.parent, endpoint: a.endpoint })),
      });
      continue;
    }
    const keptEndpoints = new Set(shared.map((a) => a.endpoint));
    members.push({
      ...m,
      affiliations: shared,
      endpoints: m.endpoints.filter((e) => keptEndpoints.has(e.identifier)),
      removedAffiliations: [
        ...m.removedAffiliations,
        ...m.affiliations
          .filter((a) => !parents.has(a.parent))
          .map((a) => ({ parent: a.parent, endpoint: a.endpoint })),
      ],
      removedEndpoints: [
        ...(m.removedEndpoints ?? []),
        ...m.endpoints.map((e) => e.identifier).filter((id) => !keptEndpoints.has(id)),
      ],
    });
  }

  // Parents outside the scope that any site might still hold.
  const outside = new Set<string>();
  const collect = (list: Array<{ parent: string }>) =>
    list.forEach((a) => a.parent && !parents.has(a.parent) && outside.add(a.parent));
  for (const m of [...others, ...(receiverMember ? [receiverMember] : [])]) {
    collect(m.affiliations);
    collect(m.removedAffiliations);
  }
  stored.removed.forEach((r) => collect(r.affiliations));
  const alreadyRemoved = new Set(removed.map((r) => r.identifier));
  const visible = new Set(members.map((m) => m.identifier));
  for (const parent of Array.from(outside).sort()) {
    if (parent === receiverOrganization || visible.has(parent) || alreadyRemoved.has(parent)) {
      continue;
    }
    removed.push({ identifier: parent, endpoints: [], affiliations: [] });
  }

  return { members, removed };
}
