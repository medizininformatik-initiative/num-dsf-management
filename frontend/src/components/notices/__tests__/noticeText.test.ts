/**
 * noticeText.test.ts – site prefix, language fallback and severity order of
 * the shared notice text helper.
 */
import { describe, it, expect } from 'vitest';
import { noticeText, sortNotices } from '../noticeText';
import type { Notice } from '../../../api/notices.api';
import { en } from '../../../i18n/en';
import type { TranslationKey } from '../../../i18n/en';

const t = (key: TranslationKey, params?: Record<string, string | number>) =>
  String(en[key]).replace(/\{(\w+)\}/g, (_, k) => String(params?.[k] ?? ''));

const n = (extra: Partial<Notice>): Notice => ({
  key: 'k',
  kind: 'STATE',
  type: 'NO_DSF_ADMIN',
  severity: 'NORMAL',
  params: {},
  ...extra,
});

describe('noticeText', () => {
  it('prefixes site-scoped types only', () => {
    expect(noticeText(n({}), t, 'en', 'ukm.de').title).toBe(
      'ukm.de: No DSF admin is listed as a contact for your site.',
    );
    expect(
      noticeText(n({ type: 'ADMIN_PENDING', params: { approvals: 2 } }), t, 'en', 'ukm.de').title,
    ).toBe('Open admin tasks – Approvals: 2.');
  });

  it('adds no prefix without a label', () => {
    expect(noticeText(n({ type: 'ALLOWLIST_OUTDATED' }), t, 'en').title).toBe(
      'You have never downloaded the allow list.',
    );
  });

  it('falls back to the other language for announcements', () => {
    const r = noticeText(
      n({ type: 'ANNOUNCEMENT', title: { de: '', en: 'Hi' }, body: { de: 'Hallo', en: '' } }),
      t,
      'de',
    );
    expect(r).toEqual({ title: 'Hi', body: 'Hallo' });
  });

  it('sorts by severity and keeps the server order within one', () => {
    const list = [
      n({ key: 'a', severity: 'NORMAL' }),
      n({ key: 'b', severity: 'URGENT' }),
      n({ key: 'c', severity: 'URGENT' }),
      n({ key: 'd', severity: 'IMPORTANT' }),
    ];
    expect(sortNotices(list).map((x) => x.key)).toEqual(['b', 'c', 'd', 'a']);
  });
});
