/**
 * cert-mails.test.ts – text tests of the certificate mails: site expiry
 * warning and login-certificate notice (German, then English) and the admin
 * certificate mails (German only). Pure: no DB, no network.
 * Dependencies: mail-templates/cert-mails.
 */
import {
  renderAdminCertChangedMail,
  renderAdminCertExpiryMail,
  renderAdminCertRequestMail,
  renderOrgLoginCertificateMail,
  renderSiteCertExpiryMail,
} from '../services/mail-templates/cert-mails';

const saved = { ...process.env };
beforeEach(() => {
  process.env.DSF_ENVIRONMENT = 'PRODUCTION';
  process.env.FRONTEND_URL = 'https://portal.example.de';
  process.env.OPERATOR_SUPPORT_EMAIL = 'support@imi.example';
});
afterEach(() => {
  process.env = { ...saved };
});

describe('site certificate mails', () => {
  it('expiry: German date in the subject, ISO date in the English part, renew link', () => {
    const m = renderSiteCertExpiryMail({
      orgName: 'Klinik A',
      orgIdentifier: 'klinik-a.de',
      subject: 'CN=dsf.klinik-a.de, O=Klinik A',
      daysLeft: 14,
      validUntil: '2026-12-17',
    });
    expect(m.subject).toBe(
      '[DSF Management · PRODUCTION] Zertifikat läuft am 17.12.2026 ab: dsf.klinik-a.de',
    );
    expect(m.text).toContain(
      'Das Zertifikat CN=dsf.klinik-a.de, O=Klinik A von Klinik A (klinik-a.de) läuft in 14 Tagen ab.\nErneuern: https://portal.example.de/app',
    );
    expect(m.text).toContain(
      'expires in 14 days (2026-12-17).\nRenew: https://portal.example.de/app',
    );
    // The allow list does not drop expired certificates, so no such claim.
    expect(m.text).not.toContain('fällt der Standort');
  });

  it('expiry: singular day', () => {
    const m = renderSiteCertExpiryMail({
      orgName: 'A',
      orgIdentifier: 'a.de',
      subject: 'x',
      daysLeft: 1,
      validUntil: '2026-12-04',
    });
    expect(m.text).toContain('läuft in 1 Tag ab');
    expect(m.text).toContain('expires in 1 day (');
  });

  it('login certificate: enabled and removed, with safety line and support address', () => {
    const base = { orgName: 'Klinik A', byAdmin: 'x@imi.de', fingerprintPrefix: 'ab12cd34' };
    const on = renderOrgLoginCertificateMail({ ...base, change: 'enable' });
    expect(on.subject).toBe('[DSF Management · PRODUCTION] Anmelde-Zertifikat freigegeben');
    expect(on.text).toContain(
      'x@imi.de hat für Klinik A ein Anmelde-Zertifikat freigegeben (Fingerabdruck ab12cd34…). Nicht von Ihnen veranlasst? Bitte sofort an support@imi.example.',
    );
    expect(on.text).toContain('x@imi.de enabled a login certificate for Klinik A');
    const off = renderOrgLoginCertificateMail({ ...base, change: 'disable' });
    expect(off.subject).toBe('[DSF Management · PRODUCTION] Anmelde-Zertifikat entfernt');
    expect(off.text).toContain('ein Anmelde-Zertifikat entfernt');
    expect(off.text).toContain('removed a login certificate');
  });
});

describe('admin certificate mails', () => {
  it('expiry: consequence and successor link', () => {
    const m = renderAdminCertExpiryMail({ daysLeft: 7, validUntil: '2026-12-10', subject: 'CN=a' });
    expect(m.subject).toBe(
      '[DSF Management · PRODUCTION] Ihr Admin-Zertifikat läuft am 10.12.2026 ab',
    );
    expect(m.text).toContain(
      'Ihr Admin-Zertifikat (CN=a) läuft in 7 Tagen ab. Danach können Sie sich nicht mehr anmelden, und nur ein anderer Admin kann ein neues hinterlegen.',
    );
    expect(m.text).toContain(
      'Nachfolger hinterlegen: https://portal.example.de/app/admin/certificates',
    );
  });

  it('changed: own account and colleague account', () => {
    const own = renderAdminCertChangedMail({
      change: 'add',
      byAdmin: 'x@imi.de',
      fingerprintPrefix: 'ab12',
    });
    expect(own.subject).toBe('[DSF Management · PRODUCTION] Admin-Zertifikat hinterlegt');
    expect(own.text).toContain(
      'x@imi.de hat für Ihr Admin-Konto ein Zertifikat hinterlegt (Fingerabdruck ab12…).',
    );
    const other = renderAdminCertChangedMail({
      change: 'remove',
      byAdmin: 'x@imi.de',
      fingerprintPrefix: 'ab12',
      targetEmail: 'y@imi.de',
    });
    expect(other.subject).toBe('[DSF Management · PRODUCTION] Admin-Zertifikat entfernt');
    expect(other.text).toContain('für das Admin-Konto y@imi.de ein Zertifikat entfernt');
    expect(other.text).toContain('Bitte sofort an support@imi.example.');
  });

  it('request: every event keeps its facts', () => {
    const base = { targetEmail: 'y@imi.de', requestedBy: 'x@imi.de', fingerprintPrefix: 'ab12' };
    const req = renderAdminCertRequestMail({ ...base, event: 'requested' });
    expect(req.text).toContain(
      'x@imi.de hat ein Admin-Zertifikat für y@imi.de (Fingerabdruck ab12…) beantragt.',
    );
    expect(req.text).toContain('erst aktiv, wenn ein Admin eines anderen Standorts zustimmt');
    const ok = renderAdminCertRequestMail({ ...base, event: 'approved', decidedBy: 'z@imi.de' });
    expect(ok.text).toContain('wurde freigegeben (z@imi.de). Das Zertifikat ist jetzt aktiv.');
    const no = renderAdminCertRequestMail({
      ...base,
      event: 'rejected',
      decidedBy: 'z@imi.de',
      comment: 'unklar',
    });
    expect(no.subject).toBe('[DSF Management · PRODUCTION] Admin-Zertifikat abgelehnt');
    expect(no.text).toContain('wurde abgelehnt (z@imi.de). Begründung: unklar');
    const gone = renderAdminCertRequestMail({ ...base, event: 'cancelled' });
    expect(gone.text).toContain('zurückgezogen oder ist abgelaufen');
  });

  it('escapes untrusted values in the HTML part', () => {
    const m = renderAdminCertChangedMail({
      change: 'add',
      byAdmin: '<i>x</i>',
      fingerprintPrefix: 'a',
    });
    expect(m.html).not.toContain('<i>');
    expect(m.html).toContain('&lt;i&gt;x&lt;/i&gt;');
  });
});
