/**
 * announcement.schema.ts – Zod schema of the announcement form (both languages
 * required, http(s) link only, end after start) and the conversion to the API
 * body: datetime-local values become ISO strings with offset, an empty link or
 * end becomes null (the backend rejects "").
 * Dependencies: zod, announcements.api types.
 */
import { z } from 'zod';
import type { AnnouncementBody } from '../api/announcements.api';

const validDate = (v: string) => !Number.isNaN(new Date(v).getTime());

function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export const announcementFormSchema = z
  .object({
    title_de: z.string().trim().min(1, 'announceFieldRequired').max(200, 'announceTitleTooLong'),
    title_en: z.string().trim().min(1, 'announceFieldRequired').max(200, 'announceTitleTooLong'),
    body_de: z.string().trim().min(1, 'announceFieldRequired').max(1000, 'announceBodyTooLong'),
    body_en: z.string().trim().min(1, 'announceFieldRequired').max(1000, 'announceBodyTooLong'),
    link_url: z
      .string()
      .trim()
      .max(500, 'announceLinkInvalid')
      .refine((v) => v === '' || isHttpUrl(v), 'announceLinkInvalid'),
    severity: z.enum(['NORMAL', 'IMPORTANT', 'URGENT']),
    audience: z.enum(['ALL', 'SITES', 'ADMINS']),
    starts_at: z.string().refine((v) => v !== '' && validDate(v), 'announceStartRequired'),
    ends_at: z.string().refine((v) => v === '' || validDate(v), 'announceEndInvalid'),
  })
  .refine(
    (v) =>
      v.ends_at === '' ||
      !validDate(v.starts_at) ||
      new Date(v.ends_at).getTime() > new Date(v.starts_at).getTime(),
    { message: 'announceEndBeforeStart', path: ['ends_at'] },
  );

export type AnnouncementFormValues = z.infer<typeof announcementFormSchema>;

export function toAnnouncementBody(v: AnnouncementFormValues): AnnouncementBody {
  return {
    title_de: v.title_de,
    title_en: v.title_en,
    body_de: v.body_de,
    body_en: v.body_en,
    link_url: v.link_url === '' ? null : v.link_url,
    severity: v.severity,
    audience: v.audience,
    starts_at: new Date(v.starts_at).toISOString(),
    ends_at: v.ends_at === '' ? null : new Date(v.ends_at).toISOString(),
  };
}
