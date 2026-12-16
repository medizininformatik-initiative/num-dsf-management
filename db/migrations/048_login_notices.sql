-- 048_login_notices.sql
--
-- Login notices: `announcements` holds admin-authored messages shown to
-- users after login (audience ALL / SITES / ADMINS, optional time window,
-- withdrawn instead of deleted so the history stays). `notice_dismissals`
-- remembers which notice a user clicked away: `notice_key` identifies the
-- event or state, `until` is NULL for "forever" and the end of the 24 h
-- hide period otherwise. audit_logs.resource_type gains 'ANNOUNCEMENT'.
-- No personal data beyond the admin e-mail in created_by.
--
-- Idempotent: information_schema + PREPARE/EXECUTE, safe to re-run.

SET @c := (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'announcements');
SET @sql := IF(@c = 0,
  'CREATE TABLE announcements (
     id            CHAR(36)      NOT NULL PRIMARY KEY,
     title_de      VARCHAR(200)  NOT NULL,
     title_en      VARCHAR(200)  NOT NULL,
     body_de       VARCHAR(1000) NOT NULL,
     body_en       VARCHAR(1000) NOT NULL,
     link_url      VARCHAR(500)  NULL,
     severity      ENUM(''NORMAL'',''IMPORTANT'',''URGENT'') NOT NULL,
     audience      ENUM(''ALL'',''SITES'',''ADMINS'') NOT NULL,
     starts_at     DATETIME(3)   NOT NULL,
     ends_at       DATETIME(3)   NULL,
     created_by    VARCHAR(255)  NOT NULL,
     created_at    DATETIME(3)   NOT NULL,
     updated_at    DATETIME(3)   NOT NULL,
     withdrawn_at  DATETIME(3)   NULL,
     KEY idx_announcements_window (starts_at, ends_at)
   ) ENGINE=InnoDB',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notice_dismissals');
SET @sql := IF(@c = 0,
  'CREATE TABLE notice_dismissals (
     user_id       CHAR(36)     NOT NULL,
     notice_key    VARCHAR(200) NOT NULL,
     dismissed_at  DATETIME(3)  NOT NULL,
     `until`       DATETIME(3)  NULL,
     PRIMARY KEY (user_id, notice_key),
     CONSTRAINT fk_notice_dismissals_user FOREIGN KEY (user_id)
       REFERENCES users (id) ON DELETE CASCADE
   ) ENGINE=InnoDB',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- audit_logs.resource_type += 'ANNOUNCEMENT' (keeps every existing value)
SET @ct := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'resource_type');
SET @sql := IF(@ct IS NOT NULL AND @ct NOT LIKE '%''ANNOUNCEMENT''%',
  CONCAT('ALTER TABLE audit_logs MODIFY COLUMN resource_type ',
         SUBSTRING(@ct, 1, CHAR_LENGTH(@ct) - 1), ',''ANNOUNCEMENT'') NOT NULL'),
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
