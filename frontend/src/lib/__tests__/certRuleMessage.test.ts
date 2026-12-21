/**
 * certRuleMessage.test.ts — translated text for CERT_NOT_OV / CERT_PERSONAL per context, with the
 * certificate named when the API sent it; other errors give null.
 */
import { describe, it, expect } from 'vitest';
import { certRuleMessage } from '../certRuleMessage';
import { de } from '../../i18n/de';
import { en } from '../../i18n/en';

function translator(dict: Record<string, string>) {
  return (key: string, params?: Record<string, string | number>) =>
    (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? ''));
}
const apiError = (code: string, subject?: string) => ({
  response: { data: { error: { code, message: 'raw', details: subject ? { subject } : {} } } },
});

describe('certRuleMessage', () => {
  it('names the certificate in the purpose and submit texts', () => {
    const t = translator(en as Record<string, string>);
    expect(certRuleMessage(apiError('CERT_NOT_OV', 'dsf.example.de'), t, 'purpose')).toContain(
      'dsf.example.de is not an OV',
    );
    expect(certRuleMessage(apiError('CERT_PERSONAL', 'Erika'), t, 'submit')).toContain(
      'Erika is a personal certificate',
    );
  });

  it('explains that the old certificate stays published on a renewal', () => {
    const t = translator(de as Record<string, string>);
    expect(certRuleMessage(apiError('CERT_NOT_OV'), t, 'renewal')).toContain(
      'bleibt veröffentlicht, bis es abläuft',
    );
  });

  it('leaves no double space when the API names no certificate', () => {
    const t = translator(en as Record<string, string>);
    expect(certRuleMessage(apiError('CERT_NOT_OV'), t, 'purpose')).toBe(
      'The certificate is not an OV certificate (organization and country in the subject) and cannot be published in the allow list.',
    );
  });

  it('returns null for other errors', () => {
    expect(certRuleMessage(apiError('CA_BLACKLISTED'), (k: string) => k, 'purpose')).toBeNull();
    expect(certRuleMessage(new Error('x'), (k: string) => k, 'purpose')).toBeNull();
  });
});
