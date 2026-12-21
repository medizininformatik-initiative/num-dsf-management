/**
/**
 * NoticeItem.tsx – one login notice with severity icon, title, one sentence, a
 * link button and a close button (snooze for STATE, dismiss for good for
 * EVENT). As banner (URGENT) it keeps the severity fill and is announced as an
 * alert; in the bell popover it is a plain row in the popover styling with the
 * severity icon colour. The entrance animation is dropped under reduced motion.
 * Dependencies: notices.api types, noticeText, Icon, i18n store, react-router.
 */
import { Link } from 'react-router-dom';
import type { Notice, NoticeSeverity } from '../../api/notices.api';
import { useI18n } from '../../stores/i18n.store';
import { Icon } from '../ui/Icon';
import { noticeText } from './noticeText';

const TONE: Record<NoticeSeverity, { box: string; iconClass: string; icon: string }> = {
  URGENT: {
    box: 'border-danger-border bg-danger-surface text-danger-fg',
    iconClass: 'text-danger-fg',
    icon: 'gpp_bad',
  },
  IMPORTANT: {
    box: 'border-warning-border bg-warning-surface text-warning-fg',
    iconClass: 'text-warning-fg',
    icon: 'warning',
  },
  NORMAL: {
    box: 'border-info-border bg-info-surface text-info-fg',
    iconClass: 'text-info-fg',
    icon: 'info',
  },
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

interface Props {
  notice: Notice;
  onDismiss: (key: string) => void;
  /** Label of the active site, prefixed to site-scoped notices. */
  siteLabel?: string | null;
  /** 'banner' announces URGENT as alert; 'row' is the plain popover entry. */
  variant?: 'banner' | 'row';
}

export function NoticeItem({ notice, onDismiss, siteLabel, variant = 'banner' }: Props) {
  const { t, lang } = useI18n();
  const tone = TONE[notice.severity];
  const { title, body } = noticeText(notice, t, lang, siteLabel);

  const closeLabel = notice.kind === 'STATE' ? t('noticeSnooze') : t('noticeDismissForever');
  const linkClass = `press-effect shrink-0 rounded-control px-2 py-1 font-semibold underline ${FOCUS}`;
  const boxClass =
    variant === 'banner'
      ? `rounded-control border px-3 py-2 ${tone.box}`
      : 'rounded-control px-2 py-1.5 text-[color:var(--text-primary)]';
  const role =
    variant === 'banner' ? (notice.severity === 'URGENT' ? 'alert' : 'status') : undefined;

  return (
    <div
      role={role}
      data-testid="notice-item"
      className={`animate-list-item-in motion-reduce:animate-none flex flex-wrap items-center gap-x-3 gap-y-1 text-sm ${boxClass}`}
    >
      <Icon
        name={tone.icon}
        size={20}
        className={`shrink-0 ${variant === 'row' ? tone.iconClass : ''}`}
      />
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
