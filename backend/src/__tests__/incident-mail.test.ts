/**
 * incident-mail.test.ts – The incident mail names site (subject), title, level,
 * actor and the portal link in both languages, escapes HTML and never carries anything
 * beyond its context (the description is not even an input).
 * Pure test: no transport.
 * Dependencies: services/mail-templates/incident-mail
 */
import {
  renderIncidentMail,
  type IncidentMailContext,
} from '../services/mail-templates/incident-mail';

const base: IncidentMailContext = {
  event: 'confirmed',
  environment: 'TEST',
  title: 'Compromised DSF BPE',
  site: 'Site A (a.example.de)',
  escalationLevel: 3,
  actor: 'admin@imi-test.example.de',
  link: 'https://portal.example.de/app/incidents/abc',
};

describe('renderIncidentMail', () => {
  it('names site, title, level, actor and link in both languages', () => {
    const { subject, text, html } = renderIncidentMail(base);
    expect(subject).toBe(
      '[DSF Management · TEST] Sicherheitsvorfall bestätigt / Security incident confirmed: Site A (a.example.de)',
    );
    for (const body of [text, html]) {
      expect(body).toContain('Ein Sicherheitsvorfall wurde bestätigt.');
      expect(body).toContain('A security incident was confirmed.');
      expect(body).toContain('https://portal.example.de/app/incidents/abc');
    }
    expect(text).toContain(
      'Vorfall: Compromised DSF BPE · Stufe 3 · durch admin@imi-test.example.de\nDetails: https://portal.example.de/app/incidents/abc',
    );
    expect(text).toContain('-- \nMedizinischen Datenintegrationszentrum');
  });

  it('does not claim a withdrawal for measures without a suspension', () => {
    const { subject, text } = renderIncidentMail({ ...base, event: 'measures' });
    expect(subject).toContain('Maßnahmen gegen einen Standort / Measures taken against a site');
    expect(text).not.toMatch(/gesperrt und aus der Allow List|suspended and taken out/);
  });

  it('shows the published allow-list version of a suspension', () => {
    expect(renderIncidentMail({ ...base, event: 'suspended', versionNumber: 42 }).text).toContain(
      ' · Allow List v42',
    );
  });

  it('falls back to the title in the subject for an unknown site', () => {
    expect(renderIncidentMail({ ...base, site: null }).subject).toBe(
      '[DSF Management · TEST] Sicherheitsvorfall bestätigt / Security incident confirmed: Compromised DSF BPE',
    );
  });

  it('escapes the title in HTML', () => {
    const { html } = renderIncidentMail({ ...base, title: '<script>x</script>' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('contains nothing but the context fields', () => {
    const { text } = renderIncidentMail(base);
    const ctx = base as unknown as Record<string, unknown>;
    expect(ctx.description).toBeUndefined();
    expect(text).not.toMatch(/description|Beschreibung/i);
  });
});
