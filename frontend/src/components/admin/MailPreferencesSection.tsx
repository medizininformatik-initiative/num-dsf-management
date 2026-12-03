/**
 * MailPreferencesSection.tsx – "Notifications" on the admin's Security page:
 * one checkbox per switchable e-mail event (new request, reminder, first
 * approval, result). A switch that would leave no admin receiving a guarded
 * event is refused by the backend (409 LAST_RECIPIENT) and shows an inline note.
 * Dependencies: meMailPreferences.api, tanstack/react-query, auth store,
 * getErrorCode, FormField (checkboxClass), i18n store, sonner.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  meMailPreferencesApi,
  type AdminMailEvent,
  type MailPreferences,
} from '../../api/meMailPreferences.api';
import { getErrorCode, getErrorMessage } from '../../lib/getErrorMessage';
import { useAuthStore } from '../../stores/auth.store';
import { useI18n } from '../../stores/i18n.store';
import { checkboxClass } from '../modals/FormField';
import type { TranslationKey } from '../../i18n/en';

const MAIL_PREFERENCES_KEY = ['me', 'mail-preferences'] as const;

const EVENTS: { event: AdminMailEvent; labelKey: TranslationKey }[] = [
  { event: 'NEW_REQUEST', labelKey: 'mailPrefNewRequest' },
  { event: 'REMINDER', labelKey: 'mailPrefReminder' },
  { event: 'FIRST_APPROVAL', labelKey: 'mailPrefFirstApproval' },
  { event: 'RESULT', labelKey: 'mailPrefResult' },
];

export function MailPreferencesSection() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const [lastRecipient, setLastRecipient] = useState(false);

  const prefs = useQuery({
    queryKey: MAIL_PREFERENCES_KEY,
    queryFn: meMailPreferencesApi.get,
    enabled: isAuthenticated,
    staleTime: 60_000,
  });

  const mutation = useMutation({
    mutationFn: ({ event, enabled }: { event: AdminMailEvent; enabled: boolean }) =>
      meMailPreferencesApi.set(event, enabled),
    onMutate: () => setLastRecipient(false),
    onSuccess: (next: MailPreferences) => {
      queryClient.setQueryData(MAIL_PREFERENCES_KEY, next);
      toast.success(t('mailPrefSaved'));
    },
    onError: (err) => {
      if (getErrorCode(err) === 'LAST_RECIPIENT') setLastRecipient(true);
      else toast.error(getErrorMessage(err, t('mailPrefSaveFailed')));
    },
  });

  if (!prefs.data) return null;

  return (
    <section
      className="space-y-3 rounded-card border border-[color:var(--border)] p-4"
      data-testid="mail-preferences"
    >
      <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">
        {t('mailPrefTitle')}
      </h2>
      <p className="text-sm text-[color:var(--text-secondary)]">{t('mailPrefIntro')}</p>
      <ul className="space-y-2">
        {EVENTS.map(({ event, labelKey }) => (
          <li key={event}>
            <label className="flex items-center gap-2 text-sm text-[color:var(--text-primary)]">
              <input
                type="checkbox"
                className={checkboxClass}
                checked={prefs.data[event]}
                disabled={mutation.isPending}
                onChange={(e) => mutation.mutate({ event, enabled: e.target.checked })}
              />
              {t(labelKey)}
            </label>
          </li>
        ))}
      </ul>
      {lastRecipient && (
        <p role="alert" className="text-sm font-semibold text-warning-fg">
          {t('mailPrefLastRecipient')}
        </p>
      )}
      <p className="text-xs text-[color:var(--text-muted)]">{t('mailPrefAlwaysOn')}</p>
    </section>
  );
}
