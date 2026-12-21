-- 049_admin_secondary_emails.sql
--
-- Optional receive-only second e-mail address per admin. `email` is the admin's primary
-- (login) address, lower-case; `secondary_email` is lower-case too and unique across all admins.
-- Mails to the primary address also go to the secondary one once `verified_at` is set; the
-- secondary address can never be used to sign in.
--
-- Idempotent: CREATE TABLE IF NOT EXISTS; safe to re-run.

CREATE TABLE IF NOT EXISTS admin_secondary_emails (
  email           VARCHAR(255) NOT NULL,
  secondary_email VARCHAR(255) NOT NULL,
  verified_at     DATETIME(3)  NULL,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (email),
  UNIQUE KEY uq_admin_secondary_emails_secondary (secondary_email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
