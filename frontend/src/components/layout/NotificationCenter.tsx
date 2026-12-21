/**
 * NotificationCenter.tsx – Bell button with the unread count and a popover
 * listing the notification history (newest first). The popover grows from the
 * bell on thin glass and leaves faster; focus moves into it on open, Escape
 * returns to the bell, an outside click or focus leaving closes it.
 * The popover starts with the login notices of the active site (all
 * severities, each closable) above the history; the badge counts both and turns
 * red when a notice is URGENT or IMPORTANT. Opening it never dismisses notices.
 * Dependencies: notification.store, canvas.store, useNotices, useInstance,
 * NoticeItem, i18n.store, lib/dateUtils, usePopover, PopoverPanel, ui/Icon,
 * ui/Button.
 */
import { useEffect, useId, useRef, type CSSProperties } from 'react';
import { useNotificationStore } from '../../stores/notification.store';
import { useCanvasStore } from '../../stores/canvas.store';
import { useDismissNotice, useNotices } from '../../hooks/useNotices';
import { useInstance } from '../../hooks/useInstance';
import { NoticeItem } from '../notices/NoticeItem';
import { sortNotices } from '../notices/noticeText';
import { useI18n } from '../../stores/i18n.store';
import { relTime } from '../../lib/dateUtils';
import { usePopover } from './usePopover';
import { PopoverPanel } from './Popover';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/Button';

const TYPE_ICON: Record<string, { icon: string; className: string }> = {
  success: { icon: 'check_circle', className: 'text-success-fg' },
  error: { icon: 'error', className: 'text-danger-fg' },
  info: { icon: 'info', className: 'text-info-fg' },
};

export function NotificationCenter() {
  const { notifications, unread, markAllRead, clear } = useNotificationStore();
  const { t } = useI18n();
  const activeInstanceId = useCanvasStore((s) => s.activeInstanceId);
  const { data: noticeData } = useNotices(activeInstanceId);
  const { data: instance } = useInstance(activeInstanceId);
  const dismiss = useDismissNotice(activeInstanceId);
  const notices = sortNotices(noticeData ?? []);
  const severe = notices.some((n) => n.severity !== 'NORMAL');
  const count = unread + notices.length;
  const popover = usePopover();
  const noticesRef = useRef<HTMLElement>(null);
  const focusAfter = useRef<{ removed: string; next: string | null } | null>(null);

  // A dismissed row leaves the DOM with the focus on it. Hand the focus to the
  // next row's close button, or to the panel, so Escape keeps working.
  useEffect(() => {
    const pending = focusAfter.current;
    if (!pending || notices.some((x) => x.key === pending.removed)) return;
    focusAfter.current = null;
    const buttons = Array.from(
      noticesRef.current?.querySelectorAll<HTMLElement>('[data-notice-close]') ?? [],
    );
    const next = buttons.find((b) => b.getAttribute('data-notice-close') === pending.next);
    (next ?? popover.panelRef.current)?.focus();
  });

  function dismissNotice(key: string) {
    const i = notices.findIndex((x) => x.key === key);
    const neighbour = notices[i + 1] ?? notices[i - 1];
    focusAfter.current = { removed: key, next: neighbour?.key ?? null };
    dismiss.mutate(key);
  }
  const panelId = useId();
  const titleId = useId();

  function handleToggle() {
    if (!popover.open) markAllRead();
    popover.toggle();
  }

  return (
    <div {...popover.rootProps} className="relative">
      <button
        ref={popover.triggerRef}
        type="button"
        onClick={handleToggle}
        aria-label={
          notices.length > 0
            ? t('shellNotificationsOpen', { n: count })
            : unread > 0
              ? t('shellNotificationsUnread', { n: unread })
              : t('ariaNotifications')
        }
        aria-expanded={popover.open}
        aria-controls={panelId}
        className="press-effect relative inline-flex h-8 w-8 items-center justify-center rounded-control text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]"
      >
        <Icon name="notifications" size={18} className="block" />
        {count > 0 && (
          <span
            aria-hidden="true"
            data-testid="bell-badge"
            data-severe={severe || unread > 0 ? 'true' : 'false'}
            className={`absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-2xs font-semibold leading-none text-white ${severe || unread > 0 ? 'bg-error' : 'bg-info-fg'}`}
          >
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>

      <PopoverPanel
        ref={popover.panelRef}
        id={panelId}
        open={popover.open}
        origin="top-right"
        role="region"
        aria-labelledby={titleId}
        className="right-0 top-full mt-2 w-80 overflow-hidden max-sm:fixed max-sm:inset-x-2 max-sm:top-14 max-sm:w-auto"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--border)] py-2 pl-4 pr-2">
          <h2 id={titleId} className="text-sm font-semibold text-[color:var(--text-primary)]">
            {t('notifications')}
          </h2>
          {notifications.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={clear}
              aria-label={t('ariaClearNotifications')}
              className="min-h-0 px-2 py-1"
            >
              {t('clearAll')}
            </Button>
          )}
        </div>
        <div className="max-h-[340px] overflow-y-auto">
          {notices.length > 0 && (
            <section
              ref={noticesRef}
              aria-label={t('noticesTitle')}
              className="border-b border-[color:var(--border)] p-2"
            >
              <h3 className="px-2 pb-1.5 text-2xs font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                {t('noticesTitle')}
              </h3>
              <div className="flex flex-col gap-1.5">
                {notices.map((n) => (
                  <NoticeItem
                    key={n.key}
                    notice={n}
                    variant="row"
                    siteLabel={instance?.label}
                    onDismiss={dismissNotice}
                  />
                ))}
              </div>
            </section>
          )}
          {notifications.length === 0 ? (
            notices.length === 0 && (
              <p className="px-6 py-6 text-center text-xs text-[color:var(--text-muted)]">
                {t('noNotificationsYet')}
              </p>
            )
          ) : (
            <ul>
              {notifications.map((n, i) => {
                const { icon, className } = TYPE_ICON[n.type] ?? TYPE_ICON.info;
                return (
                  <li
                    key={n.id}
                    className="flex animate-list-item-in gap-2.5 border-b border-[color:var(--border)] px-4 py-2.5 last:border-b-0"
                    style={{ '--stagger-index': i } as CSSProperties}
                  >
                    <Icon name={icon} size={14} className={`mt-px shrink-0 ${className}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs leading-snug text-[color:var(--text-primary)]">
                        {n.message}
                      </p>
                      <p className="mt-0.5 text-2xs text-[color:var(--text-muted)]">
                        {relTime(new Date(n.timestamp).toISOString(), t)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverPanel>
    </div>
  );
}
