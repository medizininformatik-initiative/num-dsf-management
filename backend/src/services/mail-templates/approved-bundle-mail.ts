/**
 * approved-bundle-mail.ts – Notification mail to a site contact after the
 * allow list reaches a new APPROVED version: change counts, download link,
 * hash and key id for the check. German or English by the contact's language.
 * Pure: no transport. Dependencies: mailCommon.
 */
import { renderMailBody, subjectPrefix, type MailLanguage, type RenderedMail } from './mailCommon';

export interface ApprovedBundleMailContext {
  language: MailLanguage;
  endpointIdentifier: string; // e.g. dsf-fhir-test.uni-muenster.de
  environment: string; // TEST | PRODUCTION
  bundleVersionNumber: number; // bundle_versions.version_number
  contentHash: string; // sha-256 of bundle JSON
  signatureKid?: string; // RS256 kid for offline verification
  /** Absent when the diff against the previous version is unavailable. */
  changes?: {
    addedOrgs: number;
    removedOrgs: number;
    changedOrgs: number;
  };
  downloadUrl: string; // direct download URL
  supportEmail: string; // e.g. dsf-support@imi-muenster.de
}

export function renderApprovedBundleMail(ctx: ApprovedBundleMailContext): RenderedMail {
  const de = ctx.language === 'de';
  const v = ctx.bundleVersionNumber;
  const c = ctx.changes;
  const released = de ? `Allow List v${v} ist freigegeben` : `Allow list v${v} has been released`;
  const counts = c
    ? de
      ? `: ${c.addedOrgs} Organisation(en) hinzugefügt, ${c.removedOrgs} entfernt, ${c.changedOrgs} geändert`
      : `: ${c.addedOrgs} organization(s) added, ${c.removedOrgs} removed, ${c.changedOrgs} changed`
    : '';
  const kid = ctx.signatureKid ? (de ? ' · Schlüssel-ID: ' : ' · Key ID: ') + ctx.signatureKid : '';
  const paragraphs = [
    `${released}${counts}.`,
    `${de ? 'Download für' : 'Download for'} ${ctx.endpointIdentifier}:\n${ctx.downloadUrl}\nSHA-256: ${ctx.contentHash}${kid}`,
    de
      ? `Signatur vor dem Einspielen prüfen; die Prüfung liegt beim Standort.\nFragen: ${ctx.supportEmail}`
      : `Verify the signature before installing; the site is responsible for the check.\nQuestions: ${ctx.supportEmail}`,
  ];
  return {
    subject: `${subjectPrefix(ctx.environment)} ${de ? `Allow List v${v} freigegeben` : `Allow list v${v} released`}`,
    ...renderMailBody(paragraphs),
  };
}
