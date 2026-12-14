-- 046_contacts_language_default_de.sql
--
-- Contacts get their notification mails in German by default: nearly every
-- site contact is a German-speaking admin, but the column defaulted to 'en'
-- (018), so almost every mail went out in English. Switches the column
-- default to 'de' and moves the existing 'en' rows (which are almost all just
-- the old default) to 'de'. The mail code now also falls back to German for
-- an unknown or missing language.
--
-- A contact that really wants English can be set by hand:
--   UPDATE contacts SET language = 'en' WHERE email = '...';
--
-- Idempotent: MODIFY and the UPDATE are safe to re-run.

USE `dsf_allowlist`;

ALTER TABLE `contacts`
  MODIFY COLUMN `language` CHAR(2) NOT NULL DEFAULT 'de';

UPDATE `contacts` SET `language` = 'de' WHERE `language` = 'en';
