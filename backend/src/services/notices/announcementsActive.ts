/**
 * announcementsActive.ts – operator announcements that are currently active for
 * an audience (window open, not withdrawn). Events: dismissed once, never again.
 * Dependencies: db/connection, ./types
 */
import { db } from '../../db/connection';
import type { Notice, NoticeSeverity } from './types';

interface AnnouncementRow {
  id: string;
  title_de: string;
  title_en: string;
  body_de: string;
  body_en: string;
  link_url: string | null;
  severity: NoticeSeverity;
}

export async function activeAnnouncementNotices(
  audience: 'SITES' | 'ADMINS',
  now: Date,
): Promise<Notice[]> {
  const rows: AnnouncementRow[] = await db('announcements')
    .whereIn('audience', ['ALL', audience])
    .where('starts_at', '<=', now)
    .where((q) => q.whereNull('ends_at').orWhere('ends_at', '>', now))
    .whereNull('withdrawn_at')
    .orderBy('starts_at', 'desc')
    .select('id', 'title_de', 'title_en', 'body_de', 'body_en', 'link_url', 'severity');
  return rows.map((r) => {
    const notice: Notice = {
      key: `announcement:${r.id}`,
      kind: 'EVENT',
      type: 'ANNOUNCEMENT',
      severity: r.severity,
      params: {},
      title: { de: r.title_de, en: r.title_en },
      body: { de: r.body_de, en: r.body_en },
    };
    if (r.link_url) notice.link = r.link_url;
    return notice;
  });
}
