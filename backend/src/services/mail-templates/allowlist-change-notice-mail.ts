/**
 * allowlist-change-notice-mail.ts – Short mail to the contacts of a site that
 * has a newer allow list than its DSF last downloaded: which organizations
 * were added, removed or changed, per endpoint the site's FHIR server, the
 * link to the draft downloadAllowList Task and the download URL, a short
 * 3-step guide, and, when new partners are involved, that they stay rejected
 * until then. The subject and an extra paragraph carry the urgency (HRP:
 * urgent, DMS: important); reminders prefix the subject.
 * Addresses the site informally (German "ihr/euch"). German or English by
 * the contact's language.
 * Pure: no transport. Dependencies: mailCommon, lib/dsfTaskLink, lib/allowListUrgency.
 */
import { dsfTaskSearchUrl } from '../../lib/dsfTaskLink';
import type { NoticeUrgency } from '../../lib/allowListUrgency';
import { renderMailBody, subjectPrefix, type MailLanguage, type RenderedMail } from './mailCommon';

/** Names listed per category before the rest is summarized as "+N more". */
export const MAX_LISTED_NAMES = 20;

export interface AllowListChangeNoticeContext {
  language: MailLanguage;
  environment: string; // TEST | PRODUCTION
  siteName: string;
  versionNumber: number; // current bundle_versions.version_number
  /** Endpoints of the site: identifier and the FHIR base URL of its own DSF server. */
  endpoints: Array<{ identifier: string; address: string | null }>;
  /** Base URL of the portal, without trailing slash (the host serving /fhir/Bundle). */
  portalUrl: string;
  /** Allow-list version the site's DSF last downloaded; absent if it never did. */
  fetchedVersion?: number;
  /** Absent when no comparison was possible (never fetched, version too old). */
  changes?: { added: string[]; removed: string[]; changed: string[] };
  supportEmail: string;
  /** Default NORMAL. */
  urgency?: NoticeUrgency;
  /** Names of the affected partners holding HRP / DMS (URGENT / IMPORTANT paragraph). */
  affected?: { hrp: string[]; dms: string[] };
  /** 1..3 when this mail is a reminder for an URGENT notice. */
  reminder?: number;
}

function nameList(names: string[], de: boolean): string {
  const shown = names.slice(0, MAX_LISTED_NAMES).map((n) => `  - ${n}`);
  const rest = names.length - MAX_LISTED_NAMES;
  if (rest > 0) shown.push(de ? `  … +${rest} weitere` : `  … +${rest} more`);
  return shown.join('\n');
}

function urgencyParagraph(ctx: AllowListChangeNoticeContext, de: boolean): string | null {
  const hrp = ctx.affected?.hrp ?? [];
  const dms = ctx.affected?.dms ?? [];
  if (ctx.urgency === 'URGENT' && hrp.length > 0) {
    const names = hrp.join(', ');
    return de
      ? `Betroffen ist ${names} (HRP). Bis ihr neu ladet, scheitern Anfragen von ${names} an euren Standort, z. B. Machbarkeitsabfragen.`
      : `Affected: ${names} (HRP). Until you download again, requests from ${names} to your site fail, e.g. feasibility queries.`;
  }
  if (ctx.urgency === 'IMPORTANT' && dms.length > 0) {
    const names = dms.join(', ');
    return de
      ? `Betroffen ist ${names} (DMS). Bis ihr neu ladet, können Datenübermittlungen an ${names} scheitern.`
      : `Affected: ${names} (DMS). Until you download again, data transfers to ${names} may fail.`;
  }
  return null;
}

function subjectText(urgency: NoticeUrgency, de: boolean): string {
  if (urgency === 'URGENT') {
    return de
      ? 'DRINGEND: Eure Allow-List hat sich geändert – bitte sofort neu laden'
      : 'URGENT: Your allow list changed – please download it now';
  }
  if (urgency === 'IMPORTANT') {
    return de
      ? 'Wichtig: Eure Allow-List hat sich geändert – bitte neu laden'
      : 'Important: Your allow list changed – please download it again';
  }
  return de
    ? 'Eure Allow-List hat sich geändert – bitte neu laden'
    : 'Your allow list changed – please download it again';
}

