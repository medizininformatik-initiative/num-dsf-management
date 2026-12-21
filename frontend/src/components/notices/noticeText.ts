/**
 * noticeText.ts – the display text of a login notice (title and optional body)
 * in the UI language, the site prefix for site-scoped notices and the severity
 * order. Shared by the URGENT banner and the bell popover.
 * Dependencies: notices.api types, i18n keys.
 */
import type { Notice, NoticeSeverity } from '../../api/notices.api';
import type { TranslationKey } from '../../i18n/en';

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string;

export const SEVERITY_RANK: Record<NoticeSeverity, number> = {
  URGENT: 0,
  IMPORTANT: 1,
  NORMAL: 2,
};

/** Notices that describe the active site and therefore get the site label as prefix. */
const SITE_SCOPED: ReadonlySet<Notice['type']> = new Set([
  'ALLOWLIST_OUTDATED',
  'CERT_UNAPPROVED',
  'NO_DSF_ADMIN',
]);

const ADMIN_COUNTS: ReadonlyArray<readonly [string, TranslationKey]> = [
  ['approvals', 'noticeAdminApprovals'],
  ['siteRemovals', 'noticeAdminSiteRemovals'],
  ['promotions', 'noticeAdminPromotions'],
  ['certRequests', 'noticeAdminCertRequests'],
  ['totpResets', 'noticeAdminTotpResets'],
  ['bundleRestores', 'noticeAdminBundleRestores'],
];

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/** Array.prototype.sort is stable: the server order is kept within a severity. */
export function sortNotices(notices: readonly Notice[]): Notice[] {
  return [...notices].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}

export function noticeText(
  notice: Notice,
  t: Translate,
  lang: 'de' | 'en',
  siteLabel?: string | null,
): { title: string; body: string | null } {
  const other = lang === 'de' ? 'en' : 'de';
  const p = notice.params;
  let title = '';
  let body: string | null = null;
  switch (notice.type) {
    case 'ANNOUNCEMENT':
      title = notice.title?.[lang] || notice.title?.[other] || '';
      body = notice.body?.[lang] || notice.body?.[other] || null;
      break;
    case 'ALLOWLIST_OUTDATED': {
      const names = [...list(p.hrp), ...list(p.dms)];
      const more = Number(p.more) || 0;
      if (p.fetched === undefined) title = t('noticeAllowListNever');
      else if (names.length > 0) {
        const joined = names.join(', ') + (more > 0 ? ` ${t('noticeMore', { n: more })}` : '');
        title = t('noticeAllowListHrp', { names: joined });
      } else title = t('noticeAllowListOutdated');
      break;
    }
    case 'CERT_UNAPPROVED': {
      const subject = String(p.subject ?? '');
      if (subject === '') title = t(p.pending ? 'noticeCertPendingAny' : 'noticeCertUnapprovedAny');
      else title = t(p.pending ? 'noticeCertPending' : 'noticeCertUnapproved', { subject });
      break;
    }
    case 'NO_DSF_ADMIN':
      title = t('noticeNoDsfAdmin');
      break;
    case 'ADMIN_PENDING':
      title = t('noticeAdminPending', {
        items: ADMIN_COUNTS.filter(([param]) => Number(p[param]) > 0)
          .map(([param, key]) => t(key, { n: Number(p[param]) }))
          .join(', '),
      });
      break;
  }
  if (siteLabel && SITE_SCOPED.has(notice.type)) {
    title = t('noticeSite', { site: siteLabel, text: title });
  }
  return { title, body };
}
