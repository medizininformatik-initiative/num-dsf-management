/**
 * approval-mails.test.ts – text tests of the approval workflow and admin
 * promotion mails: subjects, bodies, links, language rules, escaping and the
 * signature. Pure: no DB, no network. Dependencies: mail-templates/approval-mails.
 */
import {
  renderAdminApprovalResultMail,
  renderAdminFirstApprovalMail,
  renderAdminNewRequestMail,
  renderAdminPromotionRequestedMail,
  renderAdminPromotionResultMail,
  renderAdminReminderMail,
  renderSiteApprovalResultMail,
} from '../services/mail-templates/approval-mails';
import { SIGNATURE_TEXT } from '../services/mail-templates/mailCommon';

const saved = { ...process.env };
beforeEach(() => {
  process.env.DSF_ENVIRONMENT = 'TEST';
  process.env.FRONTEND_URL = 'https://portal.example.de';
  process.env.OPERATOR_SUPPORT_EMAIL = 'support@imi.example';
  delete process.env.APPROVAL_SILENT_CONSENT_DAYS;
});
afterEach(() => {
  process.env = { ...saved };
});

describe('admin approval mails', () => {
  it('new request: subject, sentence and review link', () => {
    const m = renderAdminNewRequestMail('Klinik A', 'klinik-a.de', 'a@klinik-a.de');
    expect(m.subject).toBe('[DSF Management · TEST] Neuer Antrag: Klinik A');
    expect(m.text).toContain(
      'Klinik A (klinik-a.de) hat einen Freigabeantrag eingereicht (a@klinik-a.de).\n\nPrüfen: https://portal.example.de/app/admin',
    );
    expect(m.text.endsWith(SIGNATURE_TEXT)).toBe(true);
    expect(m.html).toContain('href="https://portal.example.de/app/admin"');
  });

  it('reminder: names the submission date, not a new request', () => {
    const m = renderAdminReminderMail('Klinik A', 'klinik-a.de', new Date('2026-11-27T08:00:00Z'));
    expect(m.subject).toBe('[DSF Management · TEST] Erinnerung: Antrag von Klinik A offen');
    expect(m.text).toContain(
      'Der Antrag von Klinik A (klinik-a.de) vom 27.11.2026 wartet noch auf Prüfung.',
    );
    expect(m.text).not.toContain('Neuer Antrag');
  });

  it('first approval: uses the configured silent-consent period', () => {
    expect(
      renderAdminFirstApprovalMail('Klinik A', 'klinik-a.de', 'x@imi.de', true).text,
    ).toContain('nach 7 Tagen als genehmigt');
    process.env.APPROVAL_SILENT_CONSENT_DAYS = '14';
    const m = renderAdminFirstApprovalMail('Klinik A', 'klinik-a.de', 'x@imi.de', true);
    expect(m.subject).toBe('[DSF Management · TEST] 1 von 2 Genehmigungen: Klinik A');
    expect(m.text).toContain('x@imi.de hat den Antrag von Klinik A (klinik-a.de) genehmigt.');
    expect(m.text).toContain('nach 14 Tagen als genehmigt');
  });

  it('first approval of an admin-submitted request: second admin required, no period', () => {
    const m = renderAdminFirstApprovalMail('Klinik A', 'klinik-a.de', 'x@imi.de', false);
    expect(m.text).toContain(
      'Der Antrag wurde von einem Admin eingereicht und braucht deshalb die Genehmigung eines Admins von einem anderen Standort.',
    );
    expect(m.text).not.toContain('Tagen');
  });

  it('result: approved/rejected wording and optional reason', () => {
    const ok = renderAdminApprovalResultMail(
      'Klinik A',
      'klinik-a.de',
      'APPROVED',
      'x@imi.de',
      null,
    );
    expect(ok.subject).toBe('[DSF Management · TEST] Genehmigt: Klinik A');
    expect(ok.text).toContain('x@imi.de hat den Antrag von Klinik A (klinik-a.de) genehmigt.');
    expect(ok.text).not.toContain('Begründung');
    const no = renderAdminApprovalResultMail(
      'Klinik A',
      'klinik-a.de',
      'REJECTED',
      'x@imi.de',
      'Zertifikat fehlt',
    );
    expect(no.subject).toBe('[DSF Management · TEST] Abgelehnt: Klinik A');
    expect(no.text).toContain('abgelehnt.\n\nBegründung: Zertifikat fehlt');
  });

  it('escapes untrusted values in the HTML part', () => {
    const m = renderAdminNewRequestMail('<b>Evil</b>', 'x', '"><img src=x>');
    expect(m.html).not.toContain('<b>Evil</b>');
    expect(m.html).not.toContain('<img');
    expect(m.html).toContain('&lt;b&gt;Evil&lt;/b&gt;');
  });
});

describe('site approval result mail', () => {
  it('rejected: German first, then English, with reason, resubmit link and no GECKO', () => {
    const m = renderSiteApprovalResultMail('Klinik A', 'REJECTED', 'Zertifikat fehlt');
    expect(m.subject).toBe('[DSF Management · TEST] Antrag abgelehnt: Klinik A');
    expect(m.text).toContain(
      [
        'Ihr Antrag für Klinik A wurde abgelehnt.',
        'Begründung: Zertifikat fehlt',
        'Korrigieren und neu einreichen: https://portal.example.de/app',
        'Fragen: support@imi.example',
        '',
        'Your request for Klinik A was rejected.',
        'Reason: Zertifikat fehlt',
        'Correct and resubmit: https://portal.example.de/app',
        'Questions: support@imi.example',
      ].join('\n'),
    );
    expect(m.text).not.toMatch(/GECKO/i);
  });

  it('approved: no resubmit link', () => {
    const m = renderSiteApprovalResultMail('Klinik A', 'APPROVED', null);
    expect(m.subject).toBe('[DSF Management · TEST] Antrag genehmigt: Klinik A');
    expect(m.text).toContain('Ihr Antrag für Klinik A wurde genehmigt.\nFragen:');
    expect(m.text).toContain('Your request for Klinik A was approved.\nQuestions:');
    expect(m.text).not.toContain('neu einreichen');
  });
});

describe('admin promotion mails', () => {
  it('requested: four-eyes fact and promotions link', () => {
    const m = renderAdminPromotionRequestedMail('new@imi.de', 'old@imi.de');
    expect(m.subject).toBe('[DSF Management · TEST] Admin-Beförderung beantragt: new@imi.de');
    expect(m.text).toContain('old@imi.de hat beantragt, new@imi.de zum Admin zu befördern.');
    expect(m.text).not.toMatch(/IMI-Admin/);
    expect(m.text).toContain('Zwei Admins von verschiedenen Standorten müssen zustimmen.');
    expect(m.text).toContain('Prüfen: https://portal.example.de/app/admin/promotions');
  });

  it('result: status wording and reason', () => {
    expect(renderAdminPromotionResultMail('new@imi.de', 'APPROVED', null).subject).toBe(
      '[DSF Management · TEST] Admin-Beförderung genehmigt: new@imi.de',
    );
    expect(renderAdminPromotionResultMail('new@imi.de', 'CANCELLED', null).text).toContain(
      'zurückgezogen',
    );
    expect(renderAdminPromotionResultMail('new@imi.de', 'REJECTED', 'zu früh').text).toContain(
      'Begründung: zu früh',
    );
  });
});
