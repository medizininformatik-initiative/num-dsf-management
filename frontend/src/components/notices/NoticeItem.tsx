/**
 * NoticeItem.tsx – one login notice: tone by severity (URGENT danger,
 * IMPORTANT warning, NORMAL info), icon, title, one sentence, a link button and
 * a close button (snooze for STATE, dismiss for good for EVENT). URGENT is
 * announced as an alert, the rest as status. The entrance animation is dropped
 * under reduced motion.
 * Dependencies: notices.api types, Icon, i18n store, react-router.
 */
import { Link } from 'react-router-dom';
import type { Notice, NoticeSeverity } from '../../api/notices.api';
import type { TranslationKey } from '../../i18n/en';
import { useI18n } from '../../stores/i18n.store';
import { Icon } from '../ui/Icon';

const TONE: Record<NoticeSeverity, { box: string; icon: string }> = {
  URGENT: { box: 'border-danger-border bg-danger-surface text-danger-fg', icon: 'gpp_bad' },
  IMPORTANT: { box: 'border-warning-border bg-warning-surface text-warning-fg', icon: 'warning' },
  NORMAL: { box: 'border-info-border bg-info-surface text-info-fg', icon: 'info' },
};

const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]';

/** Only http(s) addresses may become an external link; anything else is not rendered. */
function isWebUrl(link: string): boolean {
  try {
    const { protocol } = new URL(link);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const ADMIN_COUNTS: ReadonlyArray<readonly [string, TranslationKey]> = [
  ['approvals', 'noticeAdminApprovals'],
  ['siteRemovals', 'noticeAdminSiteRemovals'],
  ['promotions', 'noticeAdminPromotions'],
  ['certRequests', 'noticeAdminCertRequests'],
  ['totpResets', 'noticeAdminTotpResets'],
  ['bundleRestores', 'noticeAdminBundleRestores'],
];

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

interface Props {
  notice: Notice;
  onDismiss: (key: string) => void;
}

export function NoticeItem({ notice, onDismiss }: Props) {
  const { t, lang } = useI18n();
  const tone = TONE[notice.severity];
  const other = lang === 'de' ? 'en' : 'de';
  const p = notice.params;

  let title: string;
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

  const closeLabel = notice.kind === 'STATE' ? t('noticeSnooze') : t('noticeDismissForever');
  const linkClass = `press-effect shrink-0 rounded-control px-2 py-1 font-semibold underline ${FOCUS}`;

  return (
    <div
      role={notice.severity === 'URGENT' ? 'alert' : 'status'}
      data-testid="notice-item"
      className={`animate-list-item-in motion-reduce:animate-none flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control border px-3 py-2 text-sm ${tone.box}`}
    >
      <Icon name={tone.icon} size={20} className="shrink-0" />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">{title}</span>
        {body && <span className="ml-1.5">{body}</span>}
      </p>
      {notice.link &&
        (notice.link.startsWith('/') ? (
          <Link to={notice.link} className={linkClass}>
            {t('noticeOpen')}
          </Link>
        ) : (
          isWebUrl(notice.link) && (
            <a href={notice.link} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {t('noticeOpen')}
            </a>
          )
        ))}
      <button
        type="button"
        title={closeLabel}
        aria-label={closeLabel}
        onClick={() => onDismiss(notice.key)}
        className={`press-effect flex shrink-0 items-center rounded-control p-1 ${FOCUS}`}
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}
