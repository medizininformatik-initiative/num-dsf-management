/**
 * approved-bundle-mail.test.ts — render tests for the post-approval
 * notification template. No DB or network — pure unit tests.
 */
import {
  renderApprovedBundleMail,
  type ApprovedBundleMailContext,
} from '../services/mail-templates/approved-bundle-mail';

const baseCtx: ApprovedBundleMailContext = {
  language: 'de',
  endpointIdentifier: 'dsf-fhir-test.example.de',
  environment: 'TEST',
  bundleVersionNumber: 42,
  contentHash: 'a'.repeat(64),
  signatureKid: '0123456789abcdef',
  changes: { addedOrgs: 3, removedOrgs: 1, changedOrgs: 2 },
  downloadUrl: 'https://allowlist.example.de/api/v1/instances/inst-1/download/full-bundle',
  supportEmail: 'dsf-support@example.de',
};

describe('renderApprovedBundleMail', () => {
  it('renders the German mail in full', () => {
    const m = renderApprovedBundleMail(baseCtx);
    expect(m.subject).toBe('[DSF Management · TEST] Allow List v42 freigegeben');
    expect(m.text).toContain(
      [
        'Allow List v42 ist freigegeben: 3 Organisation(en) hinzugefügt, 1 entfernt, 2 geändert.',
        '',
        'Download für dsf-fhir-test.example.de:',
        baseCtx.downloadUrl,
        `SHA-256: ${'a'.repeat(64)} · Schlüssel-ID: 0123456789abcdef`,
        '',
        'Signatur vor dem Einspielen prüfen; die Prüfung liegt beim Standort.',
        'Fragen: dsf-support@example.de',
      ].join('\n'),
    );
  });

  it('renders the English mail', () => {
    const m = renderApprovedBundleMail({ ...baseCtx, language: 'en' });
    expect(m.subject).toBe('[DSF Management · TEST] Allow list v42 released');
    expect(m.text).toContain('Allow list v42 has been released: 3 organization(s) added');
    expect(m.text).toContain('Download for dsf-fhir-test.example.de:');
    expect(m.text).toContain(`SHA-256: ${'a'.repeat(64)} · Key ID: 0123456789abcdef`);
    expect(m.text).toContain(
      'Verify the signature before installing; the site is responsible for the check.\nQuestions: dsf-support@example.de',
    );
  });

  it('puts hash, download URL and support address in text and html', () => {
    const m = renderApprovedBundleMail(baseCtx);
    for (const body of [m.text, m.html]) {
      expect(body).toContain(baseCtx.contentHash);
      expect(body).toContain(baseCtx.downloadUrl);
      expect(body).toContain(baseCtx.supportEmail);
    }
    expect(m.html).toContain(`<a href="${baseCtx.downloadUrl}">`);
  });

  it('never links the admin-only bundle-versions page', () => {
    const m = renderApprovedBundleMail(baseCtx);
    expect(m.text).not.toContain('bundle-versions');
    expect(m.html).not.toContain('bundle-versions');
  });

  it('omits the counts clause when the diff is unavailable', () => {
    const m = renderApprovedBundleMail({ ...baseCtx, changes: undefined });
    expect(m.text).toContain('Allow List v42 ist freigegeben.\n');
    expect(m.text).not.toContain('hinzugefügt');
  });

  it('omits the key id when none is supplied', () => {
    const m = renderApprovedBundleMail({ ...baseCtx, signatureKid: undefined });
    expect(m.text).toContain(`SHA-256: ${'a'.repeat(64)}\n`);
    expect(m.text).not.toContain('Schlüssel-ID');
  });

  it('has no greeting, footer or do-not-reply line and ends with the signature', () => {
    const m = renderApprovedBundleMail(baseCtx);
    expect(m.text).not.toMatch(/Hallo|Hello|Do not reply|nicht antworten/);
    expect(m.text).toContain('\n\n-- \nMedizinischen Datenintegrationszentrum\n');
    expect(m.html).toContain('Medizinischen Datenintegrationszentrum');
  });

  it('HTML-escapes untrusted fields to neutralise injection attempts', () => {
    const m = renderApprovedBundleMail({
      ...baseCtx,
      endpointIdentifier: 'evil.com" onmouseover="alert(1)<script>',
    });
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toMatch(/onmouseover="alert/);
  });

  it('falls back to English when an unsupported language is passed in', () => {
    // @ts-expect-error — intentionally bad locale to verify the runtime fallback
    const m = renderApprovedBundleMail({ ...baseCtx, language: 'fr' });
    expect(m.subject).toMatch(/released/);
  });
});
