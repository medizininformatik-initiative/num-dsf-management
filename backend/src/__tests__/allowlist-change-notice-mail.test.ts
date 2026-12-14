/**
 * allowlist-change-notice-mail.test.ts – render tests for the allow-list
 * change notice template. No DB or network — pure unit tests.
 */
import {
  MAX_LISTED_NAMES,
  renderAllowListChangeNoticeMail,
  type AllowListChangeNoticeContext,
} from '../services/mail-templates/allowlist-change-notice-mail';

const baseCtx: AllowListChangeNoticeContext = {
  language: 'de',
  environment: 'TEST',
  siteName: 'Klinik Beispiel',
  versionNumber: 17,
  endpointIdentifiers: ['dsf.klinik.example.de', 'dsf2.klinik.example.de'],
  portalUrl: 'https://allowlist.example.de',
  changes: { added: ['Neue Klinik'], removed: ['Alte Klinik'], changed: [] },
  supportEmail: 'dsf-support@example.de',
};

describe('renderAllowListChangeNoticeMail', () => {
  it('renders the German mail with lists and one address per endpoint', () => {
    const m = renderAllowListChangeNoticeMail(baseCtx);
    expect(m.subject).toBe(
      '[DSF Management · TEST] Ihre Allow-Liste hat sich geändert – bitte neu laden',
    );
    expect(m.text).toContain('Klinik Beispiel');
    expect(m.text).toContain('v17');
    expect(m.text).toContain('Neu hinzugekommene Organisationen (1):\n  - Neue Klinik');
    expect(m.text).toContain('Entfernte Organisationen (1):\n  - Alte Klinik');
    expect(m.text).not.toContain('Geänderte Organisationen');
    expect(m.text).toContain('https://allowlist.example.de/fhir/Bundle/dsf.klinik.example.de');
    expect(m.text).toContain('https://allowlist.example.de/fhir/Bundle/dsf2.klinik.example.de');
    expect(m.text).toContain('not-allowed');
    expect(m.text).toContain('dsf-support@example.de');
    expect(m.html).toContain('<a href="https://allowlist.example.de/fhir/Bundle/');
  });

  it('renders the English mail', () => {
    const m = renderAllowListChangeNoticeMail({ ...baseCtx, language: 'en' });
    expect(m.subject).toBe(
      '[DSF Management · TEST] Your allow list changed – please download it again',
    );
    expect(m.text).toContain('Added organizations (1):');
    expect(m.text).toContain('Removed organizations (1):');
    expect(m.text).toContain('downloadAllowList');
  });

  it('omits the lists without change details', () => {
    const m = renderAllowListChangeNoticeMail({ ...baseCtx, changes: undefined });
    expect(m.text).not.toContain('Neu hinzugekommene');
    expect(m.text).toContain('/fhir/Bundle/dsf.klinik.example.de');
  });

  it('cuts long lists and counts the rest', () => {
    const added = Array.from({ length: MAX_LISTED_NAMES + 5 }, (_, i) => `Org ${i}`);
    const m = renderAllowListChangeNoticeMail({
      ...baseCtx,
      changes: { added, removed: [], changed: [] },
    });
    expect(m.text).toContain(`(${added.length}):`);
    expect(m.text).toContain(`  - Org ${MAX_LISTED_NAMES - 1}`);
    expect(m.text).not.toContain(`  - Org ${MAX_LISTED_NAMES}\n`);
    expect(m.text).toContain('… +5 weitere');
  });

  it('escapes names in the HTML part', () => {
    const m = renderAllowListChangeNoticeMail({
      ...baseCtx,
      changes: { added: ['<b>X</b>'], removed: [], changed: [] },
    });
    expect(m.html).not.toContain('<b>X</b>');
    expect(m.html).toContain('&lt;b&gt;');
  });
});
