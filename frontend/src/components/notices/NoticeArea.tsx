/**
 * NoticeArea.tsx – the URGENT login notices above the page content, at most two.
 * Every other notice (and any URGENT beyond two) lives in the bell popover.
 * The strip around the banners uses the same bar surface (glass-chrome) as the top bar and page headers, so header, banners and page header read as one block. Renders nothing while
 * loading, on error or without urgent notices.
 * Dependencies: useNotices, useInstance, NoticeItem, noticeText.
 */
import { useDismissNotice, useNotices } from '../../hooks/useNotices';
import { useInstance } from '../../hooks/useInstance';
import { NoticeItem } from './NoticeItem';
import { sortNotices } from './noticeText';

export const MAX_BANNERS = 2;

export function NoticeArea({ instanceId }: { instanceId: string | null }) {
  const { data } = useNotices(instanceId);
  const { data: instance } = useInstance(instanceId);
  const dismiss = useDismissNotice(instanceId);
  const urgent = sortNotices(data ?? [])
    .filter((n) => n.severity === 'URGENT')
    .slice(0, MAX_BANNERS);
  if (urgent.length === 0) return null;

  return (
    <div
      data-testid="notice-area"
      className="glass-chrome flex shrink-0 flex-col gap-2 px-4 py-3 xl:px-6"
    >
      {urgent.map((n) => (
        <NoticeItem
          key={n.key}
          notice={n}
          siteLabel={instance?.label}
          onDismiss={(k) => dismiss.mutate(k)}
        />
      ))}
    </div>
  );
}