/** One block per endpoint: the site's FHIR server, the draft Task link and the download URL. */
function endpointBlock(
  ep: { identifier: string; address: string | null },
  ctx: AllowListChangeNoticeContext,
  de: boolean,
  several: boolean,
): string {
  const lines: string[] = [];
  if (several) lines.push(`Endpoint ${ep.identifier}:`);
  const taskLink = dsfTaskSearchUrl(ep.address);
  if (taskLink !== null) {
    lines.push(`${de ? 'Euer FHIR-Server' : 'Your FHIR server'}: ${ep.address!.trim()}`);
    lines.push(`${de ? 'Task-Link' : 'Task link'}: ${taskLink}`);
  }
  lines.push(
    `${de ? 'Download-URL' : 'Download URL'}: ${ctx.portalUrl}/fhir/Bundle/${ep.identifier}`,
  );
  return lines.join('\n');
}

export function renderAllowListChangeNoticeMail(ctx: AllowListChangeNoticeContext): RenderedMail {
  const de = ctx.language === 'de';
  const c = ctx.changes;
  const urgency = ctx.urgency ?? 'NORMAL';
  const hasFetched = ctx.fetchedVersion !== undefined;
  const intro = de
    ? `für ${ctx.siteName} gibt es eine neue Allow-List (v${ctx.versionNumber}).` +
      (hasFetched
        ? ` Euer DSF hat zuletzt v${ctx.fetchedVersion} geladen.`
        : ' Euer DSF hat sie noch nicht geladen.')
    : `there is a new allow list for ${ctx.siteName} (v${ctx.versionNumber}).` +
      (hasFetched
        ? ` Your DSF last downloaded v${ctx.fetchedVersion}.`
        : ' Your DSF has not downloaded it yet.');
  const paragraphs = [de ? 'Hallo,' : 'Hello,', intro];
  const urgent = urgencyParagraph(ctx, de);
  if (urgent) paragraphs.push(urgent);

  const sections: Array<[string[] | undefined, string, string]> = [
    [c?.added, 'Neu', 'Added'],
    [c?.removed, 'Entfernt', 'Removed'],
    [c?.changed, 'Geändert', 'Changed'],
  ];
  for (const [names, labelDe, labelEn] of sections) {
    if (names && names.length > 0) {
      paragraphs.push(`${de ? labelDe : labelEn} (${names.length}):\n${nameList(names, de)}`);
    }
  }

  paragraphs.push(
    de
      ? 'Bitte startet auf eurem DSF den Prozess downloadAllowList:'
      : 'Please start the process downloadAllowList on your DSF:',
  );
  const several = ctx.endpoints.length > 1;
  for (const ep of ctx.endpoints) paragraphs.push(endpointBlock(ep, ctx, de, several));
  paragraphs.push(
    de
      ? '1. Öffnet den Task-Link (Anmeldung mit eurem Admin-Zertifikat).\n2. Tragt die Download-URL in das Formular ein.\n3. Klickt auf „Start“. Danach stehen die neuen Partner unter Organization.'
      : '1. Open the task link (log in with your admin certificate).\n2. Enter the download URL in the form.\n3. Click "Start". Afterwards the new partners appear under Organization.',
  );

  if (!c || c.added.length > 0) {
    paragraphs.push(
      de
        ? 'Bis dahin lehnt euer DSF Anfragen neuer Partner ab, und Ping-Tests zu ihnen melden „not-allowed“.'
        : 'Until then, your DSF rejects requests from new partners, and ping tests to them report "not-allowed".',
    );
  }
  paragraphs.push(
    de
      ? `Bei Fragen schreibt an ${ctx.supportEmail}.`
      : `If you have questions, write to ${ctx.supportEmail}.`,
  );

  const reminder = ctx.reminder ? `${de ? 'Erinnerung' : 'Reminder'} (${ctx.reminder}/3): ` : '';
  return {
    subject: `${subjectPrefix(ctx.environment)} ${reminder}${subjectText(urgency, de)}`,
    ...renderMailBody(paragraphs),
  };
}
