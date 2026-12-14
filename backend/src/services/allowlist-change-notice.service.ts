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
 * The mail names the urgency (partner with role HRP: URGENT, DMS: IMPORTANT);
 * URGENT notices are repeated up to three times (migration 047) while the DSF
 * has not downloaded the version. Mode `onlyUrgent` (run right after a publish)
 * mails only URGENT/IMPORTANT sites; the daily run mails the rest and sends
 * the reminders.
 * Dependencies: db/connection, bundle-versions.service, notification.service,
 *               audit.service, mail-templates/mailCommon, lib/allowListBundle, lib/logger
 */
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
  compareViews,
  organizationView,
  type OrgView,
  type SiteDiff,
} from './allowlist-notice-view';
import { logger } from '../lib/logger';
import {
  classifyUrgency,
  type NoticeUrgency,
  type UrgencyResult,
} from '../lib/allowListUrgency';

export const MAX_REMINDERS = 3;
/** Minimum time between a mail and its next reminder. */
export const REMINDER_INTERVAL_MS = 20 * 60 * 60 * 1000;

export interface RunOptions {
  /** Mail only URGENT/IMPORTANT sites and send no reminders (run right after a publish). */
  onlyUrgent?: boolean;
}

export { compareViews, organizationView };

export interface ChangeNoticeResult {
  checked: number;
  mailed: number;
  skipped: number;
  reminded: number;
}

async function renderView(
  instanceId: string,
  endpointId: string,
  versionNumber: number,
): Promise<PublishedReceiverBundle> {
  return getPublishedReceiverBundle(instanceId, endpointId, versionNumber);
}

type Outcome = {
  changed: boolean;
  diff: SiteDiff | null;
  names: Map<string, string>;
  urgency: UrgencyResult;
};

const NO_URGENCY: UrgencyResult = { urgency: 'NORMAL', hrp: [], dms: [] };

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
  const hrp = new Set<string>();
  const dms = new Set<string>();
  let changed = false;
  for (const endpointId of endpointIds) {
    let before: OrgView;
    try {
      before = organizationView(
        (await renderView(instanceId, endpointId, baseline)).bundle.entry ?? [],
      );
    } catch {
      // Version too old or stored without input: nothing to compare with.
      return { changed: true, diff: null, names, urgency: NO_URGENCY };
    }
    const after = organizationView(
      (await renderView(instanceId, endpointId, current)).bundle.entry ?? [],
    );
    for (const view of [before, after]) for (const [k, v] of view.names) names.set(k, v);
    const diff = compareViews(before, after, orgId);
    if (!diff) continue;
    changed = true;
    const u = classifyUrgency(diff, before.roles, after.roles);
    u.hrp.forEach((o) => hrp.add(o));
    u.dms.forEach((o) => dms.add(o));
    for (const key of ['added', 'removed', 'changed'] as const) {
      for (const org of diff[key]) if (!total[key].includes(org)) total[key].push(org);
    }
  }
  const urgency: NoticeUrgency = hrp.size > 0 ? 'URGENT' : dms.size > 0 ? 'IMPORTANT' : 'NORMAL';
  return {
    changed,
    diff: changed ? total : null,
    names,
    urgency: { urgency, hrp: [...hrp], dms: [...dms] },
  };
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

/** Stores the handled version; a newer version resets urgency, reminder count and mail time. */
async function markNotified(
  instanceId: string,
  version: number,
  now: Date,
  urgency: NoticeUrgency = 'NORMAL',
  mailed = false,
): Promise<void> {
  const newer = 'VALUES(version_number) >= version_number';
  await db.raw(
    `INSERT INTO allowlist_change_notices
       (instance_id, version_number, notified_at, urgency, reminders_sent, last_mailed_at)
     VALUES (?, ?, ?, ?, 0, ?)
     ON DUPLICATE KEY UPDATE
       notified_at = VALUES(notified_at),
       urgency = IF(${newer}, VALUES(urgency), urgency),
       reminders_sent = IF(${newer}, 0, reminders_sent),
       last_mailed_at = IF(${newer}, VALUES(last_mailed_at), last_mailed_at),
       version_number = GREATEST(version_number, VALUES(version_number))`,
    [instanceId, version, now, urgency, mailed ? now : null],
  );
}

interface SiteRow {
  instance_id: string;
  identifier: string;
  name: string;
  fetched: number | null;
  notified: number | null;
}

/** Mails the recipients; returns how many mails were delivered. */
async function mailSite(
  site: SiteRow,
  current: number,
  outcome: Outcome,
  extra: { fetched: number | null; reminder?: number },
): Promise<number> {
  const recipients = await recipientsOf(site.identifier);
  if (recipients.length === 0) return 0;
  const endpoints: Array<{ identifier: string; address: string | null }> = await db('endpoints')
    .where({ organization_id: site.identifier })
    .orderBy('identifier')
    .select('identifier', 'address');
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
        endpoints,
        portalUrl: portalUrl().replace(/\/+$/, ''),
        changes,
        fetchedVersion: extra.fetched ?? undefined,
        supportEmail: supportAddress(),
        urgency: outcome.urgency.urgency,
        affected: { hrp: outcome.urgency.hrp.map(label), dms: outcome.urgency.dms.map(label) },
        reminder: extra.reminder,
      });
      delivered += 1;
    } catch (err) {
      logger.error({ err, organization: site.identifier }, '[AllowListChangeNotice] mail failed');
    }
  }
  return delivered;
}

async function auditNotice(
  site: SiteRow,
  event: string,
  details: Record<string, unknown>,
): Promise<void> {
  await writeAuditLog({
    userEmail: 'system@allowlist-change-notice',
    instanceId: site.instance_id,
    resourceType: 'APPROVAL',
    resourceId: site.identifier,
    operation: 'UPDATE',
    diffJson: { event, ...details },
    ipAddress: 'system',
  });
}

