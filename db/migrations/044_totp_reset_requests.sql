-- 044_totp_reset_requests.sql
--
-- Four-eyes reset of a colleague admin's TOTP. Admin A requests the reset for
-- admin T; it happens only when a third admin B (not A, not T, other site than
-- A) approves. pending_target is the target e-mail while the request is PENDING
-- and NULL afterwards; its UNIQUE key allows only one open request per target,
-- even under concurrent requests.
--
-- Idempotent: information_schema + PREPARE/EXECUTE, safe to re-run.

SET @t := (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'totp_reset_requests');
SET @sql := IF(@t = 0,
  'CREATE TABLE totp_reset_requests (
     id             CHAR(36) PRIMARY KEY,
     target_email   VARCHAR(255) NOT NULL,
     requested_by   VARCHAR(255) NOT NULL,
     status         ENUM("PENDING","APPROVED","REJECTED","CANCELLED") NOT NULL DEFAULT "PENDING",
     decided_by     VARCHAR(255) NULL,
     decided_at     DATETIME(3) NULL,
     comment        TEXT NULL,
     created_at     DATETIME(3) NOT NULL,
     pending_target VARCHAR(255) AS (IF(status = "PENDING", target_email, NULL)) STORED,
     UNIQUE KEY uq_trr_one_pending_target (pending_target),
     KEY idx_trr_status_created (status, created_at)
   ) ENGINE=InnoDB',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
