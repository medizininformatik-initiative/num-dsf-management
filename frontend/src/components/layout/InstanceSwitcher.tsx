/**
 * InstanceSwitcher.tsx – the sidebar's instance list: each row is a select
 * button (aria-current on the active instance) next to a separate pin toggle
 * (aria-pressed; pinned instances sort first and are remembered in
 * localStorage; on hover-capable screens the toggle shows on hover, focus or
 * when pinned), plus "New instance". Rows match the navigation rows: 36 px,
 * 13 px type, the accent pill on the active instance. Instances sort
 * alphabetically by label (pinned group first); for admins the instances they own
 * come first, followed by a divider and the rest; with more than 5 instances a
 * search field filters the list by label (Escape clears). Not shown in the rail.
 * Dependencies: canvas.store, i18n.store, useInstance, useMe, react-router-dom,
 * sidebarStyles, ui/Icon, ui/Button, InstanceCreateModal.
 */
import { useId, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useCanvasStore } from '../../stores/canvas.store';
import { useI18n } from '../../stores/i18n.store';
import { useInstances, type InstanceRow } from '../../hooks/useInstance';
import { useMe } from '../../hooks/useMe';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/Button';
import { InstanceCreateModal } from '../modals/InstanceCreateModal';
import { ACTIVE, ROW_FOCUS, SECTION_HEADER, SIDEBAR_TEXT } from './sidebarStyles';

/** The search field only appears for lists longer than this. */
const SEARCH_THRESHOLD = 5;

const PINNED_KEY = 'dsf-pinned-instances';

/** Routes whose content does not depend on the selected instance. */
const NOT_INSTANCE_SCOPED = /^\/app\/(help|admin|map|marketplace|resources)(\/|$)/;

function readPinned(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PINNED_KEY) || '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function InstanceSwitcher({ onNavigate }: { onNavigate?: () => void }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { data: instances = [] } = useInstances();
  const { data: me } = useMe();
  const activeInstanceId = useCanvasStore((s) => s.activeInstanceId);
  const setActiveInstance = useCanvasStore((s) => s.setActiveInstance);
  const [showCreate, setShowCreate] = useState(false);
  const [query, setQuery] = useState('');
  const [pinnedIds, setPinnedIds] = useState(readPinned);
  const headingId = useId();

  function togglePin(id: string) {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id];
      localStorage.setItem(PINNED_KEY, JSON.stringify(next));
      return next;
    });
  }

  function select(id: string) {
    setActiveInstance(id);
    navigate('/app');
    onNavigate?.();
  }

  // The selection only marks the instance where the page shows it; on the
  // network-wide and general pages it would compete with the current nav item.
  const instanceScoped = !NOT_INSTANCE_SCOPED.test(pathname);

  // Pinned instances first, each group alphabetical by label.
  const sorted = [...instances].sort(
    (a, b) =>
      Number(pinnedIds.includes(b.id)) - Number(pinnedIds.includes(a.id)) ||
      a.label.localeCompare(b.label, lang, { sensitivity: 'base', numeric: true }),
  );
  const showSearch = instances.length > SEARCH_THRESHOLD;
  const needle = showSearch ? query.trim().toLowerCase() : '';
  const visible = needle ? sorted.filter((i) => i.label.toLowerCase().includes(needle)) : sorted;

  // Admins see the instances they own first, a divider, then the rest.
  const ownedRows = me?.isAdmin ? visible.filter((i) => i.is_owner === true) : [];
  const otherRows = me?.isAdmin ? visible.filter((i) => i.is_owner !== true) : visible;

  function renderRow(inst: InstanceRow) {
    const isPinned = pinnedIds.includes(inst.id);
    const isActive = inst.id === activeInstanceId && instanceScoped;
    return (
      <li
        key={inst.id}
        className={`group flex h-9 items-center rounded-control transition-colors duration-short ease-standard ${
          isActive
            ? ACTIVE
            : 'text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]'
        }`}
      >
        <button
          type="button"
          onClick={() => select(inst.id)}
          title={inst.label}
          aria-current={isActive ? 'true' : undefined}
          className={`h-full min-w-0 flex-1 truncate rounded-control pl-[10px] text-left ${SIDEBAR_TEXT} ${
            isActive ? 'font-semibold' : 'font-medium'
          } ${ROW_FOCUS}`}
        >
          {inst.label}
        </button>
        <button
          type="button"
          onClick={() => togglePin(inst.id)}
          aria-pressed={isPinned}
          aria-label={t('shellPinInstance', { label: inst.label })}
          title={t(isPinned ? 'shellUnpin' : 'shellPinToTop')}
          className={`press-effect mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-control hover:bg-black/5 focus-visible:opacity-100 group-hover:opacity-100 dark:hover:bg-white/10 ${
            isPinned
              ? 'text-warning-fg'
              : 'text-[color:var(--text-muted)] [@media(hover:hover)]:opacity-0'
          } ${ROW_FOCUS}`}
        >
          <Icon name="push_pin" size={16} filled={isPinned} />
        </button>
      </li>
    );
  }

  return (
    <section aria-labelledby={headingId} className="shrink-0 animate-fade-in px-3 pb-3 pt-1">
      <div className="mb-1 flex h-7 items-center justify-between gap-2 pl-[10px]">
        <h2 id={headingId} className={SECTION_HEADER}>
          {t('instances')}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowCreate(true)}
          className="min-h-0 px-2 py-1 text-xs font-medium text-[color:var(--primary)]"
        >
          <Icon name="add" size={14} />
          {t('newInstance')}
        </Button>
      </div>
      {showSearch && (
        <div className="relative mb-1">
          <Icon
            name="search"
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[color:var(--text-muted)]"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                setQuery('');
              }
            }}
            placeholder={t('searchInstances')}
            aria-label={t('searchInstances')}
            className="h-8 w-full rounded-control border border-[color:var(--border)] bg-[color:var(--bg-input)] pl-8 pr-2 text-[13px] text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:border-[color:var(--focus-ring)] focus:outline-none focus:ring-[3px] focus:ring-primary/20 dark:focus:ring-brand-400/30 [&::-webkit-search-cancel-button]:hidden"
          />
        </div>
      )}
      {needle && visible.length === 0 && (
        <p className="px-[10px] py-1 text-[13px] text-[color:var(--text-muted)]">
          {t('searchInstancesNoMatch')}
        </p>
      )}
      <div className="flex max-h-[200px] flex-col gap-0.5 overflow-y-auto">
        {ownedRows.length > 0 && otherRows.length > 0 ? (
          <>
            <ul aria-label={t('shellOwnInstancesLabel')} className="flex flex-col gap-0.5">
              {ownedRows.map(renderRow)}
            </ul>
            <div
              role="separator"
              className="mx-[10px] my-1 border-t border-[color:var(--border)]"
            />
            <ul aria-label={t('shellOtherInstancesLabel')} className="flex flex-col gap-0.5">
              {otherRows.map(renderRow)}
            </ul>
          </>
        ) : (
          <ul className="flex flex-col gap-0.5">{visible.map(renderRow)}</ul>
        )}
      </div>
      <InstanceCreateModal open={showCreate} onClose={() => setShowCreate(false)} />
    </section>
  );
}
