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

const NOT_ALLOWED_DE = 'Bis dahin lehnt euer DSF Anfragen neuer Partner ab';
const NOT_ALLOWED_EN = 'Until then, your DSF rejects requests from new partners';

describe('renderAllowListChangeNoticeMail', () => {
  it('renders the German mail with lists and one address per endpoint', () => {
    const m = renderAllowListChangeNoticeMail({ ...baseCtx, fetchedVersion: 15 });
    expect(m.subject).toBe(
      '[DSF Management · TEST] Eure Allow-List hat sich geändert – bitte neu laden',
    );
    expect(m.text).toContain('Hallo,');
    expect(m.text).toContain(
      'für Klinik Beispiel gibt es eine neue Allow-List (v17). Euer DSF hat zuletzt v15 geladen.',
    );
    expect(m.text).toContain('Neu (1):\n  - Neue Klinik');
    expect(m.text).toContain('Entfernt (1):\n  - Alte Klinik');
    expect(m.text).not.toContain('Geändert (');
    expect(m.text).toContain(
      'Bitte startet auf eurem DSF den Prozess downloadAllowList, je Endpoint mit einer dieser Adressen:\n' +
        '  https://allowlist.example.de/fhir/Bundle/dsf.klinik.example.de\n' +
        '  https://allowlist.example.de/fhir/Bundle/dsf2.klinik.example.de',
    );
    expect(m.text).toContain(`${NOT_ALLOWED_DE}, und Ping-Tests zu ihnen melden „not-allowed“.`);
    expect(m.text).toContain('Bei Fragen schreibt an dsf-support@example.de.');
    expect(m.html).toContain('<a href="https://allowlist.example.de/fhir/Bundle/');
  });

  it('uses the single-address wording for one endpoint', () => {
    const m = renderAllowListChangeNoticeMail({
      ...baseCtx,
      endpointIdentifiers: ['dsf.klinik.example.de'],
    });
    expect(m.text).toContain(
      'Bitte startet auf eurem DSF den Prozess downloadAllowList mit dieser Adresse:\n' +
        'https://allowlist.example.de/fhir/Bundle/dsf.klinik.example.de',
    );
    expect(m.text).not.toContain('je Endpoint');
  });

  it('says the DSF has not downloaded the list yet when no version was fetched', () => {
    const m = renderAllowListChangeNoticeMail(baseCtx);
    expect(m.text).toContain('(v17). Euer DSF hat sie noch nicht geladen.');
    expect(m.text).not.toContain('zuletzt');
  });

  it('renders the English mail', () => {
    const m = renderAllowListChangeNoticeMail({ ...baseCtx, language: 'en', fetchedVersion: 15 });
    expect(m.subject).toBe(
      '[DSF Management · TEST] Your allow list changed – please download it again',
    );
    expect(m.text).toContain('Hello,');
    expect(m.text).toContain(
      'there is a new allow list for Klinik Beispiel (v17). Your DSF last downloaded v15.',
    );
    expect(m.text).toContain('Added (1):\n  - Neue Klinik');
    expect(m.text).toContain('Removed (1):\n  - Alte Klinik');
    expect(m.text).toContain(
      'Please start the process downloadAllowList on your DSF, with one of these URLs per endpoint:\n  https://',
    );
    expect(m.text).toContain(`${NOT_ALLOWED_EN}, and ping tests to them report "not-allowed".`);
    expect(m.text).toContain('If you have questions, write to dsf-support@example.de.');
  });

  it('renders the English single-endpoint and never-fetched variants', () => {
    const m = renderAllowListChangeNoticeMail({
      ...baseCtx,
      language: 'en',
      endpointIdentifiers: ['dsf.klinik.example.de'],
    });
    expect(m.text).toContain('Your DSF has not downloaded it yet.');
    expect(m.text).toContain(
      'Please start the process downloadAllowList on your DSF with this URL:\nhttps://allowlist.example.de/fhir/Bundle/dsf.klinik.example.de',
    );
  });

  it('leaves out the "until then" sentence when nothing was added', () => {
    for (const language of ['de', 'en'] as const) {
      const m = renderAllowListChangeNoticeMail({
        ...baseCtx,
        language,
        changes: { added: [], removed: ['Alte Klinik'], changed: ['Geänderte Klinik'] },
      });
      expect(m.text).not.toContain(NOT_ALLOWED_DE);
      expect(m.text).not.toContain(NOT_ALLOWED_EN);
      expect(m.text).not.toContain('not-allowed');
    }
  });

  it('keeps the "until then" sentence without change details (never fetched)', () => {
    const m = renderAllowListChangeNoticeMail({ ...baseCtx, changes: undefined });
    expect(m.text).toContain(NOT_ALLOWED_DE);
  });

  it('omits the lists without change details', () => {
    const m = renderAllowListChangeNoticeMail({ ...baseCtx, changes: undefined });
    expect(m.text).not.toContain('Neu (');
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
