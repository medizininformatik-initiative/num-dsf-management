-- 049_admin_secondary_emails.sql
--
-- Optional receive-only second e-mail address per admin. `email` is the admin's primary
-- (login) address, lower-case; `secondary_email` is lower-case too and unique across all admins.
-- Mails to the primary address also go to the secondary one once `verified_at` is set; the
-- secondary address can never be used to sign in.
--
-- Idempotent: safe to re-run.
--
-- The table takes the character set and collation of email_whitelist.email, like the tables of
-- migrations 031, 035 and 041, so older databases (unicode_ci) and new ones stay comparable.
SET @cs := (SELECT CONCAT('CHARACTER SET ', CHARACTER_SET_NAME, ' COLLATE ', COLLATION_NAME)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'email_whitelist' AND COLUMN_NAME = 'email');
SET @t := (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_secondary_emails');
SET @sql := IF(@t = 0, CONCAT(
  'CREATE TABLE admin_secondary_emails (
     email           VARCHAR(255) ', @cs, ' NOT NULL,
     secondary_email VARCHAR(255) ', @cs, ' NOT NULL,
     verified_at     DATETIME(3)  NULL,
     created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     PRIMARY KEY (email),
     UNIQUE KEY uq_admin_secondary_emails_secondary (secondary_email)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'),
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
