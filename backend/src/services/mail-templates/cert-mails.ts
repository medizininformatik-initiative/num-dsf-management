/**
 * cert-mails.ts – texts of the certificate mails: expiry warnings and login
 * certificate notices for sites (German, then English) and the admin
 * certificate mails (German only). Pure: no transport.
 * Dependencies: mailCommon.
 */
import {
  commonName,
  formatDate,
  portalUrl,
  renderMailBody,
  subjectPrefix,
  supportAddress,
  type RenderedMail,
} from './mailCommon';

function build(subject: string, paragraphs: string[]): RenderedMail {
  return { subject: `${subjectPrefix()} ${subject}`, ...renderMailBody(paragraphs) };
}

const tage = (n: number): string => `${n} ${n === 1 ? 'Tag' : 'Tagen'}`;
const days = (n: number): string => `${n} ${n === 1 ? 'day' : 'days'}`;

export function renderSiteCertExpiryMail(opts: {
  orgName: string;
  orgIdentifier: string;
  subject: string;
  daysLeft: number;
  validUntil: string;
}): RenderedMail {
  const url = `${portalUrl()}/app`;
  const { orgName, orgIdentifier: orgId, subject: dn, daysLeft } = opts;
  return build(`Zertifikat läuft am ${formatDate(opts.validUntil, 'de')} ab: ${commonName(dn)}`, [
    `Das Zertifikat ${dn} von ${orgName} (${orgId}) läuft in ${tage(daysLeft)} ab.\nErneuern: ${url}`,
    `The certificate ${dn} of ${orgName} (${orgId}) expires in ${days(daysLeft)} (${formatDate(opts.validUntil, 'en')}).\nRenew: ${url}`,
  ]);
}

export function renderOrgLoginCertificateMail(opts: {
  change: 'enable' | 'disable';
  orgName: string;
  byAdmin: string;
  fingerprintPrefix: string;
}): RenderedMail {
  const enabled = opts.change === 'enable';
  const fp = `${opts.fingerprintPrefix}…`;
  const support = supportAddress();
  return build(enabled ? 'Anmelde-Zertifikat freigegeben' : 'Anmelde-Zertifikat entfernt', [
    `${opts.byAdmin} hat für ${opts.orgName} ein Anmelde-Zertifikat ${enabled ? 'freigegeben' : 'entfernt'} (Fingerabdruck ${fp}). Nicht von Ihnen veranlasst? Bitte sofort an ${support}.`,
    `${opts.byAdmin} ${enabled ? 'enabled' : 'removed'} a login certificate for ${opts.orgName} (fingerprint ${fp}). Not initiated by you? Contact ${support} immediately.`,
  ]);
}

export function renderAdminCertExpiryMail(opts: {
  daysLeft: number;
  validUntil: string;
  subject: string;
}): RenderedMail {
  return build(`Ihr Admin-Zertifikat läuft am ${formatDate(opts.validUntil, 'de')} ab`, [
    `Ihr Admin-Zertifikat (${opts.subject}) läuft in ${tage(opts.daysLeft)} ab. Danach können Sie sich nicht mehr anmelden, und nur ein anderer Admin kann ein neues hinterlegen.`,
    `Nachfolger hinterlegen: ${portalUrl()}/app/admin/certificates`,
  ]);
}

/** A certificate was added to or removed from an admin account (`targetEmail`: a colleague's account). */
export function renderAdminCertChangedMail(opts: {
  change: 'add' | 'remove';
  byAdmin: string;
  fingerprintPrefix: string;
  targetEmail?: string;
}): RenderedMail {
  const added = opts.change === 'add';
  const account = opts.targetEmail ? `das Admin-Konto ${opts.targetEmail}` : 'Ihr Admin-Konto';
  return build(added ? 'Admin-Zertifikat hinterlegt' : 'Admin-Zertifikat entfernt', [
    `${opts.byAdmin} hat für ${account} ein Zertifikat ${added ? 'hinterlegt' : 'entfernt'} (Fingerabdruck ${opts.fingerprintPrefix}…). Nicht von Ihnen veranlasst? Bitte sofort an ${supportAddress()}.`,
  ]);
}

export type AdminCertRequestEvent = 'requested' | 'approved' | 'rejected' | 'cancelled';

/** Four-eyes recovery of an admin certificate: request, approval, rejection, withdrawal. */
export function renderAdminCertRequestMail(opts: {
  event: AdminCertRequestEvent;
  targetEmail: string;
  requestedBy: string;
  decidedBy?: string | null;
  fingerprintPrefix: string;
  comment?: string | null;
}): RenderedMail {
  const by = opts.decidedBy ? ` (${opts.decidedBy})` : '';
  const target = `für ${opts.targetEmail} (Fingerabdruck ${opts.fingerprintPrefix}…)`;
  const reason = opts.comment ? ` Begründung: ${opts.comment}` : '';
  const copy: Record<AdminCertRequestEvent, { subject: string; text: string }> = {
    requested: {
      subject: 'Admin-Zertifikat beantragt',
      text: `${opts.requestedBy} hat ein Admin-Zertifikat ${target} beantragt. Es wird erst aktiv, wenn ein Admin eines anderen Standorts zustimmt.`,
    },
    approved: {
      subject: 'Admin-Zertifikat freigegeben',
      text: `Der Antrag auf ein Admin-Zertifikat ${target} wurde freigegeben${by}. Das Zertifikat ist jetzt aktiv.`,
    },
    rejected: {
      subject: 'Admin-Zertifikat abgelehnt',
      text: `Der Antrag auf ein Admin-Zertifikat ${target} wurde abgelehnt${by}.${reason}`,
    },
    cancelled: {
      subject: 'Admin-Zertifikat: Antrag beendet',
      text: `Der Antrag auf ein Admin-Zertifikat ${target} wurde zurückgezogen oder ist abgelaufen.`,
    },
  };
  const c = copy[opts.event];
  return build(c.subject, [`${c.text} Nicht erwartet? Bitte sofort an ${supportAddress()}.`]);
}
