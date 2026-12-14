/**
 * scheduler.service.ts – Cron job management
 * Every 5 min:        flush due pending_notifications (site emails after approve/reject)
 * Daily 06:00 UTC:    approval reminders
 * Daily 07:00 UTC:    silent consent sweep
 * Daily 08:00 UTC:    cert expiry check (organization + admin login certificates),
 *                     then removal of certificates expired more than 30 days ago
 * Daily 09:00 UTC:    membership cleanup
 * Daily 10:00 UTC:    marketplace GitHub metadata sync
 * Daily 06:30 Berlin: allow-list change notices (ALLOWLIST_CHANGE_NOTICE_ENABLED, default on)
 * Every minute:       backup due-check (backup.service, schedule from backup_settings)
 */
import cron from 'node-cron';
import { runCertExpiryCheck } from './cert-monitor.service';
import { runExpiredCertificateCleanup } from './cert-cleanup.service';
import { runAdminCertExpiryCheck } from './admin-cert-expiry.service';
import { expireStaleRequests as expireAdminCertRequests } from './admin-cert-requests.service';
import { expireStaleRequests as expireTotpResetRequests } from './admin-totp-reset-requests.service';
import { runApprovalReminders, flushPendingNotifications } from './approval-reminder.service';
import { runSilentConsentSweep } from './approval-silent-consent.service';
import { runMembershipCleanup } from './membership-cleanup.service';
import { syncAll as syncMarketplaceAll } from './marketplace-sync.service';
import { runAllowListChangeNotices } from './allowlist-change-notice.service';
import { startBackupScheduler } from './backup.service';
import { logger } from '../lib/logger';

// The marketplace sweep walks every entry with a delay between GitHub calls, so
// a slow run can outlast its daily interval. This guard drops a tick that would
// otherwise overlap an in-flight sweep.
let marketplaceSyncRunning = false;

// The change notice renders two receiver views per site endpoint; the guard
// drops a tick that would overlap a run that is still going.
let changeNoticeRunning = false;

export function startScheduler(): void {
  cron.schedule(
    '*/5 * * * *',
    async () => {
      try {
        await flushPendingNotifications();
      } catch (err) {
        logger.error({ err }, '[Scheduler] flushPendingNotifications failed');
      }
    },
    { timezone: 'UTC' },
  );

  cron.schedule(
    '0 6 * * *',
    async () => {
      try {
        await runApprovalReminders();
      } catch (err) {
        logger.error({ err }, '[Scheduler] ApprovalReminders failed');
      }
    },
    { timezone: 'UTC' },
  );

  cron.schedule(
    '0 7 * * *',
    async () => {
      try {
        const n = await runSilentConsentSweep();
        if (n > 0) logger.info(`[silent-consent] promoted ${n} request(s)`);
      } catch (err) {
        logger.error({ err }, '[silent-consent] sweep failed');
      }
    },
    { timezone: 'UTC' },
  );

  cron.schedule(
    '0 8 * * *',
    async () => {
      try {
        await runCertExpiryCheck();
      } catch (err) {
        logger.error({ err }, '[Scheduler] CertExpiryCheck failed');
      }
      try {
        await runExpiredCertificateCleanup();
      } catch (err) {
        logger.error({ err }, '[Scheduler] ExpiredCertificateCleanup failed');
      }
      try {
        await runAdminCertExpiryCheck();
      } catch (err) {
        logger.error({ err }, '[Scheduler] AdminCertExpiryCheck failed');
      }
      try {
        const n = await expireAdminCertRequests();
        if (n > 0) logger.info(`[Scheduler] expired ${n} admin certificate request(s)`);
      } catch (err) {
        logger.error({ err }, '[Scheduler] AdminCertRequest expiry failed');
      }
      try {
        const n = await expireTotpResetRequests();
        if (n > 0) logger.info(`[Scheduler] expired ${n} TOTP reset request(s)`);
      } catch (err) {
        logger.error({ err }, '[Scheduler] TotpResetRequest expiry failed');
      }
    },
    { timezone: 'UTC' },
  );

  cron.schedule(
    '0 9 * * *',
    async () => {
      try {
        await runMembershipCleanup();
      } catch (err) {
        logger.error({ err }, '[membership-cleanup] sweep failed');
      }
    },
    { timezone: 'UTC' },
  );

  cron.schedule(
    '0 10 * * *',
    async () => {
      if (marketplaceSyncRunning) {
        logger.warn('[Scheduler] marketplace syncAll already running; skipping tick');
        return;
      }
      marketplaceSyncRunning = true;
      try {
        await syncMarketplaceAll();
      } catch (err) {
        logger.error({ err }, '[Scheduler] marketplace syncAll failed');
      } finally {
        marketplaceSyncRunning = false;
      }
    },
    { timezone: 'UTC' },
  );

  if (process.env.ALLOWLIST_CHANGE_NOTICE_ENABLED !== 'false') {
    cron.schedule(
      '30 6 * * *',
      async () => {
        if (changeNoticeRunning) {
          logger.warn('[Scheduler] allow-list change notice already running; skipping tick');
          return;
        }
        changeNoticeRunning = true;
        try {
          await runAllowListChangeNotices();
        } catch (err) {
          logger.error({ err }, '[Scheduler] AllowListChangeNotice failed');
        } finally {
          changeNoticeRunning = false;
        }
      },
      { timezone: 'Europe/Berlin' },
    );
  }

  startBackupScheduler();

  logger.info(
    'Scheduler started (pending-notify */5min, approval-reminders 06:00 UTC, silent-consent 07:00 UTC, cert-check 08:00 UTC, membership-cleanup 09:00 UTC, marketplace-sync 10:00 UTC, allow-list-change-notice 06:30 Europe/Berlin, backup due-check every minute)',
  );
}
