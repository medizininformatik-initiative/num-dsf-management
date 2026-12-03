/**
 * mailCommon.ts – shared building blocks of all notification mails: subject
 * prefix, German/ISO date format, support address, portal URL and the IMI
 * signature that closes every text and HTML part. Pure: no transport.
 * Dependencies: lib/escapeHtml.
 */
import { escapeHtml as esc } from '../../lib/escapeHtml';

export type MailLanguage = 'de' | 'en';

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

/** `[DSF Management · TEST]` – read lazily so tests can switch the environment. */
export function subjectPrefix(env: string = process.env.DSF_ENVIRONMENT || 'TEST'): string {
  return `[DSF Management · ${env}]`;
}

export function portalUrl(): string {
  return process.env.FRONTEND_URL || 'http://localhost:5173';
}

/** Contact address named in site-facing mails. */
export function supportAddress(): string {
  return (
    process.env.OPERATOR_SUPPORT_EMAIL || process.env.MAIL_FROM || 'noreply@dsf-allowlist.local'
  );
}

/** DD.MM.YYYY for German text, YYYY-MM-DD for English text. Accepts a Date or an ISO string. */
export function formatDate(value: Date | string, lang: MailLanguage): string {
  const iso = (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
  if (lang === 'en') return iso;
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** The common name of a certificate subject DN, or the subject itself when it has none. */
export function commonName(subject: string): string {
  return /CN=([^,/]+)/i.exec(subject)?.[1]?.trim() || subject;
}

export const SIGNATURE_LINES: readonly string[] = [
  'Medizinischen Datenintegrationszentrum',
  'Institut für Medizinische Informatik',
  'Universität Münster',
  'Albert-Schweitzer-Campus 1, Gebäude A11',
  '48149 Münster, Deutschland',
  'Internet: https://imi.uni-muenster.de',
  'Diese E-Mail erreicht Sie im Auftrag des Instituts für Medizinische Informatik der Universität Münster und enthält gegebenenfalls vertrauliche und/oder rechtlich geschützte Informationen. Wenn Sie nicht der richtige Adressat sind oder diese E-Mail irrtümlich erhalten haben, informieren Sie bitte sofort den Absender und vernichten Sie diese Mail. Das unerlaubte Kopieren sowie die unbefugte Weitergabe dieser Mail ist nicht gestattet.',
];

/** Signature of the text part, introduced by the conventional `-- ` separator. */
export const SIGNATURE_TEXT = ['-- ', ...SIGNATURE_LINES].join('\n');

/** Escapes a string and turns http(s) URLs into links. */
export function linkify(raw: string): string {
  return esc(raw).replace(
    /https?:\/\/(?:(?!&quot;|&lt;|&gt;|&#39;)[^\s<])+/g,
    (url) => `<a href="${url}">${url}</a>`,
  );
}

/**
 * Builds the text and HTML parts from paragraphs (a paragraph may span several
 * lines) and appends the signature. Every interpolated value is HTML-escaped.
 */
export function renderMailBody(paragraphs: string[]): { text: string; html: string } {
  const text = `${paragraphs.join('\n\n')}\n\n${SIGNATURE_TEXT}`;
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 12px 0;">${linkify(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
  const signature = SIGNATURE_LINES.map(linkify).join('<br>');
  const html = `<!DOCTYPE html>
<html>
<body style="font-family:-apple-system,'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.5;color:#1a1a2e;max-width:560px;margin:0;padding:16px;">
${body}
<p style="margin:24px 0 0 0;padding-top:12px;border-top:1px solid #ddd;font-size:11px;line-height:1.4;color:#888;">${signature}</p>
</body>
</html>`;
  return { text, html };
}
