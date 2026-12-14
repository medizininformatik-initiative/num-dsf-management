/**
 * allowlist-change-notice-mail.ts – Mail to the contacts of a site whose view
 * of the allow list changed while its DSF still holds an older version: which
 * organizations were added, removed or changed, and the downloadAllowList
 * address to start. German or English by the contact's language.
 * Pure: no transport. Dependencies: mailCommon.
 */
import { renderMailBody, subjectPrefix, type MailLanguage, type RenderedMail } from './mailCommon';

/** Names listed per category before the rest is summarized as "+N more". */
export const MAX_LISTED_NAMES = 20;

export interface AllowListChangeNoticeContext {
  language: MailLanguage;
  environment: string; // TEST | PRODUCTION
  siteName: string;
  versionNumber: number; // current bundle_versions.version_number
  /** Endpoint identifiers of the site; one download address each. */
  endpointIdentifiers: string[];
  /** Base URL of the portal, without trailing slash (the host serving /fhir/Bundle). */
  portalUrl: string;
  /** Absent when no comparison was possible (never fetched, version too old). */
  changes?: { added: string[]; removed: string[]; changed: string[] };
  supportEmail: string;
}

function nameList(names: string[], de: boolean): string {
  const shown = names.slice(0, MAX_LISTED_NAMES).map((n) => `  - ${n}`);
  const rest = names.length - MAX_LISTED_NAMES;
  if (rest > 0) shown.push(de ? `  … +${rest} weitere` : `  … +${rest} more`);
  return shown.join('\n');
}

export function renderAllowListChangeNoticeMail(ctx: AllowListChangeNoticeContext): RenderedMail {
  const de = ctx.language === 'de';
  const c = ctx.changes;
  const intro = de
    ? `die Allow-Liste für ${ctx.siteName} hat sich geändert (aktuelle Version: v${ctx.versionNumber}). Ihr DSF hält noch eine ältere Version.`
    : `the allow list for ${ctx.siteName} has changed (current version: v${ctx.versionNumber}). Your DSF still holds an older version.`;
  const paragraphs = [de ? 'Guten Tag,' : 'Hello,', intro];

  const sections: Array<[string[] | undefined, string, string]> = [
    [c?.added, 'Neu hinzugekommene Organisationen', 'Added organizations'],
    [c?.removed, 'Entfernte Organisationen', 'Removed organizations'],
    [c?.changed, 'Geänderte Organisationen', 'Changed organizations'],
  ];
  for (const [names, labelDe, labelEn] of sections) {
    if (names && names.length > 0) {
      paragraphs.push(`${de ? labelDe : labelEn} (${names.length}):\n${nameList(names, de)}`);
    }
  }

  const urls = ctx.endpointIdentifiers
    .map((id) => `  ${ctx.portalUrl}/fhir/Bundle/${id}`)
    .join('\n');
  paragraphs.push(
    de
      ? `Bitte starten Sie auf Ihrem DSF den Prozess downloadAllowList mit der folgenden Adresse (je Endpunkt):\n${urls}`
      : `Please start the DSF process downloadAllowList on your DSF with the following address (one per endpoint):\n${urls}`,
    de
      ? 'Erst ein erneuter Download macht die neuen Partner erreichbar. Bis dahin melden Ping-Tests gegenüber diesen Partnern "not-allowed".'
      : 'Only a fresh download makes the new partners reachable. Until then, ping tests towards them report "not-allowed".',
    de ? `Fragen: ${ctx.supportEmail}` : `Questions: ${ctx.supportEmail}`,
  );

  return {
    subject: `${subjectPrefix(ctx.environment)} ${
      de
        ? 'Ihre Allow-Liste hat sich geändert – bitte neu laden'
        : 'Your allow list changed – please download it again'
    }`,
    ...renderMailBody(paragraphs),
  };
}
