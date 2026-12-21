/**
 * CertificatePurposeControls.tsx — the two per-certificate choices of a site: "Publish in allow
 * list" (the thumbprint is part of the list other sites download) and "Use for login" (the
 * certificate may sign in as the organization once approved). A checkbox saves at once
 * (PATCH /certificates/:id/purpose); the change takes effect with the next approved request.
 * Used in the certificates card and in the approval dialog.
 * Dependencies: useUpdateCertificatePurpose, useToastMutation-style toast, i18n store.
 */
import { useId } from 'react';
import { toast } from 'sonner';
import { useUpdateCertificatePurpose } from '../../hooks/useCertificates';
import { getErrorMessage } from '../../lib/getErrorMessage';
import { certRuleMessage } from '../../lib/certRuleMessage';
import { useI18n } from '../../stores/i18n.store';
import type { AllowListIneligibleReason, CertificatePurposePatch } from '../../api/entities.api';

interface Props {
  instanceId: string;
  cert: {
    id: string;
    subject?: string;
    publishInAllowlist?: boolean;
    useForLogin?: boolean;
    allowListIneligibleReason?: AllowListIneligibleReason | null;
    publishedInApprovedAllowList?: boolean;
  };
}

export function CertificatePurposeControls({ instanceId, cert }: Props) {
  const { t } = useI18n();
  const hintId = useId();
  const mutation = useUpdateCertificatePurpose(instanceId);
  const publish = cert.publishInAllowlist !== false;
  const login = cert.useForLogin !== false;
  const reason = cert.allowListIneligibleReason ?? null;
  // An ineligible certificate cannot be switched on, but an already published one can be
  // switched off.
  // An ineligible certificate the last approval already publishes stays until it expires, so
  // its toggle can be switched back on after a misclick.
  const approved = cert.publishedInApprovedAllowList === true;
  const publishLocked = reason !== null && !publish && !approved;
  const noteId = `${hintId}-ineligible`;
  const personal = reason === 'PERSONAL';

  function save(patch: CertificatePurposePatch) {
    mutation.mutate(
      { certId: cert.id, patch },
      {
        onSuccess: () => toast.success(t('certPurposeSavedToast')),
        onError: (err) =>
          toast.error(
            certRuleMessage(err, t, 'purpose') ?? getErrorMessage(err, t('genericActionFailed')),
          ),
      },
    );
  }

  const box =
    'h-4 w-4 shrink-0 rounded-sm border-[color:var(--border-strong)] accent-[color:var(--accent-solid)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]';
  return (
    <div className="mt-2 space-y-1" data-testid={`cert-purpose-${cert.id}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <label className="flex items-center gap-1.5 text-xs text-[color:var(--text-primary)]">
          <input
            type="checkbox"
            className={box}
            checked={publish}
            disabled={mutation.isPending || publishLocked}
            title={
              publishLocked
                ? t(personal ? 'certIneligiblePersonalTip' : 'certIneligibleNotOvTip')
                : undefined
            }
            aria-describedby={reason !== null ? `${noteId} ${hintId}` : hintId}
            onChange={(e) => save({ publishInAllowlist: e.target.checked })}
          />
          {t('certPurposePublish')}
        </label>
        <label className="flex items-center gap-1.5 text-xs text-[color:var(--text-primary)]">
          <input
            type="checkbox"
            className={box}
            checked={login}
            disabled={mutation.isPending}
            aria-describedby={hintId}
            onChange={(e) => save({ useForLogin: e.target.checked })}
          />
          {t('certPurposeLogin')}
        </label>
      </div>
      {reason !== null && (
        <p
          id={noteId}
          className={`text-2xs ${publish && approved ? 'text-[color:var(--text-secondary)]' : 'font-medium text-[color:var(--text-primary)]'}`}
          data-testid={`cert-ineligible-${cert.id}`}
        >
          {publish && approved
            ? t(personal ? 'certIneligiblePersonalPublished' : 'certIneligibleNotOvPublished')
            : t(personal ? 'certIneligiblePersonalBadge' : 'certIneligibleNotOvBadge')}
          {publish && !approved && ` ${t('certIneligibleUnapprovedHint')}`}
          {publishLocked &&
            ` ${t(personal ? 'certIneligiblePersonalTip' : 'certIneligibleNotOvTip')}`}
        </p>
      )}
      <p id={hintId} className="text-2xs text-[color:var(--text-muted)]">
        {t('certPurposeHint')}
      </p>
    </div>
  );
}
