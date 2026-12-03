/**
 * mail-common.test.ts – unit tests of the shared mail building blocks: subject
 * prefix, date format, support address, signature in text and HTML parts, and
 * HTML escaping. Pure: no DB, no network. Dependencies: mail-templates/mailCommon.
 */
import {
  commonName,
  formatDate,
  renderMailBody,
  SIGNATURE_TEXT,
  subjectPrefix,
  supportAddress,
} from '../services/mail-templates/mailCommon';

const EXPECTED_SIGNATURE = [
  '-- ',
  'Medizinischen Datenintegrationszentrum',
  'Institut für Medizinische Informatik',
  'Universität Münster',
  'Albert-Schweitzer-Campus 1, Gebäude A11',
  '48149 Münster, Deutschland',
  'Internet: https://imi.uni-muenster.de',
  'Diese E-Mail erreicht Sie im Auftrag des Instituts für Medizinische Informatik der Universität Münster und enthält gegebenenfalls vertrauliche und/oder rechtlich geschützte Informationen. Wenn Sie nicht der richtige Adressat sind oder diese E-Mail irrtümlich erhalten haben, informieren Sie bitte sofort den Absender und vernichten Sie diese Mail. Das unerlaubte Kopieren sowie die unbefugte Weitergabe dieser Mail ist nicht gestattet.',
].join('\n');

describe('mailCommon', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('prefixes subjects with the environment', () => {
    process.env.DSF_ENVIRONMENT = 'PRODUCTION';
    expect(subjectPrefix()).toBe('[DSF Management · PRODUCTION]');
    expect(subjectPrefix('TEST')).toBe('[DSF Management · TEST]');
  });

  it('formats dates DD.MM.YYYY in German and ISO in English', () => {
    expect(formatDate('2026-12-03', 'de')).toBe('03.12.2026');
    expect(formatDate('2026-12-03', 'en')).toBe('2026-12-03');
    expect(formatDate(new Date('2026-01-09T10:00:00Z'), 'de')).toBe('09.01.2026');
  });

  it('uses the support address, falling back to MAIL_FROM', () => {
    process.env.OPERATOR_SUPPORT_EMAIL = 'support@imi.example';
    expect(supportAddress()).toBe('support@imi.example');
    delete process.env.OPERATOR_SUPPORT_EMAIL;
    process.env.MAIL_FROM = 'noreply@imi.example';
    expect(supportAddress()).toBe('noreply@imi.example');
  });

  it('extracts the common name of a subject DN', () => {
    expect(commonName('CN=dsf.example.de, O=Example, C=DE')).toBe('dsf.example.de');
    expect(commonName('no dn here')).toBe('no dn here');
  });

  it('ends the text part with the signature separated by "-- "', () => {
    const { text } = renderMailBody(['Hallo']);
    expect(SIGNATURE_TEXT).toBe(EXPECTED_SIGNATURE);
    expect(text).toBe(`Hallo\n\n${EXPECTED_SIGNATURE}`);
  });

  it('ends the HTML part with the signature and links its URL', () => {
    const { html } = renderMailBody(['Hallo']);
    expect(html).toContain('Medizinischen Datenintegrationszentrum');
    expect(html).toContain('<a href="https://imi.uni-muenster.de">https://imi.uni-muenster.de</a>');
    expect(html.indexOf('Hallo')).toBeLessThan(
      html.indexOf('Institut für Medizinische Informatik'),
    );
  });

  it('escapes interpolated values and links only real URLs', () => {
    const { html } = renderMailBody(['<script>x</script> https://portal.example.de/app?a=1&b=2']);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<a href="https://portal.example.de/app?a=1&amp;b=2">');
  });
});
