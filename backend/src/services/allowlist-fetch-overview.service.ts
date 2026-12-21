/**
 * allowlist-fetch-overview.service.ts – per-site view of who has obtained the
 * current allow list, for the admin overview page.
 *
 * One row per active site (organizations.active = 1, instance not removed),
 * joined with allowlist_fetches (migration 032; one row per instance). Status:
 * NEVER = no fetch recorded, OUTDATED = fetched an older version than the
 * current one, CURRENT otherwise (also when no version is published yet).
 * Each row also carries the last change-notice mail (allowlist_change_notices,
 * null when nothing was mailed) and whether the site has any contact at all.
 * Dependencies: db/connection, bundle-versions.service (currentVersionNumber),
 *               allowlist-freshness.service (FetchChannel)
 */
import { db } from '../db/connection';
import { currentVersionNumber } from './bundle-versions.service';
import type { FetchChannel } from './allowlist-freshness.service';

export type NoticeUrgencyLevel = 'URGENT' | 'IMPORTANT' | 'NORMAL';

export interface LastMail {
  version: number;
  urgency: NoticeUrgencyLevel;
  mailedAt: string;
  remindersSent: number;
}

export type SiteFetchStatus = 'CURRENT' | 'OUTDATED' | 'NEVER';

export interface SiteFetchRow {
  organizationId: string;
  name: string;
  instanceId: string;
  status: SiteFetchStatus;
  lastVersion: number | null;
  via: FetchChannel | null;
  fetchedAt: string | null;
  lastMail: LastMail | null;
  hasContacts: boolean;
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
    .leftJoin('allowlist_change_notices as n', 'n.instance_id', 'o.instance_id')
    .where('o.active', 1)
    .whereNull('i.removed_at')
    .select(
      'o.identifier',
      'o.name',
      'o.instance_id',
      'f.version_number',
      'f.via',
      'f.fetched_at',
      'n.version_number as notice_version',
      'n.urgency as notice_urgency',
      'n.reminders_sent',
      'n.last_mailed_at',
      db.raw(
        'EXISTS(SELECT 1 FROM contacts c WHERE c.organization_id = o.identifier) AS has_contacts',
      ),
    )) as Array<{
    identifier: string;
    name: string;
    instance_id: string;
    version_number: number | string | null;
    via: FetchChannel | null;
    fetched_at: Date | string | null;
    notice_version: number | string | null;
    notice_urgency: NoticeUrgencyLevel | null;
    reminders_sent: number | string | null;
    last_mailed_at: Date | string | null;
    has_contacts: number | boolean | string;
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
      lastMail:
        r.last_mailed_at && r.notice_version !== null
          ? {
              version: Number(r.notice_version),
              urgency: r.notice_urgency ?? 'NORMAL',
              mailedAt: new Date(r.last_mailed_at).toISOString(),
              remindersSent: Number(r.reminders_sent ?? 0),
            }
          : null,
      hasContacts: Number(r.has_contacts) === 1,
    };
  });
  return { currentVersion: current, sites: sites.sort(compareSites) };
}
