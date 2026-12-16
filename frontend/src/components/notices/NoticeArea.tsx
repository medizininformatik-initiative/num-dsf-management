/**
 * NoticeArea.tsx – the login notices under the incident banner: URGENT first,
 * at most three visible, the rest behind a "+n more" button. Renders nothing
 * while loading, on error or without notices.
 * Dependencies: useNotices, NoticeItem, i18n store.
 */
import { useState } from 'react';
import { useDismissNotice, useNotices } from '../../hooks/useNotices';
import { useI18n } from '../../stores/i18n.store';
import type { NoticeSeverity } from '../../api/notices.api';
import { NoticeItem } from './NoticeItem';

const MAX_VISIBLE = 3;
const RANK: Record<NoticeSeverity, number> = { URGENT: 0, IMPORTANT: 1, NORMAL: 2 };

export function NoticeArea({ instanceId }: { instanceId: string | null }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const { data } = useNotices(instanceId);
  const dismiss = useDismissNotice(instanceId);
  if (!data || data.length === 0) return null;

  // Array.prototype.sort is stable: the server order is kept within a severity.
  const sorted = [...data].sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  const shown = expanded ? sorted : sorted.slice(0, MAX_VISIBLE);
  const hidden = sorted.length - shown.length;

  return (
    <div data-testid="notice-area" className="flex shrink-0 flex-col gap-2 px-4 pt-3 xl:px-6">
      {shown.map((n) => (
        <NoticeItem key={n.key} notice={n} onDismiss={(k) => dismiss.mutate(k)} />
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="press-effect self-start rounded-control px-2 py-1 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]"
        >
          {t('noticeMore', { n: hidden })}
        </button>
      )}
    </div>
  );
}
