/**
 * allowlist-notice-view.ts – the per-organization content view of a receiver
 * bundle that the allow-list change notice compares between two versions:
 * a fingerprint per organization (resource, endpoints, affiliations), the
 * names, and the role codes each organization holds.
 * Pure. Dependencies: lib/allowListBundle, lib/allowListUrgency
 */
import { createHash } from 'crypto';
import {
  EP_ID_SYSTEM,
  ORG_ID_SYSTEM,
  parseAffiliationUrl,
  type AllowListEntry,
} from '../lib/allowListBundle';
import type { RolesByOrg } from '../lib/allowListUrgency';

export interface OrgView {
  /** Content fingerprint per organization identifier. */
  fingerprints: Map<string, string>;
  names: Map<string, string>;
  /** Role codes (HRP, DMS, ...) per organization over its affiliations. */
  roles: RolesByOrg;
}

export interface SiteDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

/** Stable JSON: sorted keys, urn:uuid values (new on every render) blanked. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(obj[k])}`)
      .join(',')}}`;
  }
  if (typeof value === 'string' && value.startsWith('urn:uuid:')) return '"urn"';
  return JSON.stringify(value);
}

function identifierValue(resource: Record<string, unknown>, system: string): string | null {
  const ids = resource.identifier as Array<{ system?: string; value?: string }> | undefined;
  return ids?.find((i) => i.system === system)?.value ?? null;
}

/** Organization identifier a conditional reference or request url points at. */
function orgOfUrl(url: string): string | null {
  const prefix = `Organization?identifier=${ORG_ID_SYSTEM}|`;
  return url.startsWith(prefix) ? url.slice(prefix.length) : null;
}

/**
 * Per organization (PUT entries only): its own resource (name, thumbprint extensions), its
 * endpoints (addresses) and its affiliations (parent, endpoint, roles). Both
 * the entry order and the random urn:uuid values differ between renders, so
 * neither goes into the fingerprint.
 */
export function organizationView(entries: AllowListEntry[]): OrgView {
  const orgByFullUrl = new Map<string, string>();
  for (const e of entries) {
    if (e.resource?.resourceType !== 'Organization' || !e.fullUrl) continue;
    const id = identifierValue(e.resource, ORG_ID_SYSTEM);
    if (id) orgByFullUrl.set(e.fullUrl, id);
  }
  const parts = new Map<string, string[]>();
  const names = new Map<string, string>();
  const roles: RolesByOrg = new Map();
  const add = (org: string, part: string) => {
    const list = parts.get(org) ?? [];
    list.push(part);
    parts.set(org, list);
  };
  const resolve = (ref: unknown): string | null => {
    const reference = (ref as { reference?: string } | undefined)?.reference;
    if (!reference) return null;
    return orgByFullUrl.get(reference) ?? orgOfUrl(reference);
  };

  for (const e of entries) {
    // DELETE entries are not compared: a receiver view deletes everything
    // outside its networks in every bundle (stateless), so a peer approved in
    // another network adds DELETEs without changing what the site holds.
    // What a site loses shows as a PUT that is gone from the newer view.
    if (e.request.method === 'DELETE') continue;
    const r = e.resource;
    if (!r) continue;
    if (r.resourceType === 'Organization') {
      const id = identifierValue(r, ORG_ID_SYSTEM);
      if (!id) continue;
      if (typeof r.name === 'string') names.set(id, r.name);
      add(id, `org:${stable(r)}`);
    } else if (r.resourceType === 'Endpoint') {
      const org = resolve(r.managingOrganization) ?? identifierValue(r, EP_ID_SYSTEM);
      if (org) add(org, `ep:${stable(r)}`);
    } else if (r.resourceType === 'OrganizationAffiliation') {
      const member =
        parseAffiliationUrl(e.request.url)?.member ?? resolve(r.participatingOrganization);
      if (member) {
        add(member, `aff:${e.request.url}:${stable(r.code)}`);
        const held = roles.get(member) ?? new Set<string>();
        for (const code of (r.code as Array<{ coding?: Array<{ code?: string }> }>) ?? []) {
          for (const coding of code.coding ?? []) if (coding.code) held.add(coding.code);
        }
        roles.set(member, held);
      }
    }
  }
  const fingerprints = new Map<string, string>();
  for (const [org, list] of parts) {
    fingerprints.set(org, createHash('sha256').update(list.sort().join('\n')).digest('hex'));
  }
  return { fingerprints, names, roles };
}

/** Null when the two views are identical in content. */
export function compareViews(before: OrgView, after: OrgView, receiver: string): SiteDiff | null {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const [org, fp] of after.fingerprints) {
    const old = before.fingerprints.get(org);
    if (old === undefined) added.push(org);
    else if (old !== fp) changed.push(org);
  }
  for (const org of before.fingerprints.keys()) {
    if (!after.fingerprints.has(org)) removed.push(org);
  }
  const own = (org: string) => org === receiver;
  const diff: SiteDiff = {
    added: added.filter((o) => !own(o)),
    removed: removed.filter((o) => !own(o)),
    changed: changed.filter((o) => !own(o)),
  };
  const hasListed = diff.added.length + diff.removed.length + diff.changed.length > 0;
  const ownChanged = added.length + removed.length + changed.length > 0;
  if (!hasListed && !ownChanged) return null;
  return diff;
}
