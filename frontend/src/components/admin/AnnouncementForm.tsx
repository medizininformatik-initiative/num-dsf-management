/**
 * AnnouncementForm.tsx – create or replace an operator announcement: title and
 * text in both languages, optional http(s) link, urgency, audience, start and
 * optional end, a live preview of the banner (NoticeItem, close button inert)
 * and the step-up code. Sends null for an empty link or end and ISO datetimes
 * with offset.
 * Dependencies: React Hook Form, Zod, announcement.schema, announcements.api,
 * NoticeItem, FormField, Select, TotpCodeField, Button, lib/authMode,
 * lib/stepUpCode, useToastMutation, i18n store.
 */
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { announcementsApi, type Announcement } from '../../api/announcements.api';
import type { Notice } from '../../api/notices.api';
import { useToastMutation } from '../../hooks/useToastMutation';
import { needsTotpStepUp } from '../../lib/authMode';
import { isStepUpCodeComplete } from '../../lib/stepUpCode';
import {
  announcementFormSchema,
  toAnnouncementBody,
  type AnnouncementFormValues,
} from '../../schemas/announcement.schema';
import { toLocalInputValue } from '../../schemas/incident.schema';
import { useI18n } from '../../stores/i18n.store';
import { FormField, inputClass } from '../modals/FormField';
import { NoticeItem } from '../notices/NoticeItem';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import { TotpCodeField } from './TotpCodeField';

interface Props {
  /** Set to edit (replace) an existing announcement. */
  initial?: Announcement;
  onDone: () => void;
}

function defaults(a?: Announcement): AnnouncementFormValues {
  return {
    title_de: a?.title_de ?? '',
    title_en: a?.title_en ?? '',
    body_de: a?.body_de ?? '',
    body_en: a?.body_en ?? '',
    link_url: a?.link_url ?? '',
    severity: a?.severity ?? 'NORMAL',
    audience: a?.audience ?? 'ALL',
    starts_at: toLocalInputValue(a ? new Date(a.starts_at) : new Date()),
    ends_at: a?.ends_at ? toLocalInputValue(new Date(a.ends_at)) : '',
  };
}

const noop = () => undefined;
const SEVERITIES = ['NORMAL', 'IMPORTANT', 'URGENT'] as const;
const AUDIENCES = ['ALL', 'SITES', 'ADMINS'] as const;
const SEVERITY_LABEL = {
  NORMAL: 'announceSeverityNormal',
  IMPORTANT: 'announceSeverityImportant',
  URGENT: 'announceSeverityUrgent',
} as const;
const AUDIENCE_LABEL = {
  ALL: 'announceAudienceAll',
  SITES: 'announceAudienceSites',
  ADMINS: 'announceAudienceAdmins',
} as const;

export function AnnouncementForm({ initial, onDone }: Props) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const stepUp = needsTotpStepUp();
  const [totpCode, setTotpCode] = useState('');
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<AnnouncementFormValues>({
    resolver: zodResolver(announcementFormSchema),
    defaultValues: defaults(initial),
  });

  const save = useToastMutation({
    mutationFn: (vars: { values: AnnouncementFormValues; totpCode?: string }) => {
      const body = toAnnouncementBody(vars.values);
      return initial
        ? announcementsApi.update(initial.id, body, vars.totpCode)
        : announcementsApi.create(body, vars.totpCode);
    },
    successMessage: t('announceSavedToast'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'announcements'] });
      // The admin's own banner shows announcements too.
      void qc.invalidateQueries({ queryKey: ['notices'] });
      onDone();
    },
    errorFallback: t('genericActionFailed'),
  });

  const w = watch();
  const preview: Notice = {
    key: 'announcement:preview',
    kind: 'EVENT',
    type: 'ANNOUNCEMENT',
    severity: w.severity,
    params: {},
    title: { de: w.title_de, en: w.title_en },
    body: { de: w.body_de, en: w.body_en },
    ...(w.link_url?.trim() ? { link: w.link_url.trim() } : {}),
  };

  const canSubmit = !save.isPending && (!stepUp || isStepUpCodeComplete(totpCode));

  return (
    <form
      noValidate
      aria-label={initial ? t('announceEditTitle') : t('announceNewTitle')}
      className="surface-card space-y-4 p-5"
      onSubmit={handleSubmit((values) =>
        save.mutate(
          { values, ...(stepUp ? { totpCode } : {}) },
          { onError: () => setTotpCode('') },
        ),
      )}
    >
      <h2 className="text-base font-semibold text-[color:var(--text-primary)]">
        {initial ? t('announceEditTitle') : t('announceNewTitle')}
      </h2>

      <div className="grid gap-4 md:grid-cols-2">
        <FormField label={t('announceTitleDe')} required error={errors.title_de?.message}>
          <input type="text" maxLength={200} className={inputClass} {...register('title_de')} />
        </FormField>
        <FormField label={t('announceTitleEn')} required error={errors.title_en?.message}>
          <input type="text" maxLength={200} className={inputClass} {...register('title_en')} />
        </FormField>
        <FormField label={t('announceBodyDe')} required error={errors.body_de?.message}>
          <textarea
            rows={3}
            maxLength={1000}
            className={`${inputClass} resize-y`}
            {...register('body_de')}
          />
        </FormField>
        <FormField label={t('announceBodyEn')} required error={errors.body_en?.message}>
          <textarea
            rows={3}
            maxLength={1000}
            className={`${inputClass} resize-y`}
            {...register('body_en')}
          />
        </FormField>
      </div>

      <FormField
        label={t('announceLink')}
        hint={t('announceLinkHint')}
        error={errors.link_url?.message}
      >
        <input
          type="text"
          inputMode="url"
          placeholder="https://"
          className={inputClass}
          {...register('link_url')}
        />
      </FormField>

      <div className="grid gap-4 md:grid-cols-2">
        <FormField label={t('announceSeverity')} required>
          <Select {...register('severity')}>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {t(SEVERITY_LABEL[s])}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t('announceAudience')} required>
          <Select {...register('audience')}>
            {AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {t(AUDIENCE_LABEL[a])}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t('announceStartsAt')} required error={errors.starts_at?.message}>
          <input type="datetime-local" className={inputClass} {...register('starts_at')} />
        </FormField>
        <FormField
          label={t('announceEndsAt')}
          hint={t('announceEndsAtHint')}
          error={errors.ends_at?.message}
        >
          <input type="datetime-local" className={inputClass} {...register('ends_at')} />
        </FormField>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-[color:var(--text-secondary)]">
          {t('announcePreview')}
        </p>
        <div data-testid="announcement-preview">
          <NoticeItem notice={preview} onDismiss={noop} />
        </div>
      </div>

      {stepUp && (
        <TotpCodeField
          label={t('totpCodeLabel')}
          value={totpCode}
          onChange={setTotpCode}
          hint={t('totpDigitsRequired')}
        />
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={!canSubmit} aria-busy={save.isPending || undefined}>
          {initial ? t('announceSave') : t('announcePublish')}
        </Button>
      </div>
    </form>
  );
}
