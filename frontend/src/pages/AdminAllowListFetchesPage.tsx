/**
 * AdminAllowListFetchesPage.tsx – which active sites have obtained the current
 * allow list: count chips that double as a status filter (preselectable with
 * ?status=never|outdated|current), a text filter on name/identifier and one
 * row per site with version, channel and time of its last fetch. A site name
 * opens that site's instance on the canvas.
 * Dependencies: useAllowListFetches, canvas.store, i18n store, dateUtils,
 *               AdminPageHeader, StatusPill, Skeleton, Button.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAllowListFetches } from '../hooks/useAdmin';
import type { SiteFetchRow, SiteFetchStatus } from '../api/admin.api';
import { useCanvasStore } from '../stores/canvas.store';
import { useI18n } from '../stores/i18n.store';
import { formatDateTime } from '../lib/dateUtils';
import type { StatusTone } from '../lib/statusColors';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import { StatusPill } from '../components/ui/StatusPill';
import { Skeleton } from '../components/ui/Skeleton';
import { Button } from '../components/ui/Button';

type Filter = 'all' | Lowercase<SiteFetchStatus>;

const FILTERS: Filter[] = ['all', 'never', 'outdated', 'current'];
const STATUS_TONE: Record<SiteFetchStatus, StatusTone> = {
  NEVER: 'danger',
  OUTDATED: 'warning',
  CURRENT: 'success',
};
const STATUS_LABEL = {
  NEVER: 'fetchesStatusNever',
  OUTDATED: 'fetchesStatusOutdated',
  CURRENT: 'fetchesStatusCurrent',
} as const;
const URGENCY_LABEL = {
  URGENT: 'fetchesUrgencyUrgent',
  IMPORTANT: 'fetchesUrgencyImportant',
  NORMAL: 'fetchesUrgencyNormal',
} as const;
const FILTER_LABEL = {
  all: 'fetchesFilterAll',
  never: STATUS_LABEL.NEVER,
  outdated: STATUS_LABEL.OUTDATED,
  current: STATUS_LABEL.CURRENT,
} as const;

function parseFilter(value: string | null): Filter {
  return FILTERS.find((f) => f === value) ?? 'all';
}

export function AdminAllowListFetchesPage() {
  const { t, lang } = useI18n();
  const setActiveInstance = useCanvasStore((s) => s.setActiveInstance);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const filter = parseFilter(params.get('status'));
  const { data, isLoading, isError, refetch } = useAllowListFetches();

  const sites = useMemo(() => data?.sites ?? [], [data]);
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: sites.length, never: 0, outdated: 0, current: 0 };
    for (const s of sites) c[s.status.toLowerCase() as Filter] += 1;
    return c;
  }, [sites]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sites.filter(
      (s) =>
        (filter === 'all' || s.status.toLowerCase() === filter) &&
        (!q || s.name.toLowerCase().includes(q) || s.organizationId.toLowerCase().includes(q)),
    );
  }, [sites, filter, query]);

  function selectFilter(next: Filter) {
    setParams(next === 'all' ? {} : { status: next }, { replace: true });
  }

  function viaLabel(row: SiteFetchRow): string {
    if (row.via === 'DSF') return t('fetchesViaDsf');
    if (row.via === 'PORTAL') return t('fetchesViaPortal');
    return t('fetchesNever');
  }

  function lastMailCell(row: SiteFetchRow) {
    const m = row.lastMail;
    if (m) {
      const parts = [
        `v${m.version}`,
        t(URGENCY_LABEL[m.urgency]),
        formatDateTime(m.mailedAt, lang),
      ];
      if (m.remindersSent > 0) parts.push(t('fetchesReminder', { n: m.remindersSent }));
      return parts.join(' · ');
    }
    if (!row.hasContacts) {
      return <span className="font-medium text-warning-fg">{t('fetchesNoContact')}</span>;
    }
    return t('fetchesNever');
  }

  return (
    <div className="flex-1 overflow-y-auto" data-testid="admin-allow-list-fetches">
      <AdminPageHeader
        title={t('fetchesTitle')}
        subtitle={
          data
            ? data.currentVersion === null
              ? t('fetchesNoVersion')
              : t('fetchesCurrentVersion', { n: data.currentVersion })
            : t('fetchesSubtitle')
        }
      />
      <div className="space-y-4 px-6 py-6 sm:px-8">
        <p className="text-sm text-[color:var(--text-muted)]">{t('fetchesNote')}</p>

        {isLoading ? (
          <div className="surface-card p-5">
            <Skeleton lines={4} />
          </div>
        ) : isError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-card border border-danger-border bg-danger-surface p-4"
          >
            <span className="text-sm text-danger-fg">{t('fetchesLoadFailed')}</span>
            <Button size="sm" variant="secondary" onClick={() => void refetch()}>
              {t('fetchesRetry')}
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label={t('fetchesStatusFilterAria')}
                className="flex flex-wrap gap-2"
              >
                {FILTERS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => selectFilter(f)}
                    className={`press-effect inline-flex min-h-8 items-center gap-1.5 rounded-control border px-3 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)] ${
                      filter === f
                        ? 'border-[color:var(--accent)] bg-[color:var(--bg-hover)] text-[color:var(--text-primary)]'
                        : 'border-[color:var(--border)] text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)]'
                    }`}
                  >
                    {t(FILTER_LABEL[f])}
                    <span className="tabular-nums">{counts[f]}</span>
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={t('fetchesSearch')}
                placeholder={t('fetchesSearchPlaceholder')}
                className="min-h-8 min-w-[12rem] flex-1 rounded-control border border-[color:var(--border)] bg-transparent px-3 text-sm sm:max-w-xs"
              />
            </div>

            {visible.length === 0 ? (
              <p className="surface-card p-5 text-sm italic text-[color:var(--text-muted)]">
                {t('fetchesEmpty')}
              </p>
            ) : (
              <div className="surface-card overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[color:var(--border)] text-xs text-[color:var(--text-muted)]">
                      <th className="px-4 py-2 font-semibold">{t('fetchesColStatus')}</th>
                      <th className="px-4 py-2 font-semibold">{t('fetchesColSite')}</th>
                      <th className="px-4 py-2 font-semibold">{t('fetchesColVersion')}</th>
                      <th className="px-4 py-2 font-semibold">{t('fetchesColVia')}</th>
                      <th className="px-4 py-2 font-semibold">{t('fetchesColFetchedAt')}</th>
                      <th className="px-4 py-2 font-semibold">{t('fetchesColLastMail')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((s) => (
                      <tr
                        key={s.instanceId}
                        data-testid="fetch-row"
                        className="border-b border-[color:var(--border)] last:border-b-0"
                      >
                        <td className="px-4 py-2">
                          <StatusPill tone={STATUS_TONE[s.status]}>
                            {t(STATUS_LABEL[s.status])}
                          </StatusPill>
                        </td>
                        <td className="px-4 py-2">
                          <Link
                            to="/app"
                            onClick={() => setActiveInstance(s.instanceId)}
                            aria-label={t('fetchesOpenSite', { name: s.name })}
                            className="font-medium text-primary hover:underline dark:text-brand-400"
                          >
                            {s.name}
                          </Link>
                          <div className="text-xs text-[color:var(--text-muted)]">
                            {s.organizationId}
                          </div>
                        </td>
                        <td className="px-4 py-2 tabular-nums">
                          {s.lastVersion === null ? t('fetchesNever') : `v${s.lastVersion}`}
                        </td>
                        <td className="px-4 py-2">{viaLabel(s)}</td>
                        <td className="px-4 py-2">
                          {s.fetchedAt ? formatDateTime(s.fetchedAt, lang) : t('fetchesNever')}
                        </td>
                        <td className="px-4 py-2" data-testid="fetch-last-mail">
                          {lastMailCell(s)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
