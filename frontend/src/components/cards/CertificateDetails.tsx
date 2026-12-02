/**
 * CertificateDetails.tsx — what a certificate says about itself, as a compact definition list in
 * the certificates card: validity start, full subject DN and DNS alternative names (all derived
 * from the stored PEM by the backend). Fields the backend does not send (older backend, or a
 * PEM that cannot be read) are left out; with none of them the component renders nothing.
 * Dependencies: lib/dateUtils, i18n store, api/entities.api (types).
 */
import { formatDate } from '../../lib/dateUtils';
import { useI18n } from '../../stores/i18n.store';
import type { ApiCertificate } from '../../api/entities.api';

export type CertificateDetailsRow = Pick<ApiCertificate, 'validFrom' | 'subjectDn' | 'sanDns'>;

export function CertificateDetails({ cert }: { cert: CertificateDetailsRow }) {
  const { t, lang } = useI18n();
  const sans = cert.sanDns ?? [];
  if (!cert.validFrom && !cert.subjectDn && sans.length === 0) return null;
  const label = 'text-2xs text-[color:var(--text-muted)]';
  const value = 'mono-id break-all text-xs text-[color:var(--text-secondary)]';
  return (
    <dl className="mt-3 space-y-1.5" data-testid="certificate-details">
      {cert.validFrom && (
        <div>
          <dt className={label}>{t('certDetailValidFrom')}</dt>
          <dd className="text-xs text-[color:var(--text-secondary)]">
            {formatDate(cert.validFrom, lang)}
          </dd>
        </div>
      )}
      {cert.subjectDn && (
        <div>
          <dt className={label}>{t('certDetailSubjectDn')}</dt>
          <dd className={value}>{cert.subjectDn}</dd>
        </div>
      )}
      {sans.length > 0 && (
        <div>
          <dt className={label}>{t('certDetailSans')}</dt>
          <dd className={value}>{sans.join(', ')}</dd>
        </div>
      )}
    </dl>
  );
}