const NOTICE_ENDPOINTS = (identifier: string) =>
  db('endpoints').where({ organization_id: identifier }).orderBy('identifier').select('identifier');

/** @returns true when contacts were mailed */
async function handleSite(
  site: SiteRow,
  current: number,
  now: Date,
  opts: RunOptions,
): Promise<boolean> {
  const baseline =
    site.fetched === null && site.notified === null
      ? null
      : Math.max(site.fetched ?? 0, site.notified ?? 0);
  const endpointIds = (
    (await NOTICE_ENDPOINTS(site.identifier)) as Array<{ identifier: string }>
  ).map((e) => e.identifier);

  let outcome: Outcome;
  if (baseline === null) {
    outcome = { changed: true, diff: null, names: new Map(), urgency: NO_URGENCY };
  } else {
    outcome = await detectChange(site.instance_id, site.identifier, endpointIds, baseline, current);
  }

  if (!outcome.changed) {
    await markNotified(site.instance_id, current, now);
    return false;
  }
  // The daily run mails the NORMAL sites; leave them unmarked until then.
  if (opts.onlyUrgent && outcome.urgency.urgency === 'NORMAL') return false;

  const delivered = await mailSite(site, current, outcome, { fetched: site.fetched });
  if (delivered === 0) return false;
  await markNotified(site.instance_id, current, now, outcome.urgency.urgency, true);
  await auditNotice(site, 'ALLOWLIST_CHANGE_NOTICE', {
    version: current,
    baseline,
    urgency: outcome.urgency.urgency,
    notifiedCount: delivered,
    added: outcome.diff?.added.length ?? null,
    removed: outcome.diff?.removed.length ?? null,
    changed: outcome.diff?.changed.length ?? null,
  });
  return true;
}

/**
 * Reminders: URGENT notices for the current version whose DSF still has not
 * fetched it, at most MAX_REMINDERS, at least REMINDER_INTERVAL_MS apart. The
 * changes are those between what the DSF holds (its fetched version) and now.
 */
async function sendReminders(current: number, now: Date): Promise<number> {
  const due = new Date(now.getTime() - REMINDER_INTERVAL_MS);
  const rows = await db('allowlist_change_notices as n')
    .join('organizations as o', 'o.instance_id', 'n.instance_id')
    .join('instances as i', 'i.id', 'n.instance_id')
    .leftJoin('allowlist_fetches as f', 'f.instance_id', 'n.instance_id')
    .where('n.urgency', 'URGENT')
    .where('n.version_number', current)
    .where('n.reminders_sent', '<', MAX_REMINDERS)
    .where('n.last_mailed_at', '<=', due)
    .where('o.active', 1)
    .whereNull('i.removed_at')
    .where((q) => q.whereNull('f.version_number').orWhere('f.version_number', '<', current))
    .select(
      'o.instance_id',
      'o.identifier',
      'o.name',
      'f.version_number as fetched',
      'n.reminders_sent as sent',
    );
  let reminded = 0;
  for (const row of rows) {
    const site: SiteRow = {
      instance_id: row.instance_id,
      identifier: row.identifier,
      name: row.name,
      fetched: row.fetched === null ? null : Number(row.fetched),
      notified: current,
    };
    try {
      const endpointIds = (
        (await NOTICE_ENDPOINTS(site.identifier)) as Array<{ identifier: string }>
      ).map((e) => e.identifier);
      const found =
        site.fetched === null
          ? null
          : await detectChange(
              site.instance_id,
              site.identifier,
              endpointIds,
              site.fetched,
              current,
            );
      // Without a comparable version the HRP names are unknown; the mail stays URGENT.
      const outcome: Outcome = {
        changed: true,
        diff: found?.diff ?? null,
        names: found?.names ?? new Map(),
        urgency: { urgency: 'URGENT', hrp: found?.urgency.hrp ?? [], dms: [] },
      };
      const n = Number(row.sent) + 1;
      const delivered = await mailSite(site, current, outcome, {
        fetched: site.fetched,
        reminder: n,
      });
      if (delivered === 0) continue;
      await db('allowlist_change_notices')
        .where({ instance_id: site.instance_id })
        .update({ reminders_sent: n, last_mailed_at: now });
      await auditNotice(site, 'ALLOWLIST_CHANGE_NOTICE_REMINDER', {
        version: current,
        reminder: n,
        notifiedCount: delivered,
      });
      reminded += 1;
    } catch (err) {
      logger.error(
        { err, organization: site.identifier },
        '[AllowListChangeNotice] reminder failed',
      );
    }
  }
  return reminded;
}

export async function runAllowListChangeNotices(
  now = new Date(),
  opts: RunOptions = {},
): Promise<ChangeNoticeResult> {
  const result: ChangeNoticeResult = { checked: 0, mailed: 0, skipped: 0, reminded: 0 };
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
      if (await handleSite(site, current, now, opts)) result.mailed += 1;
      else result.skipped += 1;
    } catch (err) {
      result.skipped += 1;
      logger.error({ err, organization: site.identifier }, '[AllowListChangeNotice] site failed');
    }
  }
  if (!opts.onlyUrgent) {
    try {
      result.reminded = await sendReminders(current, now);
    } catch (err) {
      logger.error({ err }, '[AllowListChangeNotice] reminders failed');
    }
  }
  logger.info(
    `[AllowListChangeNotice] v${current}${opts.onlyUrgent ? ' (urgent only)' : ''}: checked ${result.checked}, mailed ${result.mailed}, skipped ${result.skipped}, reminded ${result.reminded}`,
  );
  return result;
}
