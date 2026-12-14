/**
 * allowlist-fetch-overview.service.ts – per-site view of who has obtained the
 * current allow list, for the admin overview page.
 *
 * One row per active site (organizations.active = 1, instance not removed),
 * joined with allowlist_fetches (migration 032; one row per instance). Status:
 * NEVER = no fetch recorded, OUTDATED = fetched an older version than the
 * current one, CURRENT otherwise (also when no version is published yet).
 * Dependencies: db/connection, bundle-versions.service (currentVersionNumber),
 *               allowlist-freshness.service (FetchChannel)
 */
import { db } from '../db/connection';
import { currentVersionNumber } from './bundle-versions.service';
import type { FetchChannel } from './allowlist-freshness.service';

export type SiteFetchStatus = 'CURRENT' | 'OUTDATED' | 'NEVER';

export interface SiteFetchRow {
  organizationId: string;
  name: string;
  instanceId: string;
  status: SiteFetchStatus;
  lastVersion: number | null;
  via: FetchChannel | null;
  fetchedAt: string | null;
}

export interface AllowListFetchOverview {
  currentVersion: number | null;
  sites: SiteFetchRow[];
}

const RANK: Record<SiteFetchStatus, number> = { NEVER: 0, OUTDATED: 1, CURRENT: 2 };

function compareSites(a: SiteFetchRow, b: SiteFetchRow): number {
  if (a.status !== b.status) return RANK[a.status] - RANK[b.status];
  if (a.status === 'OUTDATED') {
    return (a.fetchedAt ?? '').localeCompare(b.fetchedAt ?? '');
  }
  return a.organizationId.localeCompare(b.organizationId);
}

export async function getAllowListFetchOverview(): Promise<AllowListFetchOverview> {
  const current = await currentVersionNumber();
  const rows = (await db('organizations as o')
    .join('instances as i', 'i.id', 'o.instance_id')
    .leftJoin('allowlist_fetches as f', 'f.instance_id', 'o.instance_id')
    .where('o.active', 1)
    .whereNull('i.removed_at')
    .select(
      'o.identifier',
      'o.name',
      'o.instance_id',
      'f.version_number',
      'f.via',
      'f.fetched_at',
    )) as Array<{
    identifier: string;
    name: string;
    instance_id: string;
    version_number: number | string | null;
    via: FetchChannel | null;
    fetched_at: Date | string | null;
  }>;

  const sites = rows.map((r): SiteFetchRow => {
    const lastVersion = r.version_number === null ? null : Number(r.version_number);
    const status: SiteFetchStatus =
      lastVersion === null
        ? 'NEVER'
        : current !== null && lastVersion < current
          ? 'OUTDATED'
          : 'CURRENT';
    return {
      organizationId: r.identifier,
      name: r.name,
      instanceId: r.instance_id,
      status,
      lastVersion,
      via: lastVersion === null ? null : r.via,
      fetchedAt: r.fetched_at ? new Date(r.fetched_at).toISOString() : null,
    };
  });
  return { currentVersion: current, sites: sites.sort(compareSites) };
}
