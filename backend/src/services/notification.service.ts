/**
 * notification.service.ts – sends the notification mails (transport only; the
 * texts live in mail-templates/). Skipped under NODE_ENV=test.
 * Dependencies: nodemailer, lib/secondaryRecipients, .env (SMTP_*, MAIL_FROM, DSF_ENVIRONMENT),
 *   mail-templates/{approval-mails,cert-mails,security-mails,approved-bundle-mail,
 *   allowlist-change-notice-mail,incident-mail}
 *
 * Functions:
 *   sendAdminNewRequestEmail / sendAdminReminderEmail / sendAdminFirstApprovalEmail /
 *   sendAdminApprovalResultEmail – approval workflow mails to admins
 *   sendSiteApprovalResultEmail  – approve/reject outcome to site contacts
 *   sendApprovedBundleNotification – new allow-list version to one site contact
 *   sendAllowListChangeNotice    – changed allow list, download it again, to one site contact
 *   sendAdminPromotion{Requested,Result}Email – admin promotions
 *   sendCertExpiryWarning, sendOrgLoginCertificateChangedEmail – site certificate mails
 *   sendAdminCert{ExpiryWarning,ChangedEmail,RequestEmail} – admin certificate mails
 *   sendAccountNoticeEmail, sendInstanceRemovalEmail, sendBundleRestoreEmail,
 *   sendTotpResetRequestEmail, sendAdminPromotionTargetEmail – security and four-eyes mails
 *   sendIncidentEmail            – incident register notices (admins, sites)
 *   sendContactVerificationEmail – e-mail verification link to one site contact
 *   sendSecondaryEmailCodeEmail, sendSecondaryEmailNoticeEmail – admin second-address mails
 */
import nodemailer from 'nodemailer';
import { skipUndeliverableRecipients } from '../lib/mailRecipients';
import { withSecondaryAddresses } from '../lib/secondaryRecipients';
import {
  renderAdminApprovalResultMail,
  renderAdminFirstApprovalMail,
  renderAdminNewRequestMail,
  renderAdminPromotionRequestedMail,
  renderAdminPromotionResultMail,
  renderAdminPromotionTargetMail,
  renderAdminReminderMail,
  renderSiteApprovalResultMail,
  type ApprovalStatus,
} from './mail-templates/approval-mails';
import {
  renderAdminCertChangedMail,
  renderAdminCertExpiryMail,
  renderAdminCertRequestMail,
  renderOrgLoginCertificateMail,
  renderSiteCertExpiryMail,
  type AdminCertRequestEvent,
} from './mail-templates/cert-mails';
import {
  renderAccountNoticeMail,
  renderBundleRestoreMail,
  renderInstanceRemovalMail,
  renderTotpResetRequestMail,
  type AccountNoticeEvent,
  type BundleRestoreMailEvent,
  type InstanceRemovalMailEvent,
} from './mail-templates/security-mails';
import {
  renderApprovedBundleMail,
  type ApprovedBundleMailContext,
} from './mail-templates/approved-bundle-mail';
import {
  renderAllowListChangeNoticeMail,
  type AllowListChangeNoticeContext,
} from './mail-templates/allowlist-change-notice-mail';
import { renderContactVerificationMail } from './mail-templates/contact-mails';
import { renderIncidentMail, type IncidentMailContext } from './mail-templates/incident-mail';
import {
  renderSecondaryEmailCodeMail,
  renderSecondaryEmailNoticeMail,
  type SecondaryEmailNoticeEvent,
} from './mail-templates/secondary-email-mails';
import type { RenderedMail } from './mail-templates/mailCommon';

export type {
  AdminCertRequestEvent,
  AccountNoticeEvent,
  InstanceRemovalMailEvent,
  BundleRestoreMailEvent,
};

const IS_TEST = process.env.NODE_ENV === 'test';

const transporter = skipUndeliverableRecipients(
  nodemailer.createTransport({
    host: IS_TEST ? 'localhost' : process.env.SMTP_HOST || 'mail',
    port: parseInt(process.env.SMTP_PORT || '1025'),
    secure: false,
    // Reuse SMTP connections across the per-recipient sendMail calls instead of
    // opening a fresh connection each time; cap concurrency so a large contact
    // list can't exhaust the relay's connection slots.
    pool: true,
    maxConnections: 5,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  }),
);

const FROM = process.env.MAIL_FROM || 'noreply@dsf-allowlist.local';
const ENV = process.env.DSF_ENVIRONMENT || 'TEST';

