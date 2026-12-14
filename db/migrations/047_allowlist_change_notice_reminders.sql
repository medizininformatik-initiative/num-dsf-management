-- 047_allowlist_change_notice_reminders.sql
--
-- Urgency and reminder state for the allow-list change notice. `urgency` is
-- the class of the mail sent for `version_number` (URGENT when a partner with
-- role HRP was affected, IMPORTANT for DMS, else NORMAL). For URGENT notices
-- the daily run sends up to three reminders while the site's DSF has not
-- downloaded that version: `reminders_sent` counts them, `last_mailed_at`
-- is the time of the last mail (notice or reminder). A newer version
-- overwrites all three columns. No personal data.
--
-- Idempotent: information_schema + PREPARE/EXECUTE, safe to re-run.

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'allowlist_change_notices'
    AND COLUMN_NAME = 'urgency');
SET @sql := IF(@c = 0,
  'ALTER TABLE allowlist_change_notices
     ADD COLUMN urgency ENUM(''NORMAL'',''IMPORTANT'',''URGENT'') NOT NULL DEFAULT ''NORMAL''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'allowlist_change_notices'
    AND COLUMN_NAME = 'reminders_sent');
SET @sql := IF(@c = 0,
  'ALTER TABLE allowlist_change_notices
     ADD COLUMN reminders_sent TINYINT UNSIGNED NOT NULL DEFAULT 0',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'allowlist_change_notices'
    AND COLUMN_NAME = 'last_mailed_at');
SET @sql := IF(@c = 0,
  'ALTER TABLE allowlist_change_notices
     ADD COLUMN last_mailed_at DATETIME(3) NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
