/**
 * AdminUserRow.tsx – one row of the admin user table: e-mail with admin badge, site, status,
 * certificate summary, who added the user and the per-user action buttons.
 * Dependencies: admin.api (WhitelistEntry), adminCertificates.api, certStatus,
 * dateUtils, i18n store, Button, StatusPill
 */
import type { CSSProperties } from 'react';
import type { WhitelistEntry } from '../../api/admin.api';
import type { AdminCertificate } from '../../api/adminCertificates.api';
import { certValidity, CERT_STATE_TONE } from '../../lib/certStatus';
import { formatDate } from '../../lib/dateUtils';
import { useI18n } from '../../stores/i18n.store';
import { Button } from '../ui/Button';
import { StatusPill } from '../ui/StatusPill';

export type ActionKind = 'add' | 'lock' | 'unlock' | 'demote' | 'remove' | 'promote' | 'totpReset';

/** "2 certificates, next expiry 12.03.2027" with a tone pill for the nearest expiry. */
function CertSummary({ certs }: { certs: AdminCertificate[] }) {
  const { t, lang } = useI18n();
  if (certs.length === 0) return <span className="text-warning-fg">{t('adminUsersNoCerts')}</span>;
  const dated = certs.filter((c) => c.validUntil);
  const next = dated.length
    ? dated.reduce((a, b) => (new Date(a.validUntil!) <= new Date(b.validUntil!) ? a : b))
    : null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span>{t('adminUsersCertCount', { n: certs.length })}</span>
      {next?.validUntil && (
        <StatusPill tone={CERT_STATE_TONE[certValidity(next.validUntil).state]}>
          {formatDate(next.validUntil, lang)}
        </StatusPill>
      )}
    </span>
  );
}

export function AdminUserRow({
  u,
  index,
  meEmail,
  certs,
  onCertificates,
  onAction,
}: {
  u: WhitelistEntry;
  index: number;
  meEmail: string | null;
  certs: AdminCertificate[];
  onCertificates: () => void;
  onAction: (k: ActionKind) => void;
}) {
  const { t } = useI18n();
  const isMe = meEmail != null && u.email.toLowerCase() === meEmail.toLowerCase();
  const isLocked = u.locked_at != null;

  return (
    <tr
      style={{ '--stagger-index': index } as CSSProperties}
      className="animate-list-item-in border-t border-[color:var(--border)] align-middle"
    >
      <td className="whitespace-nowrap px-4 py-3 text-[color:var(--text-primary)]">
        <span>{u.email}</span>
        {isMe && (
          <span className="ml-1.5 text-2xs text-[color:var(--text-muted)]">
            ({t('adminUsersYou')})
          </span>
        )}
        {u.is_admin && (
          <span className="ml-2 inline-block align-middle">
            <StatusPill tone="info" icon="shield_person">
              {t('adminUsersRoleAdmin')}
            </StatusPill>
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-xs text-[color:var(--text-secondary)]">
        {u.organizations.length === 0
          ? '—'
          : u.organizations.map((o, i) => (
              <span key={o.identifier}>
                {i > 0 && ', '}
                <span title={o.name}>{o.identifier}</span>
              </span>
            ))}
      </td>
      <td className="px-4 py-3">
        {isLocked ? (
          <StatusPill tone="danger" icon="lock">
            {t('adminUsersStatusLocked')}
          </StatusPill>
        ) : (
          <StatusPill tone="success" icon="check_circle">
            {t('adminUsersStatusActive')}
          </StatusPill>
        )}
      </td>
      <td className="px-4 py-3 text-xs text-[color:var(--text-secondary)]">
        {u.is_admin ? <CertSummary certs={certs} /> : '—'}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-xs text-[color:var(--text-muted)]">
        {u.created_by ?? '—'}
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap gap-1.5 max-sm:flex-nowrap">
          {!isLocked && !isMe && (
            <Button size="sm" variant="secondary" onClick={() => onAction('lock')}>
              {t('adminUsersLock')}
            </Button>
          )}
          {isLocked && (
            <Button size="sm" variant="secondary" onClick={() => onAction('unlock')}>
              {t('adminUsersUnlock')}
            </Button>
          )}
          {u.is_admin && !isMe && (
            <Button size="sm" variant="secondary" onClick={() => onAction('demote')}>
              {t('adminUsersDemote')}
            </Button>
          )}
          {u.is_admin && !isMe && (
            <Button size="sm" variant="secondary" onClick={onCertificates}>
              {t('adminUsersCertificates')}
            </Button>
          )}
          {!u.is_admin && !isLocked && !isMe && (
            <Button size="sm" variant="secondary" onClick={() => onAction('promote')}>
              {t('adminUsersPromote')}
            </Button>
          )}
          {u.is_admin && !isMe && (
            <Button size="sm" variant="secondary" onClick={() => onAction('totpReset')}>
              {t('adminUsersTotpReset')}
            </Button>
          )}
          {!isMe && (
            <Button
              size="sm"
              variant="secondary"
              className="text-danger-fg"
              onClick={() => onAction('remove')}
            >
              {t('adminUsersRemove')}
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}