async function deliver(to: string | string[], mail: RenderedMail): Promise<void> {
  const recipients = await withSecondaryAddresses(to);
  await transporter.sendMail({ from: FROM, to: recipients.join(','), ...mail });
}

/** Confirmation code to the NEW second address only (never expanded: it is not yet verified). */
export async function sendSecondaryEmailCodeEmail(to: string, code: string): Promise<void> {
  if (IS_TEST) return;
  await transporter.sendMail({ from: FROM, to, ...renderSecondaryEmailCodeMail(code) });
}

/** Notice to the admin's primary address that a second address was added or removed. */
export async function sendSecondaryEmailNoticeEmail(
  primary: string,
  event: SecondaryEmailNoticeEvent,
  address: string,
): Promise<void> {
  if (IS_TEST) return;
  await deliver(primary, renderSecondaryEmailNoticeMail(event, address));
}

export async function sendAdminNewRequestEmail(
  adminEmails: string[],
  orgName: string,
  orgIdentifier: string,
  submittedBy: string,
): Promise<void> {
  if (adminEmails.length === 0 || IS_TEST) return;
  await deliver(adminEmails, renderAdminNewRequestMail(orgName, orgIdentifier, submittedBy));
}

/** Reminder that a request is still waiting for review. */
export async function sendAdminReminderEmail(
  adminEmails: string[],
  orgName: string,
  orgIdentifier: string,
  submittedAt: Date | string,
): Promise<void> {
  if (adminEmails.length === 0 || IS_TEST) return;
  await deliver(adminEmails, renderAdminReminderMail(orgName, orgIdentifier, submittedAt));
}

export async function sendAdminApprovalResultEmail(
  adminEmails: string[],
  orgName: string,
  orgIdentifier: string,
  status: ApprovalStatus,
  resolvedBy: string,
  comment: string | null,
): Promise<void> {
  if (adminEmails.length === 0 || IS_TEST) return;
  await deliver(
    adminEmails,
    renderAdminApprovalResultMail(orgName, orgIdentifier, status, resolvedBy, comment),
  );
}

export async function sendAdminFirstApprovalEmail(
  adminEmails: string[],
  orgName: string,
  orgId: string,
  firstApproverEmail: string,
  silentConsent: boolean,
): Promise<void> {
  if (adminEmails.length === 0 || IS_TEST) return;
  await deliver(
    adminEmails,
    renderAdminFirstApprovalMail(orgName, orgId, firstApproverEmail, silentConsent),
  );
}

export async function sendSiteApprovalResultEmail(
  contactEmails: string[],
  orgName: string,
  status: ApprovalStatus,
  comment: string | null,
): Promise<void> {
  if (contactEmails.length === 0 || IS_TEST) return;
  await deliver(contactEmails, renderSiteApprovalResultMail(orgName, status, comment));
}

/**
 * The post-approval mail for one SITE contact (one recipient at a time so each
 * gets their language): version, change counts, download link, hash, key id.
 */
export async function sendApprovedBundleNotification(
  recipient: { email: string; language: 'en' | 'de' },
  context: Omit<ApprovedBundleMailContext, 'language'>,
): Promise<void> {
  if (IS_TEST) return;
  await deliver(
    recipient.email,
    renderApprovedBundleMail({ ...context, language: recipient.language }),
  );
}

/**
 * The daily "your allow list changed, download it again" mail for one SITE
 * contact (one recipient at a time so each gets their language).
 */
export async function sendAllowListChangeNotice(
  recipient: { email: string; language: 'en' | 'de' },
  context: Omit<AllowListChangeNoticeContext, 'language'>,
): Promise<void> {
  if (IS_TEST) return;
  await deliver(
    recipient.email,
    renderAllowListChangeNoticeMail({ ...context, language: recipient.language }),
  );
}

export async function sendAdminPromotionRequestedEmail(
  recipientAdminEmails: string[],
  targetEmail: string,
  requestedBy: string,
): Promise<void> {
  if (recipientAdminEmails.length === 0 || IS_TEST) return;
  await deliver(recipientAdminEmails, renderAdminPromotionRequestedMail(targetEmail, requestedBy));
}

export async function sendAdminPromotionResultEmail(
  recipients: string[],
  targetEmail: string,
  status: ApprovalStatus | 'CANCELLED',
  reason: string | null,
): Promise<void> {
  if (recipients.length === 0 || IS_TEST) return;
  await deliver(recipients, renderAdminPromotionResultMail(targetEmail, status, reason));
}

