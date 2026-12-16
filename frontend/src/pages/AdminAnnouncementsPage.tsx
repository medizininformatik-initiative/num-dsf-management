/**
 * AdminAnnouncementsPage.tsx – /app/admin/announcements: write, edit and
 * withdraw the operator announcements shown to users after login. The list is
 * grouped by status (active, scheduled, expired, withdrawn); the form has a
 * live preview; withdrawing is confirmed in the step-up dialog.
 * Dependencies: announcementsApi, AnnouncementForm, StepUpConfirmDialog,
 * AdminPageHeader, StatusPill, Button, Icon, Skeleton, useMe,
 * useToastMutation, lib/dateUtils, i18n store, tanstack-query.
 */
import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  announcementsApi,
  type Announcement,
  type AnnouncementStatus,
} from '../api/announcements.api';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import { AnnouncementForm } from '../components/admin/AnnouncementForm';
import { StepUpConfirmDialog } from '../components/admin/StepUpConfirmDialog';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { useMe } from '../hooks/useMe';
import { useToastMutation } from '../hooks/useToastMutation';
import { formatDateTime } from '../lib/dateUtils';
import { useI18n } from '../stores/i18n.store';

const GROUPS: ReadonlyArray<{
  status: AnnouncementStatus;
  heading:
    | 'announceGroupActive'
    | 'announceGroupScheduled'
    | 'announceGroupExpired'
    | 'announceGroupWithdrawn';
}> = [
  { status: 'ACTIVE', heading: 'announceGroupActive' },
  { status: 'SCHEDULED', heading: 'announceGroupScheduled' },
  { status: 'EXPIRED', heading: 'announceGroupExpired' },
  { status: 'WITHDRAWN', heading: 'announceGroupWithdrawn' },
];

type FormState = { mode: 'closed' } | { mode: 'new' } | { mode: 'edit'; item: Announcement };

export function AdminAnnouncementsPage() {
  const { t, lang } = useI18n();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState>({ mode: 'closed' });
  const [withdrawing, setWithdrawing] = useState<Announcement | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const { data: items, isLoading } = useQuery({
    queryKey: ['admin', 'announcements'],
    queryFn: announcementsApi.list,
    staleTime: 15_000,
  });

  const withdraw = useToastMutation({
    mutationFn: (vars: { id: string; totpCode?: string }) =>
      announcementsApi.withdraw(vars.id, vars.totpCode),
    successMessage: t('announceWithdrawnToast'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'announcements'] });
      // The admin's own banner shows announcements too.
      void qc.invalidateQueries({ queryKey: ['notices'] });
    },
    errorFallback: t('genericActionFailed'),
  });

  if (me && !me.isAdmin) return <Navigate to="/app" replace />;

  function closeWithdraw() {
    setWithdrawing(null);
    setTotpCode('');
  }

  const title = (a: Announcement) => (lang === 'de' ? a.title_de : a.title_en);

  return (
    <div className="flex-1 overflow-y-auto">
      <AdminPageHeader
        title={t('announcementsTitle')}
        subtitle={t('announcementsSubtitle')}
        actions={
          form.mode === 'closed' ? (
            <Button size="sm" onClick={() => setForm({ mode: 'new' })}>
              <Icon name="add" size={16} />
              {t('announceNew')}
            </Button>
          ) : undefined
        }
      />

      <div className="space-y-6 px-6 py-6 sm:px-8">
        {form.mode !== 'closed' && (
          <AnnouncementForm
            key={form.mode === 'edit' ? form.item.id : 'new'}
            initial={form.mode === 'edit' ? form.item : undefined}
            onDone={() => setForm({ mode: 'closed' })}
          />
        )}

        {isLoading && (
          <div className="surface-card p-5">
            <Skeleton lines={3} />
          </div>
        )}
        {!isLoading && items && items.length === 0 && (
          <p className="surface-card p-5 text-sm text-[color:var(--text-muted)]">
            {t('announceEmpty')}
          </p>
        )}

        {items &&
          GROUPS.map(({ status, heading }) => {
            const group = items.filter((a) => a.status === status);
            if (group.length === 0) return null;
            return (
              <section key={status} aria-label={t(heading)} className="space-y-2">
                <h2 className="text-sm font-semibold text-[color:var(--text-secondary)]">
                  {t(heading)} ({group.length})
                </h2>
                <ul className="flex flex-col gap-3">
                  {group.map((a) => (
                    <li
                      key={a.id}
                      className="surface-card flex flex-wrap items-start justify-between gap-3 p-4"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[color:var(--text-primary)]">
                            {title(a)}
                          </span>
                          <StatusPill
                            tone={
                              a.severity === 'URGENT'
                                ? 'danger'
                                : a.severity === 'IMPORTANT'
                                  ? 'warning'
                                  : 'info'
                            }
                          >
                            {t(
                              a.severity === 'URGENT'
                                ? 'announceSeverityUrgent'
                                : a.severity === 'IMPORTANT'
                                  ? 'announceSeverityImportant'
                                  : 'announceSeverityNormal',
                            )}
                          </StatusPill>
                          <StatusPill>
                            {t(
                              a.audience === 'ALL'
                                ? 'announceAudienceAll'
                                : a.audience === 'SITES'
                                  ? 'announceAudienceSites'
                                  : 'announceAudienceAdmins',
                            )}
                          </StatusPill>
                        </div>
                        <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                          {formatDateTime(a.starts_at, lang)}
                          {' – '}
                          {a.ends_at ? formatDateTime(a.ends_at, lang) : t('announceNoEnd')}
                          {' · '}
                          {a.created_by}
                        </p>
                      </div>
                      {(a.status === 'ACTIVE' || a.status === 'SCHEDULED') && (
                        <div className="flex shrink-0 gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setForm({ mode: 'edit', item: a })}
                          >
                            {t('edit')}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="text-danger-fg"
                            onClick={() => {
                              setTotpCode('');
                              setWithdrawing(a);
                            }}
                          >
                            {t('announceWithdraw')}
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
      </div>

      <StepUpConfirmDialog
        open={withdrawing !== null}
        title={t('announceWithdrawTitle')}
        subtitle={withdrawing ? title(withdrawing) : undefined}
        message={t('announceWithdrawBody')}
        confirmLabel={t('announceWithdraw')}
        destructive
        pending={withdraw.isPending}
        totpCode={totpCode}
        onTotpCodeChange={setTotpCode}
        onConfirm={(code) => {
          if (!withdrawing) return;
          withdraw.mutate(
            { id: withdrawing.id, ...(code !== undefined ? { totpCode: code } : {}) },
            { onSuccess: closeWithdraw, onError: () => setTotpCode('') },
          );
        }}
        onCancel={closeWithdraw}
      />
    </div>
  );
}
