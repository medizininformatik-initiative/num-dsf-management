/**
 * security-mails.test.ts – text tests of the account, instance-removal, bundle-restore
 * and TOTP-reset mails and of the admin promotion target mail. Pure: no DB, no network.
 * Dependencies: mail-templates/{security-mails,approval-mails,mailCommon}.
 */
import { renderAdminPromotionTargetMail } from '../services/mail-templates/approval-mails';
import { SIGNATURE_LINES, SIGNATURE_TEXT } from '../services/mail-templates/mailCommon';
import {
  renderAccountNoticeMail,
  renderBundleRestoreMail,
  renderInstanceRemovalMail,
  renderTotpResetRequestMail,
} from '../services/mail-templates/security-mails';

const saved = { ...process.env };
beforeEach(() => {
  process.env.DSF_ENVIRONMENT = 'PRODUCTION';
  process.env.FRONTEND_URL = 'https://portal.example.de';
  process.env.OPERATOR_SUPPORT_EMAIL = 'support@imi.example';
});
afterEach(() => {
  process.env = { ...saved };
});

const acct = {
  event: 'locked',
  audience: 'admins',
  targetEmail: 't@a.de',
  byAdmin: 'b@b.de',
} as const;
const removal = {
  event: 'requested',
  audience: 'admins',
  orgName: 'Klinik A',
  requestedBy: 'a@a.de',
} as const;
const mails = {
  account: [renderAccountNoticeMail(acct), 'gesperrt', 'locked'],
  removal: [renderInstanceRemovalMail(removal), 'Entfernung', 'removal'],
  restore: [
    renderBundleRestoreMail({ event: 'requested', sourceVersion: 3, requestedBy: 'a@a.de' }),
    'Wiederherstellung',
    'restore',
  ],
  totp: [
    renderTotpResetRequestMail({
      event: 'requested',
      targetEmail: 't@a.de',
      requestedBy: 'a@a.de',
    }),
    'zurückzusetzen',
    'reset',
  ],
  promo: [renderAdminPromotionTargetMail('a@a.de'), 'Admin-Rechte', 'admin rights'],
} as const;

describe.each(Object.entries(mails))('%s mail', (_n, [m, de, en]) => {
  it('has prefix, both languages and signature', () => {
    expect(m.subject.startsWith('[DSF Management ·')).toBe(true);
    expect(m.text).toContain(de);
    expect(m.text).toContain(en);
    expect(m.text.endsWith(SIGNATURE_TEXT)).toBe(true);
    expect(m.html).toContain('Albert-Schweitzer-Campus 1');
    expect(m.html.trimEnd().endsWith('</body>\n</html>')).toBe(true);
    expect(m.html).toContain(`${SIGNATURE_LINES[SIGNATURE_LINES.length - 1]}</p>`);
  });
});

describe('account notice', () => {
  it('names the target for admins and says "your account" for the target', () => {
    expect(renderAccountNoticeMail(acct).text).toContain('t@a.de');
    const t = renderAccountNoticeMail({ ...acct, audience: 'target' }).text;
    expect(t).toContain('Ihr Konto');
    expect(t).toMatch(/your account/i);
  });
  it('links the review page in both languages of the removal request', () => {
    const t = renderInstanceRemovalMail({ ...removal }).text;
    expect(t.match(/https:\/\/portal\.example\.de\/app\/admin/g)).toHaveLength(2);
  });
  it('mentions the quorum change for removed/locked admins audience', () => {
    for (const event of ['removed', 'locked'] as const) {
      expect(renderAccountNoticeMail({ ...acct, event }).text).toContain('Quorum');
    }
  });
  it('does not call a plain user an admin in the target mails', () => {
    const subjects = {
      locked: 'Portal-Zugang gesperrt',
      unlocked: 'Portal-Zugang entsperrt',
      removed: 'Portal-Zugang entfernt',
      totp_reset: 'TOTP zurückgesetzt',
    } as const;
    for (const [event, subject] of Object.entries(subjects)) {
      const m = renderAccountNoticeMail({
        ...acct,
        audience: 'target',
        event: event as keyof typeof subjects,
      });
      expect(m.subject).toContain(subject);
      expect(m.subject).not.toContain('Admin');
    }
    const removed = renderAccountNoticeMail({ ...acct, audience: 'target', event: 'removed' }).text;
    expect(removed).toContain('vom Portal-Zugang entfernt');
    expect(removed).toContain('removed from portal access');
    expect(removed).not.toContain('als Admin');
    expect(removed).not.toContain('as admin');
  });
  it('tells the admins about portal access and the quorum when an admin is removed', () => {
    const m = renderAccountNoticeMail({ ...acct, event: 'removed' });
    expect(m.subject).toContain('Admin-Konto');
    expect(m.text).toContain('vom Portal-Zugang entfernt');
    expect(m.text).toContain('removed from portal access');
    expect(m.text).toContain('Quorum');
  });
  it('renders the server-cli actor as operator, not as an address', () => {
    const t = renderAccountNoticeMail({ ...acct, byAdmin: 'server-cli' }).text;
    expect(t).not.toContain('server-cli');
    expect(t).toContain('CLI');
    expect(t).toContain('vom Server-Betreiber (per CLI)');
    expect(t).not.toContain('von Der');
    expect(t).toContain('by the server operator (via CLI)');
  });
});

describe('instance removal', () => {
  const base = { orgName: 'Klinik A', requestedBy: 'a@a.de', reason: 'geheimer Grund' };
  it('never contains the reason for the site, contains it for admins', () => {
    const site = renderInstanceRemovalMail({ ...base, event: 'confirmed', audience: 'site' });
    expect(site.text + site.html).not.toContain('geheimer Grund');
    expect(site.text).toContain('support@imi.example');
    expect(
      renderInstanceRemovalMail({ ...base, event: 'requested', audience: 'admins' }).text,
    ).toContain('geheimer Grund');
  });
});

describe('escaping', () => {
  it('escapes interpolated values in html', () => {
    const m = renderInstanceRemovalMail({
      event: 'requested',
      audience: 'admins',
      orgName: '"><img src=x>',
      requestedBy: 'a@a.de',
      reason: '<script>alert(1)</script>',
    });
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('&lt;img');
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('<img');
  });
});

describe('totp reset and restore', () => {
  it('totp approved says it has to be set up again', () => {
    const t = renderTotpResetRequestMail({
      event: 'approved',
      targetEmail: 't@a.de',
      requestedBy: 'a@a.de',
      decidedBy: 'b@b.de',
    }).text;
    expect(t).toContain('neu eingerichtet');
    expect(t).toContain('set up again');
  });
  it('restore approved names both versions', () => {
    const t = renderBundleRestoreMail({
      event: 'approved',
      sourceVersion: 3,
      resultingVersion: 9,
      requestedBy: 'a@a.de',
    }).text;
    expect(t).toContain('3');
    expect(t).toContain('9');
  });
  it('restore rejected includes the comment', () => {
    expect(
      renderBundleRestoreMail({
        event: 'rejected',
        sourceVersion: 3,
        requestedBy: 'a@a.de',
        comment: 'zu riskant',
      }).text,
    ).toContain('zu riskant');
  });
});
