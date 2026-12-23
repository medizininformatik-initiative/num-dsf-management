-- 051_login_certificate_removals.sql
--
-- Login certificates an admin removed. An allow-list request submitted before
-- (or in the same second as) removed_at does not enable the thumbprint again,
-- also not on a later approval or re-sync. An admin enabling the certificate
-- deletes the row.
--
-- Idempotent: safe to re-run.
--
-- The columns take the character set and collation of the columns they are
-- compared with (see migration 049).
SET @org_cs := (SELECT CONCAT('CHARACTER SET ', CHARACTER_SET_NAME, ' COLLATE ', COLLATION_NAME)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organizations' AND COLUMN_NAME = 'identifier');
SET @fp_cs := (SELECT CONCAT('CHARACTER SET ', CHARACTER_SET_NAME, ' COLLATE ', COLLATION_NAME)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'org_login_certificates' AND COLUMN_NAME = 'fingerprint');
SET @t := (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'org_login_certificate_removals');
SET @sql := IF(@t = 0, CONCAT(
  'CREATE TABLE org_login_certificate_removals (
     organization_id VARCHAR(255) ', @org_cs, ' NOT NULL,
     fingerprint     CHAR(128)    ', @fp_cs, ' NOT NULL,
     removed_at      DATETIME(3)  NOT NULL,
     removed_by      VARCHAR(255) NULL,
     PRIMARY KEY (organization_id, fingerprint),
     CONSTRAINT fk_olcr_org FOREIGN KEY (organization_id)
       REFERENCES organizations (identifier) ON DELETE CASCADE
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'),
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
