/**
 * types.ts – shape of a login notice as returned by GET /api/v1/me/notices.
 * Dependencies: none
 */
export type NoticeSeverity = 'NORMAL' | 'IMPORTANT' | 'URGENT';

export interface Notice {
  key: string;
  kind: 'EVENT' | 'STATE';
  type:
    | 'ALLOWLIST_OUTDATED'
    | 'CERT_UNAPPROVED'
    | 'NO_DSF_ADMIN'
    | 'ANNOUNCEMENT'
    | 'ADMIN_PENDING';
  severity: NoticeSeverity;
  params: Record<string, string | number | string[]>;
  title?: { de: string; en: string };
  body?: { de: string; en: string };
  link?: string;
}
