/**
 * allowlist-change-notice-mail.ts – Short mail to the contacts of a site that
 * has a newer allow list than its DSF last downloaded: which organizations
 * were added, removed or changed, the downloadAllowList address(es) to start,
 * and, when new partners are involved, that they stay rejected until then.
 * Addresses the site informally (German "ihr/euch"). German or English by
 * the contact's language.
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
  /** Allow-list version the site's DSF last downloaded; absent if it never did. */
  fetchedVersion?: number;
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

  const several = ctx.endpointIdentifiers.length > 1;
  const urls = ctx.endpointIdentifiers
    .map((id) => `${several ? '  ' : ''}${ctx.portalUrl}/fhir/Bundle/${id}`)
    .join('\n');
  if (de) {
    paragraphs.push(
      several
        ? `Bitte startet auf eurem DSF den Prozess downloadAllowList, je Endpoint mit einer dieser Adressen:\n${urls}`
        : `Bitte startet auf eurem DSF den Prozess downloadAllowList mit dieser Adresse:\n${urls}`,
    );
  } else {
    paragraphs.push(
      several
        ? `Please start the process downloadAllowList on your DSF, with one of these URLs per endpoint:\n${urls}`
        : `Please start the process downloadAllowList on your DSF with this URL:\n${urls}`,
    );
  }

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

  return {
    subject: `${subjectPrefix(ctx.environment)} ${
      de
        ? 'Eure Allow-List hat sich geändert – bitte neu laden'
        : 'Your allow list changed – please download it again'
    }`,
    ...renderMailBody(paragraphs),
  };
}
