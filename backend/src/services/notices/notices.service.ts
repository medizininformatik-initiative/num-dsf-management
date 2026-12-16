/**
 * notices.service.ts – computes the login notices of one person and records dismissals.
 * Site notices (allow list outdated, unapproved certificate, no DSF admin) are computed
 * for the one instance the person has open, admin notices for IMI admins, announcements
 * for the matching audience. Dismissed notices stay hidden: events for good, states for 24 h.
 * A computation that throws is logged and skipped; the others are still returned.
 * Dependencies: db/connection, lib/isAdmin, lib/logger, ./types, ./allowlistOutdated,
 * ./certUnapproved, ./noDsfAdmin, ./adminPending, ./announcementsActive
 */
import { db } from '../../db/connection';
import { isAdminCaller } from '../../lib/isAdmin';
import { logger } from '../../lib/logger';
import { allowListOutdatedNotices } from './allowlistOutdated';
import { certUnapprovedNotices } from './certUnapproved';
import { noDsfAdminNotices } from './noDsfAdmin';
import { adminPendingNotices } from './adminPending';
import { activeAnnouncementNotices } from './announcementsActive';
import type { Notice, NoticeSeverity } from './types';

type NoticeUser = NonNullable<Express.Request['user']>;

const SNOOZE_MS = 24 * 60 * 60 * 1000;
const SEVERITY_RANK: Record<NoticeSeverity, number> = { URGENT: 0, IMPORTANT: 1, NORMAL: 2 };
export const MAX_NOTICE_KEY_LENGTH = 200;

/** The instance whose site notices apply: the session scope, else the owned (or admin-visible) one. */
async function resolveInstanceId(
  user: NoticeUser,
  instanceId: string | undefined,
  isAdmin: boolean,
): Promise<string | null> {
  const wanted = user.scopeInstanceId ?? instanceId;
  if (!wanted) return null;
  // Same rule as instance.middleware: owner or admin; a removed site is closed.
  const query = db('instances').where({ id: wanted }).whereNull('removed_at');
  if (!isAdmin && !user.scopeInstanceId) query.andWhere({ user_id: user.id });
  const row = await query.first('id');
  return row ? (row.id as string) : null;
}

async function safely(label: string, run: () => Promise<Notice[]>): Promise<Notice[]> {
  try {
    return await run();
  } catch (err) {
    logger.error({ err, notice: label }, '[Notices] computation failed');
    return [];
  }
}

async function computeAll(
  user: NoticeUser,
  instanceId: string | undefined,
  now: Date,
): Promise<Notice[]> {
  const isAdmin = await isAdminCaller(user);
  const site = await resolveInstanceId(user, instanceId, isAdmin);
  const parts: Array<Promise<Notice[]>> = [];
  if (site) {
    parts.push(safely('allowlistOutdated', () => allowListOutdatedNotices(site)));
    parts.push(safely('certUnapproved', () => certUnapprovedNotices(site)));
    parts.push(safely('noDsfAdmin', () => noDsfAdminNotices(site)));
  }
  if (isAdmin) parts.push(safely('adminPending', () => adminPendingNotices(user.email)));
  parts.push(
    safely('announcements', () => activeAnnouncementNotices(isAdmin ? 'ADMINS' : 'SITES', now)),
  );
  return (await Promise.all(parts)).flat();
}

function bySeverityThenKey(a: Notice, b: Notice): number {
  return (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

export async function listNotices(
  user: NoticeUser,
  instanceId: string | undefined,
  now: Date = new Date(),
): Promise<Notice[]> {
  const all = await computeAll(user, instanceId, now);
  if (all.length === 0) return [];
  const rows: Array<{ notice_key: string; until: Date | null }> = await db('notice_dismissals')
    .where({ user_id: user.id })
    .whereIn(
      'notice_key',
      all.map((n) => n.key),
    )
    .select('notice_key', 'until');
  const hidden = new Set(
    rows.filter((r) => r.until === null || new Date(r.until) > now).map((r) => r.notice_key),
  );
  return all.filter((n) => !hidden.has(n.key)).sort(bySeverityThenKey);
}

export async function dismissNotice(
  user: NoticeUser,
  key: string,
  instanceId: string | undefined,
  now: Date = new Date(),
): Promise<'ok' | 'not_found'> {
  if (key.length > MAX_NOTICE_KEY_LENGTH) return 'not_found';
  // Includes currently snoozed notices, so dismissing twice stays a 200.
  const notice = (await computeAll(user, instanceId, now)).find((n) => n.key === key);
  if (!notice) return 'not_found';
  const until = notice.kind === 'EVENT' ? null : new Date(now.getTime() + SNOOZE_MS);
  await db('notice_dismissals')
    .insert({ user_id: user.id, notice_key: key, dismissed_at: now, until })
    .onConflict(['user_id', 'notice_key'])
    .merge(['dismissed_at', 'until']);
  return 'ok';
}
