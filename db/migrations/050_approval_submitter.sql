-- 050_approval_submitter.sql
--
-- Who submitted an approval request, and whether an admin session did. A request submitted by an
-- admin needs the approval of two admins from different sites; silent consent does not apply to it.
-- Rows that exist when the migration runs keep submitted_by_admin = 0, the rule they were
-- submitted under.
--
-- Idempotent: information_schema + PREPARE/EXECUTE, safe to re-run.
--
-- submitted_by takes the character set and collation of approval_requests.resolved_by.
SET @cs := (SELECT CONCAT('CHARACTER SET ', CHARACTER_SET_NAME, ' COLLATE ', COLLATION_NAME)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'approval_requests'
    AND COLUMN_NAME = 'resolved_by');

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'approval_requests'
    AND COLUMN_NAME = 'submitted_by');
SET @sql := IF(@c = 0,
  CONCAT('ALTER TABLE approval_requests ADD COLUMN submitted_by VARCHAR(255) ', @cs, ' NULL'),
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'approval_requests'
    AND COLUMN_NAME = 'submitted_by_admin');
SET @sql := IF(@c = 0,
  'ALTER TABLE approval_requests
     ADD COLUMN submitted_by_admin TINYINT(1) NOT NULL DEFAULT 0',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
