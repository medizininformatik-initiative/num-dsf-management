/**
 * ContactEmail.tsx – a contact's e-mail address in the approval review: a
 * mailto: link (opens the default mail client) with a small copy button next
 * to it. The button briefly turns into a check mark and a toast confirms the
 * copy (or explains a refused clipboard). Renders nothing without an address.
 * Dependencies: Icon, i18n store, sonner.
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../../stores/i18n.store';
import { Icon } from '../ui/Icon';

const COPIED_MS = 1500;

export function ContactEmail({ email }: { email?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  if (!email) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(email ?? '');
      setCopied(true);
      toast.success(t('contactEmailCopied'));
    } catch {
      toast.error(t('contactEmailCopyFailed'));
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <a
        href={`mailto:${email}`}
        title={t('contactEmailMailTo', { email })}
        className="min-w-0 break-all text-2xs text-[color:var(--text-secondary)] underline-offset-2 hover:text-[color:var(--text-primary)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]"
      >
        {email}
      </a>
      <button
        type="button"
        onClick={copy}
        aria-label={t('contactEmailCopy')}
        title={t('contactEmailCopy')}
        className="press-effect inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-[color:var(--text-muted)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]"
      >
        <Icon
          name={copied ? 'check' : 'content_copy'}
          size={14}
          className={copied ? 'text-success-fg' : undefined}
        />
      </button>
    </div>
  );
}
