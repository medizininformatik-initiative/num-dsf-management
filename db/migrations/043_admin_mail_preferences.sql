-- 043_admin_mail_preferences.sql
--
-- Per-admin opt-outs for the approval mails. One row per (admin e-mail, event);
-- a missing row means the mail is enabled. E-mails are stored lower-case.
-- Events: NEW_REQUEST, REMINDER, FIRST_APPROVAL, RESULT.
--
-- Idempotent: CREATE TABLE IF NOT EXISTS; safe to re-run.

CREATE TABLE IF NOT EXISTS admin_mail_preferences (
  email      VARCHAR(255) NOT NULL,
  event      VARCHAR(32)  NOT NULL,
  enabled    BOOLEAN      NOT NULL,
  updated_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (email, event)
);
