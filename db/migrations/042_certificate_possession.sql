-- 042_certificate_possession.sql
--
-- Proof that a site holds the private key of an uploaded certificate:
--
--   certificates.possession_verified_at   NULL = never proven; otherwise when the browser
--                                         presented this certificate (TLS client certificate)
--                                         to the portal, either on an explicit confirmation or
--                                         on a certificate login. Informational only: it is not
--                                         part of the approval snapshot and gates nothing.
--
-- A renewed or newly uploaded certificate is a new row and starts with NULL.
--
-- Idempotent: information_schema + PREPARE/EXECUTE; safe to re-run.

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'certificates' AND COLUMN_NAME = 'possession_verified_at');
SET @sql := IF(@c = 0,
  'ALTER TABLE certificates ADD COLUMN possession_verified_at TIMESTAMP NULL DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
