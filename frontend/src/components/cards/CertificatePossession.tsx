/**
 * CertificatePossession.tsx — whether the site has proven it holds the private key of a
 * certificate ("Schlüsselbesitz bestätigt am …" / "nicht bestätigt") and the "Confirm now"
 * button (POST /certificates/:id/verify-possession). The browser has to present this very
 * certificate as TLS client certificate on that request; on failure a short guide explains how
 * to import the certificate with its private key (.p12/.pfx), restart the browser and pick it.
 * Informational only: nothing is blocked while a certificate is unconfirmed.
 * Dependencies: useVerifyCertificatePossession, lib/getErrorMessage, lib/dateUtils, i18n store,
 * Button, StatusPill, Callout, sonner.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { useVerifyCertificatePossession } from '../../hooks/useCertificates';
import { getErrorCode, getErrorMessage } from '../../lib/getErrorMessage';
import { formatDateTime } from '../../lib/dateUtils';
import { useI18n } from '../../stores/i18n.store';
import { Button } from '../ui/Button';
import { StatusPill } from '../ui/StatusPill';
import { Callout } from '../modals/Callout';

interface Props {
  instanceId: string;
  cert: { id: string; possessionVerifiedAt?: string | null };
}

export function CertificatePossession({ instanceId, cert }: Props) {
  const { t, lang } = useI18n();
  const mutation = useVerifyCertificatePossession(instanceId);
  const [showGuide, setShowGuide] = useState(false);
  const verifiedAt = cert.possessionVerifiedAt;

  function confirm() {
    mutation.mutate(cert.id, {
      onSuccess: () => {
        setShowGuide(false);
        toast.success(t('certPossessionSuccessToast'));
      },
      onError: (err) => {
        const code = getErrorCode(err);
        setShowGuide(code === 'NO_CLIENT_CERTIFICATE' || code === 'CLIENT_CERTIFICATE_MISMATCH');
        toast.error(
          code === 'CLIENT_CERTIFICATE_MISMATCH'
            ? t('certPossessionMismatchToast')
            : code === 'NO_CLIENT_CERTIFICATE'
              ? t('certPossessionNoCertToast')
              : getErrorMessage(err, t('genericActionFailed')),
        );
      },
    });
  }

  return (
    <div className="mt-3" data-testid={`cert-possession-${cert.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        {verifiedAt ? (
          <StatusPill tone="success" icon="key">
            {t('certPossessionVerified', { date: formatDateTime(verifiedAt, lang) })}
          </StatusPill>
        ) : (
          <>
            <StatusPill tone="neutral" icon="key_off">
              {t('certPossessionUnverified')}
            </StatusPill>
            <Button size="sm" variant="secondary" disabled={mutation.isPending} onClick={confirm}>
              {t('certPossessionConfirmBtn')}
            </Button>
          </>
        )}
      </div>
      {showGuide && (
        <div className="mt-2">
          <Callout tone="info" icon="help" title={t('certPossessionGuideTitle')}>
            <ol className="list-decimal space-y-0.5 pl-4 text-xs">
              <li>{t('certPossessionGuideStep1')}</li>
              <li>{t('certPossessionGuideStep2')}</li>
              <li>{t('certPossessionGuideStep3')}</li>
              <li>{t('certPossessionGuideStep4')}</li>
            </ol>
          </Callout>
        </div>
      )}
    </div>
  );
}
