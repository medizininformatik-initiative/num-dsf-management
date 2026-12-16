/**
 * announcement.schema.ts – Zod schema for creating/replacing an operator announcement
 * (both languages required, http(s) link only, end after start).
 * Dependencies: zod, stepUpCode
 */
import { z } from 'zod';
import { stepUpCode } from './stepUpCode';

const isoDate = z.string().datetime({ offset: true });

export const announcementSchema = z
  .object({
    title_de: z.string().trim().min(1).max(200),
    title_en: z.string().trim().min(1).max(200),
    body_de: z.string().trim().min(1).max(1000),
    body_en: z.string().trim().min(1).max(1000),
    link_url: z
      .string()
      .trim()
      .max(500)
      .refine((v) => {
        try {
          const u = new URL(v);
          return u.protocol === 'http:' || u.protocol === 'https:';
        } catch {
          return false;
        }
      }, 'link_url must be an http(s) URL')
      .nullable()
      .optional(),
    severity: z.enum(['NORMAL', 'IMPORTANT', 'URGENT']),
    audience: z.enum(['ALL', 'SITES', 'ADMINS']),
    starts_at: isoDate,
    ends_at: isoDate.nullable().optional(),
    totpCode: stepUpCode,
  })
  .refine((v) => !v.ends_at || new Date(v.ends_at) > new Date(v.starts_at), {
    message: 'ends_at must be after starts_at',
    path: ['ends_at'],
  });

export type AnnouncementInput = Omit<z.infer<typeof announcementSchema>, 'totpCode'>;
