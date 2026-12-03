/**
 * incident-mail.ts – Notification mail of the incident register, German and
 * English in one message: one sentence per language, the incident title,
 * escalation level, actor and a portal link. The reporter's description is
 * never part of the mail: it stays in the portal, visible to admins and the
 * reporter only.
 * Pure: no transport. Dependencies: mailCommon.
 */
import { renderMailBody, subjectPrefix, type RenderedMail } from './mailCommon';

/** `measures`: the sites are told about measures that did not withdraw the site. */
export type IncidentMailEvent =
  | 'reported'
  | 'confirmed'
  | 'suspended'
  | 'measures'
  | 'lifted'
  | 'closed';

export interface IncidentMailContext {
  event: IncidentMailEvent;
  environment: string;
  title: string;
  /** Affected site as "Name (identifier)", or null when unknown. */
  site: string | null;
  escalationLevel: number;
  actor: string;
  /** Allow-list version published by a suspension or its lifting. */
  versionNumber?: number | null;
  link: string;
}

const SUBJECT: Record<IncidentMailEvent, { de: string; en: string }> = {
  reported: { de: 'Sicherheitsvorfall gemeldet', en: 'Security incident reported' },
  confirmed: { de: 'Sicherheitsvorfall bestätigt', en: 'Security incident confirmed' },
  suspended: { de: 'Standort gesperrt', en: 'Site suspended' },
  measures: { de: 'Maßnahmen gegen einen Standort', en: 'Measures taken against a site' },
  lifted: { de: 'Sperre aufgehoben', en: 'Suspension lifted' },
  closed: { de: 'Sicherheitsvorfall abgeschlossen', en: 'Security incident closed' },
};

const INTRO: Record<IncidentMailEvent, { de: string; en: string }> = {
  reported: {
    de: 'Ein Sicherheitsvorfall wurde gemeldet und wartet auf Bestätigung.',
    en: 'A security incident was reported and awaits confirmation.',
  },
  confirmed: {
    de: 'Ein Sicherheitsvorfall wurde bestätigt. Bitte prüfen Sie, ob Ihr Standort betroffen ist.',
    en: 'A security incident was confirmed. Please check whether your site is affected.',
  },
  suspended: {
    de: 'Der betroffene Standort wurde gesperrt und aus der Allow List genommen.',
    en: 'The affected site was suspended and taken out of the allow list.',
  },
  measures: {
    de: 'Gegen den betroffenen Standort wurden Maßnahmen ergriffen (zum Beispiel gesperrte Zertifikate oder entfernte Logins).',
    en: 'Measures were taken against the affected site (for example blocked certificates or removed logins).',
  },
  lifted: {
    de: 'Die Sperre des Standorts wurde aufgehoben. Gesperrte Zertifikate bleiben gesperrt.',
    en: 'The suspension of the site was lifted. Blocked certificates stay blocked.',
  },
  closed: {
    de: 'Der Sicherheitsvorfall wurde abgeschlossen.',
    en: 'The security incident was closed.',
  },
};

export function renderIncidentMail(ctx: IncidentMailContext): RenderedMail {
  const s = SUBJECT[ctx.event];
  const intro = INTRO[ctx.event];
  const version = ctx.versionNumber ? ` · Allow List v${ctx.versionNumber}` : '';
  return {
    subject: `${subjectPrefix(ctx.environment)} ${s.de} / ${s.en}: ${ctx.site ?? ctx.title}`,
    ...renderMailBody([
      `${intro.de}\n${intro.en}`,
      `Vorfall: ${ctx.title} · Stufe ${ctx.escalationLevel} · durch ${ctx.actor}${version}\nDetails: ${ctx.link}`,
    ]),
  };
}
