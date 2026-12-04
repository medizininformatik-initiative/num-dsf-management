/**
 * security-mails.ts – texts of the security and four-eyes mails: admin account
 * notices, instance removal, allow-list restore and TOTP reset requests
 * (German, then English). The reason of a request is only ever shown to admins.
 * Pure: no transport.
 * Dependencies: mailCommon, cert-mails (event vocabulary).
 */
import {
  portalUrl,
  renderMailBody,
  subjectPrefix,
  supportAddress,
  type RenderedMail,
} from './mailCommon';
import type { AdminCertRequestEvent } from './cert-mails';

function build(subject: string, paragraphs: string[]): RenderedMail {
  return { subject: `${subjectPrefix()} ${subject}`, ...renderMailBody(paragraphs) };
}

export type AccountNoticeEvent = 'locked' | 'unlocked' | 'removed' | 'totp_reset';

/** `server-cli` is the marker of the server operator acting through the CLI. */
function actor(byAdmin: string, lang: 'de' | 'en'): string {
  if (byAdmin !== 'server-cli') return lang === 'de' ? `von ${byAdmin}` : `by ${byAdmin}`;
  return lang === 'de' ? 'vom Server-Betreiber (per CLI)' : 'by the server operator (via CLI)';
}

export function renderAccountNoticeMail(opts: {
  event: AccountNoticeEvent;
  audience: 'target' | 'admins';
  targetEmail: string;
  byAdmin: string;
}): RenderedMail {
  const own = opts.audience === 'target';
  const de = {
    locked: 'gesperrt',
    unlocked: 'entsperrt',
    removed: 'vom Portal-Zugang entfernt',
    totp_reset: 'zurückgesetzt (TOTP)',
  }[opts.event];
  const en = {
    locked: 'locked',
    unlocked: 'unlocked',
    removed: 'removed from portal access',
    totp_reset: 'reset (TOTP)',
  }[opts.event];
  const quorum = opts.event === 'removed' || opts.event === 'locked';
  const deAcc = own ? 'Ihr Konto' : `Das Admin-Konto ${opts.targetEmail}`;
  const enAcc = own ? 'your account' : `The admin account ${opts.targetEmail}`;
  const deTail = own
    ? `Nicht erwartet? Bitte sofort an ${supportAddress()}.`
    : quorum
      ? 'Damit hat sich der Admin-Kreis (Quorum) geändert.'
      : '';
  const enTail = own
    ? `Not expected? Contact ${supportAddress()} immediately.`
    : quorum
      ? 'The admin quorum has changed.'
      : '';
  // The target may be a plain site user: only the admins' mail speaks of an admin account.
  const subject = own
    ? {
        locked: 'Portal-Zugang gesperrt',
        unlocked: 'Portal-Zugang entsperrt',
        removed: 'Portal-Zugang entfernt',
        totp_reset: 'TOTP zurückgesetzt',
      }[opts.event]
    : `Admin-Konto ${de}`;
  return build(subject, [
    `${deAcc} wurde ${actor(opts.byAdmin, 'de')} ${de}. ${deTail}`.trim(),
    `${own ? 'Your account' : enAcc} was ${en} ${actor(opts.byAdmin, 'en')}. ${enTail}`.trim(),
  ]);
}

export type InstanceRemovalMailEvent = 'requested' | 'confirmed' | 'cancelled';

export function renderInstanceRemovalMail(opts: {
  event: InstanceRemovalMailEvent;
  audience: 'admins' | 'site';
  orgName: string;
  requestedBy: string;
  decidedBy?: string | null;
  reason?: string | null;
}): RenderedMail {
  const { orgName, requestedBy } = opts;
  if (opts.audience === 'site') {
    const support = supportAddress();
    return build(`${orgName} von der Allow-List entfernt`, [
      `${orgName} wurde von der Allow-List entfernt und kann sich nicht mehr anmelden. Fragen? Bitte an ${support}.`,
      `${orgName} was withdrawn from the allow list and can no longer log in. Questions? Contact ${support}.`,
    ]);
  }
  const by = opts.decidedBy ? ` (${opts.decidedBy})` : '';
  const reasonDe = opts.reason ? `\nBegründung: ${opts.reason}` : '';
  const reasonEn = opts.reason ? `\nReason: ${opts.reason}` : '';
  const link = `\nPrüfen: ${portalUrl()}/app/admin`;
  const copy = {
    requested: {
      subject: `Entfernung beantragt: ${orgName}`,
      de: `${requestedBy} hat die Entfernung von ${orgName} beantragt. Ein Admin eines anderen Standorts muss bestätigen.${reasonDe}${link}`,
      en: `${requestedBy} requested the removal of ${orgName}. An admin of another site has to confirm.${reasonEn}\nReview: ${portalUrl()}/app/admin`,
    },
    confirmed: {
      subject: `Entfernung bestätigt: ${orgName}`,
      de: `Die Entfernung von ${orgName} wurde bestätigt${by}. Der Standort ist von der Allow-List entfernt.${reasonDe}`,
      en: `The removal of ${orgName} was confirmed${by}. The site is withdrawn from the allow list.${reasonEn}`,
    },
    cancelled: {
      subject: `Entfernung abgebrochen: ${orgName}`,
      de: `Der Antrag auf Entfernung von ${orgName} wurde zurückgezogen oder abgelehnt${by}.${reasonDe}`,
      en: `The request to remove ${orgName} was withdrawn or declined${by}.${reasonEn}`,
    },
  }[opts.event];
  return build(copy.subject, [copy.de, copy.en]);
}

