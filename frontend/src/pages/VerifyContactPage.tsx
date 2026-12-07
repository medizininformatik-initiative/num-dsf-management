/**
 * VerifyContactPage.tsx – public page behind the link in the contact verification mail.
 * Reads ?token= and confirms the address only after the visitor presses the button (a POST),
 * so a mail scanner opening the link cannot confirm it. Success names the organization; an
 * unknown, expired or used link asks the site to resend the mail from the portal.
 * No login: the token is the credential.
 * Dependencies: AuthLayout, contactVerification.api, i18n store, Button, Icon, react-router-dom.
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { contactVerificationApi } from '../api/contactVerification.api';
import { getErrorCode } from '../lib/getErrorMessage';
import { useI18n } from '../stores/i18n.store';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';

type Result =
  | { kind: 'idle' }
  | { kind: 'done'; org: string }
  | { kind: 'error'; invalid: boolean };

export function VerifyContactPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>({ kind: 'idle' });

  async function confirm() {
    setBusy(true);
    try {
      const res = await contactVerificationApi.confirm(token);
      setResult({ kind: 'done', org: res.data.data.organizationName });
    } catch (err) {
      setResult({ kind: 'error', invalid: getErrorCode(err) === 'TOKEN_INVALID_OR_EXPIRED' });
    } finally {
      setBusy(false);
    }
  }

  const invalid = !token || (result.kind === 'error' && result.invalid);
  return (
    <AuthLayout
      title={t('contactVerifyTitle')}
      subtitle={t('contactVerifySubtitle')}
      step={0}
      success={result.kind === 'done' ? t('contactVerifySuccess', { org: result.org }) : undefined}
    >
      {invalid ? (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-danger-fg">
          <Icon name="error" size={16} className="mt-px shrink-0" />
          {t('contactVerifyInvalid')}
        </p>
      ) : (
        <div className="space-y-4">
          {result.kind === 'error' && (
            <p role="alert" className="flex items-start gap-1.5 text-xs text-danger-fg">
              <Icon name="error" size={14} className="mt-px shrink-0" />
              {t('contactVerifyFailed')}
            </p>
          )}
          <Button className="w-full" disabled={busy} onClick={() => void confirm()}>
            {busy ? t('contactVerifyBusy') : t('contactVerifyBtn')}
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}
