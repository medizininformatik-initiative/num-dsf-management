/**
 * approval-mails.ts – texts of the approval workflow and admin promotion mails
 * (admins: German only; site contacts: German, then English). Pure: no transport.
 * Dependencies: mailCommon.
 */
import {
  formatDate,
  portalUrl,
  renderMailBody,
  subjectPrefix,
  supportAddress,
  type RenderedMail,
} from './mailCommon';

export type ApprovalStatus = 'APPROVED' | 'REJECTED';

function build(subject: string, paragraphs: string[]): RenderedMail {
  return { subject: `${subjectPrefix()} ${subject}`, ...renderMailBody(paragraphs) };
}

const adminLink = (path = ''): string => `Prüfen: ${portalUrl()}/app/admin${path}`;

export function renderAdminNewRequestMail(
  orgName: string,
  orgId: string,
  submittedBy: string,
): RenderedMail {
  return build(`Neuer Antrag: ${orgName}`, [
    `${orgName} (${orgId}) hat einen Freigabeantrag eingereicht (${submittedBy}).`,
    adminLink(),
  ]);
}

export function renderAdminReminderMail(
  orgName: string,
  orgId: string,
  submittedAt: Date | string,
): RenderedMail {
  return build(`Erinnerung: Antrag von ${orgName} offen`, [
    `Der Antrag von ${orgName} (${orgId}) vom ${formatDate(submittedAt, 'de')} wartet noch auf Prüfung.`,
    adminLink(),
  ]);
}

/** Days of silence after which a request with one approval counts as approved. */
export function silentConsentDays(): number {
  return parseInt(process.env.APPROVAL_SILENT_CONSENT_DAYS || '7', 10);
}

export function renderAdminFirstApprovalMail(
  orgName: string,
  orgId: string,
  firstApprover: string,
  silentConsent: boolean,
): RenderedMail {
  const next = silentConsent
    ? `Es fehlt die Entscheidung eines Admins von einem anderen Standort; ohne Ablehnung gilt der Antrag nach ${silentConsentDays()} Tagen als genehmigt.`
    : 'Der Antrag wurde von einem Admin eingereicht und braucht deshalb die Genehmigung eines Admins von einem anderen Standort.';
  return build(`1 von 2 Genehmigungen: ${orgName}`, [
    `${firstApprover} hat den Antrag von ${orgName} (${orgId}) genehmigt. ${next}`,
    adminLink(),
  ]);
}

export function renderAdminApprovalResultMail(
  orgName: string,
  orgId: string,
  status: ApprovalStatus,
  resolvedBy: string,
  comment: string | null,
): RenderedMail {
  const approved = status === 'APPROVED';
  const paragraphs = [
    `${resolvedBy} hat den Antrag von ${orgName} (${orgId}) ${approved ? 'genehmigt' : 'abgelehnt'}.`,
  ];
  if (comment) paragraphs.push(`Begründung: ${comment}`);
  return build(`${approved ? 'Genehmigt' : 'Abgelehnt'}: ${orgName}`, paragraphs);
}

export function renderSiteApprovalResultMail(
  orgName: string,
  status: ApprovalStatus,
  comment: string | null,
): RenderedMail {
  const approved = status === 'APPROVED';
  const url = `${portalUrl()}/app`;
  const support = supportAddress();
  const de = [`Ihr Antrag für ${orgName} wurde ${approved ? 'genehmigt' : 'abgelehnt'}.`];
  const en = [`Your request for ${orgName} was ${approved ? 'approved' : 'rejected'}.`];
  if (comment) {
    de.push(`Begründung: ${comment}`);
    en.push(`Reason: ${comment}`);
  }
  if (!approved) {
    de.push(`Korrigieren und neu einreichen: ${url}`);
    en.push(`Correct and resubmit: ${url}`);
  }
  de.push(`Fragen: ${support}`);
  en.push(`Questions: ${support}`);
  return build(`${approved ? 'Antrag genehmigt' : 'Antrag abgelehnt'}: ${orgName}`, [
    de.join('\n'),
    en.join('\n'),
  ]);
}

export function renderAdminPromotionRequestedMail(
  targetEmail: string,
  requestedBy: string,
): RenderedMail {
  return build(`Admin-Beförderung beantragt: ${targetEmail}`, [
    `${requestedBy} hat beantragt, ${targetEmail} zum Admin zu befördern. Zwei Admins von verschiedenen Standorten müssen zustimmen.`,
    `Prüfen: ${portalUrl()}/app/admin/promotions`,
  ]);
}

export function renderAdminPromotionResultMail(
  targetEmail: string,
  status: ApprovalStatus | 'CANCELLED',
  reason: string | null,
): RenderedMail {
  const word = { APPROVED: 'genehmigt', REJECTED: 'abgelehnt', CANCELLED: 'zurückgezogen' }[status];
  const paragraphs = [`Der Antrag, ${targetEmail} zum Admin zu befördern, wurde ${word}.`];
  if (reason) paragraphs.push(`Begründung: ${reason}`);
  return build(`Admin-Beförderung ${word}: ${targetEmail}`, paragraphs);
}

/** To the promotion target: admin rights were requested for them. */
export function renderAdminPromotionTargetMail(requestedBy: string): RenderedMail {
  return build('Admin-Rechte für Sie beantragt', [
    `${requestedBy} hat Admin-Rechte für Sie beantragt. Sie werden erst Admin, wenn ein Admin eines anderen Standorts zustimmt.`,
    `${requestedBy} requested admin rights for you. You only become admin once an admin of another site approves.`,
  ]);
}
