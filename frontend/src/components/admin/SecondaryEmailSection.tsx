/**
 * SecondaryEmailSection.tsx – "Second e-mail address" on the admin's Security page: shows the
 * receive-only address with its status (confirmed / unconfirmed), lets the admin add or change it
 * (step-up dialog with an e-mail field), enter the 6-digit code mailed to it (or have it sent
 * again) and remove it (step-up). Sign-in stays with the main address.
 * Dependencies: meSecondaryEmail.api, tanstack/react-query, auth store, StepUpConfirmDialog,
 * TotpCodeField, Button, fieldClasses, lib/stepUpCode, getErrorCode, i18n store, sonner.
 */
import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { meSecondaryEmailApi } from '../../api/meSecondaryEmail.api';
import { getErrorCode, getErrorMessageForStepUp } from '../../lib/getErrorMessage';
import { isStepUpCodeComplete } from '../../lib/stepUpCode';
import { useAuthStore } from '../../stores/auth.store';
import { useI18n } from '../../stores/i18n.store';
import { Button } from '../ui/Button';
import { StepUpConfirmDialog } from './StepUpConfirmDialog';
import { TotpCodeField } from './TotpCodeField';
import { FIELD_CLASS, LABEL_CLASS } from './fieldClasses';
import type { TranslationKey } from '../../i18n/en';

const SECONDARY_EMAIL_KEY = ['me', 'secondary-email'] as const;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Dialog = 'set' | 'remove' | null;

export function SecondaryEmailSection() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const emailId = useId();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [email, setEmail] = useState('');
  const [stepUpCode, setStepUpCode] = useState('');
  const [mailCode, setMailCode] = useState('');
  const [codeError, setCodeError] = useState<TranslationKey | null>(null);

  const query = useQuery({
    queryKey: SECONDARY_EMAIL_KEY,
    queryFn: meSecondaryEmailApi.get,
    enabled: isAuthenticated,
    staleTime: 60_000,
  });
  const current = query.data ?? null;
  const refresh = () => queryClient.invalidateQueries({ queryKey: SECONDARY_EMAIL_KEY });

  function closeDialog() {
    setDialog(null);
    setStepUpCode('');
  }

  const setMut = useMutation({
    mutationFn: ({ address, code }: { address: string; code?: string }) =>
      meSecondaryEmailApi.set(address, code),
    onSuccess: () => {
      closeDialog();
      setMailCode('');
      setCodeError(null);
      toast.success(t('secondaryEmailCodeSent'));
      void refresh();
    },
    onError: (err) => {
      setStepUpCode('');
      const code = getErrorCode(err);
      if (code === 'SECONDARY_EMAIL_INVALID') toast.error(t('secondaryEmailInvalid'));
      else if (code === 'SECONDARY_EMAIL_TAKEN') toast.error(t('secondaryEmailTaken'));
      else
        toast.error(
          getErrorMessageForStepUp(err, t('secondaryEmailSaveFailed'), t('certStepUpFailedToast')),
        );
    },
  });

  const verifyMut = useMutation({
    mutationFn: (code: string) => meSecondaryEmailApi.verify(code),
    onSuccess: () => {
      setMailCode('');
      setCodeError(null);
      toast.success(t('secondaryEmailConfirmed'));
      void refresh();
    },
    onError: (err) => {
      setMailCode('');
      const code = getErrorCode(err);
      if (code === 'CODE_INVALID') setCodeError('secondaryEmailCodeInvalid');
      else if (code === 'CODE_EXPIRED') setCodeError('secondaryEmailCodeExpired');
      else toast.error(t('secondaryEmailSaveFailed'));
    },
  });

  const removeMut = useMutation({
    mutationFn: (code?: string) => meSecondaryEmailApi.remove(code),
    onSuccess: () => {
      closeDialog();
      setCodeError(null);
      toast.success(t('secondaryEmailRemoved'));
      void refresh();
    },
    onError: (err) => {
      setStepUpCode('');
      toast.error(
        getErrorMessageForStepUp(err, t('secondaryEmailSaveFailed'), t('certStepUpFailedToast')),
      );
    },
  });

  if (!query.isSuccess) return null;

  const emailValid = EMAIL_PATTERN.test(email.trim());

  return (
    <section
      className="space-y-3 rounded-card border border-[color:var(--border)] p-4"
      data-testid="secondary-email"
    >
      <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">
        {t('secondaryEmailTitle')}
      </h2>
      <p className="text-sm text-[color:var(--text-secondary)]">{t('secondaryEmailIntro')}</p>

      {current ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--text-primary)]">
          <span className="break-all font-medium">{current.secondaryEmail}</span>
          <span
            className={`rounded px-1.5 py-0.5 text-xs font-semibold ${current.verified ? 'text-success-fg' : 'text-warning-fg'}`}
          >
            {current.verified ? t('secondaryEmailVerified') : t('secondaryEmailUnverified')}
          </span>
        </p>
      ) : (
        <p className="text-sm text-[color:var(--text-secondary)]">{t('secondaryEmailNone')}</p>
      )}

      {current && !current.verified && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (isStepUpCodeComplete(mailCode) && !verifyMut.isPending) {
              setCodeError(null);
              verifyMut.mutate(mailCode);
            }
          }}
        >
          <TotpCodeField
            label={t('secondaryEmailCodeLabel')}
            value={mailCode}
            onChange={(c) => {
              setCodeError(null);
              setMailCode(c);
            }}
            hint={t('secondaryEmailCodeHint')}
            allowTan={false}
          />
          {codeError && (
            <p role="alert" className="text-sm font-medium text-danger-fg">
              {t(codeError)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!isStepUpCodeComplete(mailCode) || verifyMut.isPending}>
              {t('secondaryEmailConfirmBtn')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setEmail(current.secondaryEmail);
                setDialog('set');
              }}
            >
              {t('secondaryEmailResend')}
            </Button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            setEmail(current?.secondaryEmail ?? '');
            setDialog('set');
          }}
        >
          {current ? t('secondaryEmailChange') : t('secondaryEmailAdd')}
        </Button>
        {current && (
          <Button variant="secondary" onClick={() => setDialog('remove')}>
            {t('secondaryEmailRemove')}
          </Button>
        )}
      </div>

      <StepUpConfirmDialog
        open={dialog === 'set'}
        title={t('secondaryEmailDialogTitle')}
        message={t('secondaryEmailDialogMessage')}
        confirmLabel={t('secondaryEmailSendCode')}
        pending={setMut.isPending}
        confirmDisabled={!emailValid}
        isDirty={email !== (current?.secondaryEmail ?? '')}
        totpCode={stepUpCode}
        onTotpCodeChange={setStepUpCode}
        onConfirm={(code) => setMut.mutate({ address: email.trim(), code })}
        onCancel={closeDialog}
      >
        <div>
          <label htmlFor={emailId} className={LABEL_CLASS}>
            {t('secondaryEmailFieldLabel')}
          </label>
          <input
            id={emailId}
            type="email"
            autoComplete="off"
            className={FIELD_CLASS}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
      </StepUpConfirmDialog>

      <StepUpConfirmDialog
        open={dialog === 'remove'}
        title={t('secondaryEmailRemoveTitle')}
        subtitle={current?.secondaryEmail}
        consequence={t('secondaryEmailRemoveConsequence')}
        confirmLabel={t('secondaryEmailRemove')}
        destructive
        pending={removeMut.isPending}
        totpCode={stepUpCode}
        onTotpCodeChange={setStepUpCode}
        onConfirm={(code) => removeMut.mutate(code)}
        onCancel={closeDialog}
      />
    </section>
  );
}
