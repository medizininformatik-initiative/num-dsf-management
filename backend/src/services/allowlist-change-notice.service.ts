/**
 * allowlist-change-notice.service.ts – the daily "your allow list changed,
 * please download it again" notice.
 *
 * A site's DSF keeps the allow-list version it last downloaded. When another
 * organization is approved, the receiver view of every other site changes, but
 * only the approved site is mailed. This job compares, per live site that has
 * not fetched the current version, the receiver view at the version the site
 * last has (fetched, or last told about) with the current one and mails the
 * contacts once per version when the content differs. allowlist_change_notices
 * (migration 045) remembers the version handled per instance.
 * Dependencies: db/connection, bundle-versions.service, notification.service,
 *               audit.service, mail-templates/mailCommon, lib/allowListBundle, lib/logger
 */
import { createHash } from 'crypto';
import { db } from '../db/connection';
import {
  currentVersionNumber,
  getPublishedReceiverBundle,
  type PublishedReceiverBundle,
} from './bundle-versions.service';
import { sendAllowListChangeNotice } from './notification.service';
import { writeAuditLog } from './audit.service';
import { portalUrl, supportAddress } from './mail-templates/mailCommon';
import {
  EP_ID_SYSTEM,
  ORG_ID_SYSTEM,
  parseAffiliationUrl,
  type AllowListEntry,
} from '../lib/allowListBundle';
import { logger } from '../lib/logger';

export interface ChangeNoticeResult {
  checked: number;
  mailed: number;
  skipped: number;
}

interface OrgView {
  /** Content fingerprint per organization identifier. */
  fingerprints: Map<string, string>;
  names: Map<string, string>;
}

interface SiteDiff {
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
      if (member) add(member, `aff:${e.request.url}:${stable(r.code)}`);
    }
  }
  const fingerprints = new Map<string, string>();
  for (const [org, list] of parts) {
    fingerprints.set(org, createHash('sha256').update(list.sort().join('\n')).digest('hex'));
  }
  return { fingerprints, names };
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

async function renderView(
  instanceId: string,
  endpointId: string,
  versionNumber: number,
): Promise<PublishedReceiverBundle> {
  return getPublishedReceiverBundle(instanceId, endpointId, versionNumber);
}

type Outcome = { changed: boolean; diff: SiteDiff | null; names: Map<string, string> };

/** Compare baseline and current view over all endpoints of the site. */
async function detectChange(
  instanceId: string,
  orgId: string,
  endpointIds: string[],
  baseline: number,
  current: number,
): Promise<Outcome> {
  const names = new Map<string, string>();
  const total: SiteDiff = { added: [], removed: [], changed: [] };
  let changed = false;
  for (const endpointId of endpointIds) {
    let before: OrgView;
    try {
      before = organizationView(
        (await renderView(instanceId, endpointId, baseline)).bundle.entry ?? [],
      );
    } catch {
      // Version too old or stored without input: nothing to compare with.
      return { changed: true, diff: null, names };
    }
    const after = organizationView(
      (await renderView(instanceId, endpointId, current)).bundle.entry ?? [],
    );
    for (const view of [before, after]) for (const [k, v] of view.names) names.set(k, v);
    const diff = compareViews(before, after, orgId);
    if (!diff) continue;
    changed = true;
    for (const key of ['added', 'removed', 'changed'] as const) {
      for (const org of diff[key]) if (!total[key].includes(org)) total[key].push(org);
    }
  }
  return { changed, diff: changed ? total : null, names };
}

async function recipientsOf(
  orgId: string,
): Promise<Array<{ email: string; language: 'de' | 'en' }>> {
  const rows: Array<{ email: string; language: string; types: unknown }> = await db('contacts')
    .where({ organization_id: orgId })
    .select('email', 'language', 'types');
  const isAdmin = (types: unknown): boolean => {
    try {
      const list = typeof types === 'string' ? JSON.parse(types) : types;
      return Array.isArray(list) && list.includes('DSF_ADMIN');
    } catch {
      return false;
    }
  };
  const admins = rows.filter((r) => isAdmin(r.types));
  const chosen = admins.length > 0 ? admins : rows;
  const seen = new Set<string>();
  const out: Array<{ email: string; language: 'de' | 'en' }> = [];
  for (const r of chosen) {
    const key = r.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ email: r.email, language: r.language === 'en' ? 'en' : 'de' });
  }
  return out;
}

async function markNotified(instanceId: string, version: number, now: Date): Promise<void> {
  await db.raw(
    `INSERT INTO allowlist_change_notices (instance_id, version_number, notified_at)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE
       notified_at = VALUES(notified_at),
       version_number = GREATEST(version_number, VALUES(version_number))`,
    [instanceId, version, now],
  );
}

