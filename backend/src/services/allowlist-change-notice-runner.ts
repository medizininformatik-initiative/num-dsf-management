/**
 * allowlist-change-notice-runner.ts – runs the allow-list change notice with a
 * single shared overlap guard: the daily 06:30 job and the run right after a
 * publish never overlap; the later trigger is skipped and the daily run
 * catches up. The publish trigger mails only URGENT/IMPORTANT sites.
 * Dependencies: allowlist-change-notice.service, lib/logger
 */
import {
  runAllowListChangeNotices,
  type ChangeNoticeResult,
} from './allowlist-change-notice.service';
import { logger } from '../lib/logger';

let running = false;

/** @returns the result, or null when another run is in flight (nothing was started). */
export async function runChangeNoticeExclusive(
  opts: { onlyUrgent?: boolean } = {},
  now = new Date(),
): Promise<ChangeNoticeResult | null> {
  if (running) {
    logger.warn('[AllowListChangeNotice] a run is already in progress; skipping this trigger');
    return null;
  }
  running = true;
  try {
    return await runAllowListChangeNotices(now, opts);
  } finally {
    running = false;
  }
}

/** Fire-and-forget run for a freshly published version; never throws. */
export function triggerUrgentChangeNotice(): void {
  if (process.env.ALLOWLIST_CHANGE_NOTICE_ENABLED === 'false') return;
  runChangeNoticeExclusive({ onlyUrgent: true }).catch((err) => {
    logger.error({ err }, '[AllowListChangeNotice] urgent run after publish failed');
  });
}
