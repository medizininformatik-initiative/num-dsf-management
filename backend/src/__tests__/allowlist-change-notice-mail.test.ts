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
  endpoints: [
    { identifier: 'dsf.klinik.example.de', address: 'https://fhir.klinik.example.de/fhir' },
    { identifier: 'dsf2.klinik.example.de', address: 'https://fhir2.klinik.example.de/fhir/' },
  ],
  portalUrl: 'https://allowlist.example.de',
  changes: { added: ['Neue Klinik'], removed: ['Alte Klinik'], changed: [] },
  supportEmail: 'dsf-support@example.de',
};

const TASK_ID = encodeURIComponent(
  'http://dsf.dev/sid/task-identifier|http://dsf.dev/bpe/Process/downloadAllowList/1.0/task-download-allow-list',
);
const GUIDE_DE =
  '1. Öffnet den Task-Link (Anmeldung mit eurem Admin-Zertifikat).\n2. Tragt die Download-URL in das Formular ein.\n3. Klickt auf „Start“. Danach stehen die neuen Partner unter Organization.';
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
    expect(m.text).toContain('Bitte startet auf eurem DSF den Prozess downloadAllowList:');
    expect(m.text).toContain(
      'Endpoint dsf.klinik.example.de:\n' +
        'Euer FHIR-Server: https://fhir.klinik.example.de/fhir\n' +
        `Task-Link: https://fhir.klinik.example.de/fhir/Task?identifier=${TASK_ID}&status=draft\n` +
        'Download-URL: https://allowlist.example.de/fhir/Bundle/dsf.klinik.example.de',
    );
    expect(m.text).toContain(
      'Endpoint dsf2.klinik.example.de:\nEuer FHIR-Server: https://fhir2.klinik.example.de/fhir/\n',
    );
    expect(m.text).toContain('https://fhir2.klinik.example.de/fhir/Task?identifier=');
    expect(m.text).toContain(`${NOT_ALLOWED_DE}, und Ping-Tests zu ihnen melden „not-allowed“.`);
    expect(m.text).toContain('Bei Fragen schreibt an dsf-support@example.de.');
    expect(m.html).toContain('<a href="https://allowlist.example.de/fhir/Bundle/');
  });

  it('renders one block without endpoint heading for a single endpoint, then the guide', () => {
    const m = renderAllowListChangeNoticeMail({ ...baseCtx, endpoints: [baseCtx.endpoints[0]] });
    expect(m.text).toContain(
      'downloadAllowList:\n\nEuer FHIR-Server: https://fhir.klinik.example.de/fhir\n',
    );
    expect(m.text).not.toContain('Endpoint dsf.klinik');
    expect(m.text).toContain(GUIDE_DE);
  });

  it('leaves out the FHIR server and task link when the address is not a valid http(s) URL', () => {
    for (const address of [null, '', 'ftp://x.example.de/fhir', 'not a url']) {
      const m = renderAllowListChangeNoticeMail({
        ...baseCtx,
        endpoints: [{ identifier: 'dsf.klinik.example.de', address }],
      });
      expect(m.text).not.toContain('FHIR-Server');
      expect(m.text).not.toContain('Task-Link: ');
      expect(m.text).toContain(
        'Download-URL: https://allowlist.example.de/fhir/Bundle/dsf.klinik.example.de',
      );
    }
  });

  it('subject and paragraph for URGENT (HRP) in German', () => {
    const m = renderAllowListChangeNoticeMail({
      ...baseCtx,
      urgency: 'URGENT',
      affected: { hrp: ['FDPG', 'Zentrum B'], dms: [] },
    });
    expect(m.subject).toBe(
      '[DSF Management · TEST] DRINGEND: Eure Allow-List hat sich geändert – bitte sofort neu laden',
    );
    expect(m.text).toContain(
      'Betroffen ist FDPG, Zentrum B (HRP). Bis ihr neu ladet, scheitern Anfragen von FDPG, Zentrum B an euren Standort, z. B. Machbarkeitsabfragen.',
    );
  });

  it('subject and paragraph for IMPORTANT (DMS) in German', () => {
    const m = renderAllowListChangeNoticeMail({
      ...baseCtx,
      urgency: 'IMPORTANT',
      affected: { hrp: [], dms: ['Zentrum B'] },
    });
    expect(m.subject).toBe(
      '[DSF Management · TEST] Wichtig: Eure Allow-List hat sich geändert – bitte neu laden',
    );
    expect(m.text).toContain(
      'Betroffen ist Zentrum B (DMS). Bis ihr neu ladet, können Datenübermittlungen an Zentrum B scheitern.',
    );
  });

  it('subjects and paragraphs in English', () => {
    const urgent = renderAllowListChangeNoticeMail({
      ...baseCtx,
      language: 'en',
      urgency: 'URGENT',
      affected: { hrp: ['FDPG'], dms: [] },
    });
    expect(urgent.subject).toBe(
      '[DSF Management · TEST] URGENT: Your allow list changed – please download it now',
    );
    expect(urgent.text).toContain('(HRP)');
    expect(urgent.text).toContain('requests from FDPG to your site fail');
    expect(urgent.text).toContain(
      '1. Open the task link (log in with your admin certificate).\n2. Enter the download URL in the form.\n3. Click "Start".',
    );
    const important = renderAllowListChangeNoticeMail({
      ...baseCtx,
      language: 'en',
      urgency: 'IMPORTANT',
      affected: { hrp: [], dms: ['Zentrum B'] },
    });
    expect(important.subject).toBe(
      '[DSF Management · TEST] Important: Your allow list changed – please download it again',
    );
    expect(important.text).toContain('data transfers to Zentrum B may fail');
  });

  it('NORMAL has the plain subject and no urgency paragraph', () => {
    const m = renderAllowListChangeNoticeMail({
      ...baseCtx,
      urgency: 'NORMAL',
      affected: { hrp: ['Ignored'], dms: [] },
    });
    expect(m.subject).toBe(
      '[DSF Management · TEST] Eure Allow-List hat sich geändert – bitte neu laden',
    );
    expect(m.text).not.toContain('Betroffen ist');
  });

  it('prefixes reminders in the subject', () => {
    const de = renderAllowListChangeNoticeMail({
      ...baseCtx,
      urgency: 'URGENT',
      affected: { hrp: ['FDPG'], dms: [] },
      reminder: 2,
    });
    expect(de.subject).toBe(
      '[DSF Management · TEST] Erinnerung (2/3): DRINGEND: Eure Allow-List hat sich geändert – bitte sofort neu laden',
    );
    const en = renderAllowListChangeNoticeMail({
      ...baseCtx,
      language: 'en',
      urgency: 'URGENT',
      reminder: 1,
    });
    expect(en.subject).toBe(
      '[DSF Management · TEST] Reminder (1/3): URGENT: Your allow list changed – please download it now',
    );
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
    expect(m.text).toContain('Please start the process downloadAllowList on your DSF:');
    expect(m.text).toContain('Your FHIR server: https://fhir.klinik.example.de/fhir');
    expect(m.text).toContain('Task link: https://fhir.klinik.example.de/fhir/Task?identifier=');
    expect(m.text).toContain('Download URL: https://allowlist.example.de/fhir/Bundle/dsf.klinik');
    expect(m.text).toContain(`${NOT_ALLOWED_EN}, and ping tests to them report "not-allowed".`);
    expect(m.text).toContain('If you have questions, write to dsf-support@example.de.');
  });

  it('renders the English single-endpoint and never-fetched variants', () => {
    const m = renderAllowListChangeNoticeMail({
      ...baseCtx,
      language: 'en',
      endpoints: [baseCtx.endpoints[0]],
    });
    expect(m.text).toContain('Your DSF has not downloaded it yet.');
    expect(m.text).toContain(
      'Download URL: https://allowlist.example.de/fhir/Bundle/dsf.klinik.example.de',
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