interface SiteRow {
  instance_id: string;
  identifier: string;
  name: string;
  fetched: number | null;
  notified: number | null;
}

/** @returns true when contacts were mailed */
async function handleSite(site: SiteRow, current: number, now: Date): Promise<boolean> {
  const baseline =
    site.fetched === null && site.notified === null
      ? null
      : Math.max(site.fetched ?? 0, site.notified ?? 0);
  const endpoints: Array<{ identifier: string }> = await db('endpoints')
    .where({ organization_id: site.identifier })
    .orderBy('identifier')
    .select('identifier');
  const endpointIds = endpoints.map((e) => e.identifier);

  let outcome: Outcome;
  if (baseline === null) {
    outcome = { changed: true, diff: null, names: new Map() };
  } else {
    outcome = await detectChange(site.instance_id, site.identifier, endpointIds, baseline, current);
  }

  if (!outcome.changed) {
    await markNotified(site.instance_id, current, now);
    return false;
  }
  const recipients = await recipientsOf(site.identifier);
  if (recipients.length === 0) return false;

  const label = (id: string) => outcome.names.get(id) || id;
  const changes = outcome.diff
    ? {
        added: outcome.diff.added.map(label),
        removed: outcome.diff.removed.map(label),
        changed: outcome.diff.changed.map(label),
      }
    : undefined;
  const environment = process.env.DSF_ENVIRONMENT === 'PRODUCTION' ? 'PRODUCTION' : 'TEST';
  let delivered = 0;
  for (const r of recipients) {
    try {
      await sendAllowListChangeNotice(r, {
        environment,
        siteName: site.name,
        versionNumber: current,
        endpointIdentifiers: endpointIds,
        portalUrl: portalUrl().replace(/\/+$/, ''),
        changes,
        fetchedVersion: site.fetched ?? undefined,
        supportEmail: supportAddress(),
      });
      delivered += 1;
    } catch (err) {
      logger.error({ err, organization: site.identifier }, '[AllowListChangeNotice] mail failed');
    }
  }
  if (delivered === 0) return false;
  await markNotified(site.instance_id, current, now);
  await writeAuditLog({
    userEmail: 'system@allowlist-change-notice',
    instanceId: site.instance_id,
    resourceType: 'APPROVAL',
    resourceId: site.identifier,
    operation: 'UPDATE',
    diffJson: {
      event: 'ALLOWLIST_CHANGE_NOTICE',
      version: current,
      baseline,
      notifiedCount: delivered,
      added: outcome.diff?.added.length ?? null,
      removed: outcome.diff?.removed.length ?? null,
      changed: outcome.diff?.changed.length ?? null,
    },
    ipAddress: 'system',
  });
  return true;
}

export async function runAllowListChangeNotices(now = new Date()): Promise<ChangeNoticeResult> {
  const result: ChangeNoticeResult = { checked: 0, mailed: 0, skipped: 0 };
  const current = await currentVersionNumber();
  if (current === null) return result;

  const rows = await db('organizations as o')
    .join('instances as i', 'i.id', 'o.instance_id')
    .leftJoin('allowlist_fetches as f', 'f.instance_id', 'o.instance_id')
    .leftJoin('allowlist_change_notices as n', 'n.instance_id', 'o.instance_id')
    .where('o.active', 1)
    .whereNull('i.removed_at')
    .whereExists(
      db('endpoints as e').whereRaw('e.organization_id = o.identifier').select(db.raw('1')),
    )
    .whereExists(
      db('contacts as c').whereRaw('c.organization_id = o.identifier').select(db.raw('1')),
    )
    .select(
      'o.instance_id',
      'o.identifier',
      'o.name',
      'f.version_number as fetched',
      'n.version_number as notified',
    );

  for (const row of rows) {
    const site: SiteRow = {
      instance_id: row.instance_id,
      identifier: row.identifier,
      name: row.name,
      fetched: row.fetched === null ? null : Number(row.fetched),
      notified: row.notified === null ? null : Number(row.notified),
    };
    result.checked += 1;
    if ((site.fetched ?? 0) >= current || (site.notified ?? 0) >= current) {
      result.skipped += 1;
      continue;
    }
    try {
      if (await handleSite(site, current, now)) result.mailed += 1;
      else result.skipped += 1;
    } catch (err) {
      result.skipped += 1;
      logger.error({ err, organization: site.identifier }, '[AllowListChangeNotice] site failed');
    }
  }
  logger.info(
    `[AllowListChangeNotice] v${current}: checked ${result.checked}, mailed ${result.mailed}, skipped ${result.skipped}`,
  );
  return result;
}
