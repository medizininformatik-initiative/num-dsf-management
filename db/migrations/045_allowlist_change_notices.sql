-- 045_allowlist_change_notices.sql
--
-- Remembers, per instance (site), the allow-list version the daily change
-- notice last looked at: either it mailed the site's contacts about a changed
-- allow list for that version, or it found nothing to tell. The notice job
-- skips a site whose row already covers the current version, so a site is
-- mailed at most once per version. One row per instance, upserted by the
-- application; the version number never decreases. No personal data.
--
-- Idempotent: information_schema + PREPARE/EXECUTE, safe to re-run.

SET @t := (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'allowlist_change_notices');
SET @sql := IF(@t = 0,
  'CREATE TABLE allowlist_change_notices (
     instance_id     CHAR(36)    NOT NULL PRIMARY KEY,
     version_number  INT         NOT NULL,
     notified_at     DATETIME(3) NOT NULL,
     CONSTRAINT fk_alcn_instance FOREIGN KEY (instance_id) REFERENCES instances (id) ON DELETE CASCADE
   ) ENGINE=InnoDB',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
