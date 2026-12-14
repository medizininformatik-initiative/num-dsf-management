/**
 * dsf-task-link-backend.test.ts – the backend twin of the frontend draft-Task
 * link helper. Pure unit tests.
 */
import { dsfTaskDisplayUrl, dsfTaskSearchUrl, TASK_IDENTIFIER } from '../lib/dsfTaskLink';

describe('dsfTaskLink', () => {
  it('builds the draft Task search url with the readable "|"', () => {
    expect(dsfTaskDisplayUrl('https://vdsffhir01.ukw.de/fhir')).toBe(
      `https://vdsffhir01.ukw.de/fhir/Task?identifier=${TASK_IDENTIFIER}&status=draft`,
    );
  });

  it('encodes the identifier in the link form', () => {
    expect(dsfTaskSearchUrl('https://vdsffhir01.ukw.de/fhir')).toBe(
      `https://vdsffhir01.ukw.de/fhir/Task?identifier=${encodeURIComponent(TASK_IDENTIFIER)}&status=draft`,
    );
    expect(dsfTaskSearchUrl('https://x.de/fhir')).toContain('%7C');
  });

  it('strips trailing slashes, whitespace, query and credentials-free only', () => {
    expect(dsfTaskDisplayUrl('  https://x.de/fhir//  ')).toBe(
      `https://x.de/fhir/Task?identifier=${TASK_IDENTIFIER}&status=draft`,
    );
    expect(dsfTaskDisplayUrl('http://x.de:8080?a=b#c')).toContain('http://x.de:8080/Task?');
  });

  it('rejects non-http(s), credentials and garbage', () => {
    for (const bad of [
      'ftp://x.de/fhir',
      'javascript:alert(1)',
      'https://u:p@x.de/fhir',
      'x',
      '',
      '  ',
      null,
      undefined,
    ]) {
      expect(dsfTaskDisplayUrl(bad)).toBeNull();
      expect(dsfTaskSearchUrl(bad)).toBeNull();
    }
  });
});