export type BundleRestoreMailEvent = AdminCertRequestEvent;

export function renderBundleRestoreMail(opts: {
  event: BundleRestoreMailEvent;
  sourceVersion: number | null;
  resultingVersion?: number | null;
  requestedBy: string;
  decidedBy?: string | null;
  reason?: string | null;
  comment?: string | null;
}): RenderedMail {
  const v = opts.sourceVersion === null ? 'unbekannt' : String(opts.sourceVersion);
  const vEn = opts.sourceVersion === null ? 'unknown' : String(opts.sourceVersion);
  const by = opts.decidedBy ? ` (${opts.decidedBy})` : '';
  const newV = opts.resultingVersion != null ? ` Neue Version: ${opts.resultingVersion}.` : '';
  const newVEn = opts.resultingVersion != null ? ` New version: ${opts.resultingVersion}.` : '';
  const extraDe = [
    opts.reason && `Begründung: ${opts.reason}`,
    opts.comment && `Kommentar: ${opts.comment}`,
  ]
    .filter(Boolean)
    .join(' ');
  const extraEn = [
    opts.reason && `Reason: ${opts.reason}`,
    opts.comment && `Comment: ${opts.comment}`,
  ]
    .filter(Boolean)
    .join(' ');
  const copy: Record<BundleRestoreMailEvent, { subject: string; de: string; en: string }> = {
    requested: {
      subject: 'Wiederherstellung der Allow-List beantragt',
      de: `${opts.requestedBy} hat die Wiederherstellung der Allow-List-Version ${v} beantragt. Ein Admin eines anderen Standorts muss zustimmen.`,
      en: `${opts.requestedBy} requested to restore allow list version ${vEn}. An admin of another site has to approve.`,
    },
    approved: {
      subject: 'Wiederherstellung der Allow-List freigegeben',
      de: `Die Wiederherstellung der Allow-List-Version ${v} wurde freigegeben${by}.${newV}`,
      en: `The restore of allow list version ${vEn} was approved${by}.${newVEn}`,
    },
    rejected: {
      subject: 'Wiederherstellung der Allow-List abgelehnt',
      de: `Die Wiederherstellung der Allow-List-Version ${v} wurde abgelehnt${by}.`,
      en: `The restore of allow list version ${vEn} was rejected${by}.`,
    },
    cancelled: {
      subject: 'Wiederherstellung der Allow-List beendet',
      de: `Der Antrag auf Wiederherstellung der Allow-List-Version ${v} wurde zurückgezogen oder ist abgelaufen.`,
      en: `The request to restore allow list version ${vEn} was withdrawn or has expired.`,
    },
  };
  const c = copy[opts.event];
  return build(c.subject, [`${c.de} ${extraDe}`.trim(), `${c.en} ${extraEn}`.trim()]);
}

export function renderTotpResetRequestMail(opts: {
  event: AdminCertRequestEvent;
  targetEmail: string;
  requestedBy: string;
  decidedBy?: string | null;
  comment?: string | null;
}): RenderedMail {
  const by = opts.decidedBy ? ` (${opts.decidedBy})` : '';
  const t = opts.targetEmail;
  const reasonDe = opts.comment ? ` Begründung: ${opts.comment}` : '';
  const reasonEn = opts.comment ? ` Reason: ${opts.comment}` : '';
  const copy: Record<AdminCertRequestEvent, { subject: string; de: string; en: string }> = {
    requested: {
      subject: 'TOTP-Zurücksetzung beantragt',
      de: `${opts.requestedBy} hat beantragt, den TOTP-Faktor von ${t} zurückzusetzen. Das passiert erst, wenn ein Admin eines anderen Standorts zustimmt.`,
      en: `${opts.requestedBy} requested to reset the TOTP of ${t}. This only happens once an admin of another site approves.`,
    },
    approved: {
      subject: 'TOTP zurückgesetzt',
      de: `Der TOTP-Faktor von ${t} wurde zurückgesetzt${by}. Er muss beim nächsten Login neu eingerichtet werden.`,
      en: `The TOTP of ${t} was reset${by}. It has to be set up again at the next login.`,
    },
    rejected: {
      subject: 'TOTP-Zurücksetzung abgelehnt',
      de: `Der Antrag, den TOTP-Faktor von ${t} zurückzusetzen, wurde abgelehnt${by}.${reasonDe}`,
      en: `The request to reset the TOTP of ${t} was rejected${by}.${reasonEn}`,
    },
    cancelled: {
      subject: 'TOTP-Zurücksetzung beendet',
      de: `Der Antrag, den TOTP-Faktor von ${t} zurückzusetzen, wurde zurückgezogen oder ist abgelaufen.`,
      en: `The request to reset the TOTP of ${t} was withdrawn or has expired.`,
    },
  };
  const c = copy[opts.event];
  const s = supportAddress();
  return build(c.subject, [
    `${c.de} Nicht erwartet? Bitte sofort an ${s}.`,
    `${c.en} Not expected? Contact ${s} immediately.`,
  ]);
}
