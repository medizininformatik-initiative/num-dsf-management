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
 * - Parent organization outside the scope: returned as removedParents, which
 *   the builder deletes after everything that references them, unless the
 *   parent is itself a visible member or the receiver.
 * Withdrawn organizations stay as they are.
 * Dependencies: lib/allowListBundle
 */
import { isPublishable, type AllowListMember, type AllowListRemoval } from './allowListBundle';

/** Everything a site may still hold of the member: current and already removed entries. */
function toFullRemoval(m: AllowListMember): AllowListRemoval {
  const seen = new Set<string>();
  const affiliations = [...m.affiliations, ...m.removedAffiliations]
    .map((a) => ({ parent: a.parent, endpoint: a.endpoint }))
    .filter((a) => {
      const key = `${a.parent}|${a.endpoint}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
  return {
    identifier: m.identifier,
    endpoints: Array.from(
      new Set([...m.endpoints.map((e) => e.identifier), ...(m.removedEndpoints ?? [])]),
    ),
    affiliations,
  };
}

export interface ScopedMembers {
  members: AllowListMember[];
  removed: AllowListRemoval[];
  removedParents: string[];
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
      removed.push(toFullRemoval(m));
      continue;
    }
    // Only endpoints that exclusively belong to out-of-scope networks go; an
    // endpoint without any affiliation, or with a shared one, stays.
    const sharedEndpoints = new Set(shared.map((a) => a.endpoint));
    const outsideOnly = new Set(
      m.affiliations
        .filter((a) => !parents.has(a.parent) && !sharedEndpoints.has(a.endpoint))
        .map((a) => a.endpoint),
    );
    const reduced = m.endpoints.filter((e) => !outsideOnly.has(e.identifier));
    // The builder skips a member it cannot publish, and its DELETEs with it.
    if (m.thumbprints.length === 0 || reduced.length === 0) {
      removed.push(toFullRemoval(m));
      continue;
    }
    members.push({
      ...m,
      affiliations: shared,
      endpoints: reduced,
      removedAffiliations: [
        ...m.removedAffiliations,
        ...m.affiliations
          .filter((a) => !parents.has(a.parent))
          .map((a) => ({ parent: a.parent, endpoint: a.endpoint })),
      ],
      removedEndpoints: [
        ...(m.removedEndpoints ?? []),
        ...m.endpoints.map((e) => e.identifier).filter((id) => outsideOnly.has(id)),
      ],
    });
  }

  // Parents outside the scope that any site might still hold.
  const removedParents: string[] = [];
  const outside = new Set<string>();
  const collect = (list: Array<{ parent: string }>) =>
    list.forEach((a) => a.parent && !parents.has(a.parent) && outside.add(a.parent));
  for (const m of [...others, ...(receiverMember ? [receiverMember] : [])]) {
    collect(m.affiliations);
    collect(m.removedAffiliations);
  }
  stored.removed.forEach((r) => collect(r.affiliations));
  const visible = new Set(members.map((m) => m.identifier));
  for (const parent of Array.from(outside).sort()) {
    if (parent !== receiverOrganization && !visible.has(parent)) removedParents.push(parent);
  }

  return { members, removed, removedParents };
}
