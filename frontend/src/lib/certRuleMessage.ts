/**
 * certRuleMessage.ts — Translated text for the backend's certificate rule refusals
 * (CERT_NOT_OV: no O or C in the subject; CERT_PERSONAL: personal certificate), shown when a
 * certificate may not be published in the allow list. The backend only returns an English text; the
 * certificate it concerns arrives in `error.details.subject`.
 * Dependencies: getErrorMessage, i18n keys.
 */
import { getErrorCode } from './getErrorMessage';
import type { TranslationKey } from '../i18n/en';

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string;

export type CertRuleContext = 'purpose' | 'renewal' | 'submit';

const KEYS: Record<string, Record<CertRuleContext, TranslationKey>> = {
  CERT_NOT_OV: {
    purpose: 'certRuleNotOvPurpose',
    submit: 'certRuleNotOvSubmit',
    renewal: 'certRuleNotOvRenewal',
  },
  CERT_PERSONAL: {
    purpose: 'certRulePersonalPurpose',
    submit: 'certRulePersonalSubmit',
    renewal: 'certRulePersonalRenewal',
  },
};

/** Subject / CN of the certificate the refusal concerns, when the API named it. */
function subjectOf(err: unknown): string {
  const details = (err as { response?: { data?: { error?: { details?: unknown } } } })?.response
    ?.data?.error?.details;
  const subject = (details as { subject?: unknown } | undefined)?.subject;
  return typeof subject === 'string' ? subject : '';
}

/** Translated message for CERT_NOT_OV / CERT_PERSONAL; null for any other error. */
export function certRuleMessage(
  err: unknown,
  t: Translate,
  context: CertRuleContext,
): string | null {
  const keys = KEYS[getErrorCode(err) ?? ''];
  if (!keys) return null;
  return t(keys[context], { cn: subjectOf(err) }).replace(/ {2,}/g, ' ');
}
