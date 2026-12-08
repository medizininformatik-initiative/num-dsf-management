/**
 * SignedOutPage.tsx – public page shown after sign-out (and idle timeout) in the
 * certificate deployment, where there is no login screen. The session is over,
 * but the browser keeps presenting the selected client certificate until every
 * browser window is closed, so the page explains how to use a different one and
 * offers a full navigation to / that re-runs the automatic certificate login.
 * Dependencies: AuthLayout, i18n store, Button.
 */
import { AuthLayout } from '../components/AuthLayout';
import { useI18n } from '../stores/i18n.store';
import { Button } from '../components/ui/Button';

export function SignedOutPage() {
  const { t } = useI18n();
  return (
    <AuthLayout title={t('signedOutTitle')} subtitle={t('signedOutSubtitle')} step={0}>
      <div className="space-y-4">
        <p className="text-sm text-[color:var(--text-secondary)]">{t('signedOutCertHint')}</p>
        {/* Full navigation, not a router push: AuthBootstrap must run again. */}
        <Button className="w-full" onClick={() => window.location.assign('/')}>
          {t('signedOutSignInAgain')}
        </Button>
      </div>
    </AuthLayout>
  );
}