export async function sendCertExpiryWarning(
  to: string,
  opts: {
    orgName: string;
    orgIdentifier: string;
    subject: string;
    daysLeft: number;
    validUntil: string;
  },
): Promise<void> {
  if (IS_TEST) return;
  await deliver(to, renderSiteCertExpiryMail(opts));
}

/** Expiry warning for an admin login certificate. */
export async function sendAdminCertExpiryWarning(
  to: string,
  opts: { daysLeft: number; validUntil: string; subject: string },
): Promise<void> {
  if (IS_TEST) return;
  await deliver(to, renderAdminCertExpiryMail(opts));
}

/**
 * Notice that a certificate was added to or removed from an admin account.
 * Without `targetEmail` it addresses the account holder ("your account");
 * with it, another admin is told about that colleague's account.
 */
export async function sendAdminCertChangedEmail(
  to: string,
  opts: {
    change: 'add' | 'remove';
    byAdmin: string;
    fingerprintPrefix: string;
    targetEmail?: string;
  },
): Promise<void> {
  if (IS_TEST) return;
  await deliver(to, renderAdminCertChangedMail(opts));
}

/**
 * Four-eyes recovery of a colleague's admin certificate: the target learns that
 * a certificate was requested for them, requester and target learn the outcome.
 */
export async function sendAdminCertRequestEmail(
  to: string[],
  opts: {
    event: AdminCertRequestEvent;
    targetEmail: string;
    requestedBy: string;
    decidedBy?: string | null;
    fingerprintPrefix: string;
    comment?: string | null;
  },
): Promise<void> {
  if (IS_TEST || to.length === 0) return;
  await deliver(to, renderAdminCertRequestMail(opts));
}

type Opts<F extends (o: never) => unknown> = Parameters<F>[0];

export async function sendAccountNoticeEmail(
  to: string[],
  opts: Opts<typeof renderAccountNoticeMail>,
): Promise<void> {
  if (IS_TEST || to.length === 0) return;
  await deliver(to, renderAccountNoticeMail(opts));
}

export async function sendInstanceRemovalEmail(
  to: string[],
  opts: Opts<typeof renderInstanceRemovalMail>,
): Promise<void> {
  if (IS_TEST || to.length === 0) return;
  await deliver(to, renderInstanceRemovalMail(opts));
}

export async function sendBundleRestoreEmail(
  to: string[],
  opts: Opts<typeof renderBundleRestoreMail>,
): Promise<void> {
  if (IS_TEST || to.length === 0) return;
  await deliver(to, renderBundleRestoreMail(opts));
}

export async function sendTotpResetRequestEmail(
  to: string[],
  opts: Opts<typeof renderTotpResetRequestMail>,
): Promise<void> {
  if (IS_TEST || to.length === 0) return;
  await deliver(to, renderTotpResetRequestMail(opts));
}

export async function sendAdminPromotionTargetEmail(
  to: string,
  requestedBy: string,
): Promise<void> {
  if (IS_TEST || !to) return;
  await deliver(to, renderAdminPromotionTargetMail(requestedBy));
}

/** Notice to an organization's contacts that a login certificate was enabled or removed by an admin. */
export async function sendOrgLoginCertificateChangedEmail(
  to: string[],
  opts: {
    change: 'enable' | 'disable';
    orgName: string;
    byAdmin: string;
    fingerprintPrefix: string;
  },
): Promise<void> {
  if (IS_TEST || to.length === 0) return;
  await deliver(to, renderOrgLoginCertificateMail(opts));
}

/**
 * Incident register notice (mail-templates/incident-mail). One message per
 * recipient, so sites never see each other's addresses. Never carries the
 * incident description.
 */
export async function sendIncidentEmail(
  to: string[],
  context: Omit<IncidentMailContext, 'environment'>,
): Promise<number> {
  const recipients = [...new Set(to.map((e) => e.toLowerCase().trim()).filter(Boolean))];
  if (IS_TEST || recipients.length === 0) return 0;
  const mail = renderIncidentMail({ ...context, environment: ENV });
  for (const recipient of recipients) {
    await deliver(recipient, mail);
  }
  return recipients.length;
}

/** Verification link for one contact address; sends nothing under NODE_ENV=test. */
export async function sendContactVerificationEmail(
  to: string,
  opts: Opts<typeof renderContactVerificationMail>,
): Promise<void> {
  if (IS_TEST) return;
  await deliver(to, renderContactVerificationMail(opts));
}
