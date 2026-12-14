/**
 * dsfTaskLink.ts – link to the draft Task of the DSF process downloadAllowList
 * on a site's own DSF FHIR server (backend twin of frontend/src/lib/dsfTaskLink.ts).
 * The DSF FHIR web UI renders a draft Task as a start-process form.
 * Pure helper, no dependencies.
 */

/** Identifier system|value of the draft download-allow-list Task. */
export const TASK_IDENTIFIER =
  'http://dsf.dev/sid/task-identifier|http://dsf.dev/bpe/Process/downloadAllowList/1.0/task-download-allow-list';

/** Base URL of the FHIR server without trailing slash, or null when it is not a plain http(s) URL. */
function cleanBase(fhirBase: string | null | undefined): string | null {
  const raw = (fhirBase ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** Readable search URL of the draft Task ("|" unescaped), or null for an invalid base. */
export function dsfTaskDisplayUrl(fhirBase: string | null | undefined): string | null {
  const base = cleanBase(fhirBase);
  return base === null ? null : `${base}/Task?identifier=${TASK_IDENTIFIER}&status=draft`;
}

/** Same search with the identifier value URL-encoded; stays one clickable link in mail clients. */
export function dsfTaskSearchUrl(fhirBase: string | null | undefined): string | null {
  const base = cleanBase(fhirBase);
  if (base === null) return null;
  return `${base}/Task?identifier=${encodeURIComponent(TASK_IDENTIFIER)}&status=draft`;
}
