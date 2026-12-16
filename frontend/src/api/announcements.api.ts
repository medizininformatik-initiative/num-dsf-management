/**
 * announcements.api.ts – operator announcements (admin): list them with their
 * derived status, create, replace and withdraw one. Writes carry the step-up
 * code in `totpCode` in OTP sessions and omit it in certificate sessions.
 * Mirrors backend/src/schemas/announcement.schema.ts.
 * Dependencies: axios, auth.store.
 */
import axios from 'axios';
import { useAuthStore } from '../stores/auth.store';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';
const ADMIN = `${BASE}/admin/announcements`;

function authHeader() {
  const token = useAuthStore.getState().accessToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export type AnnouncementStatus = 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'WITHDRAWN';
export type AnnouncementSeverity = 'NORMAL' | 'IMPORTANT' | 'URGENT';
export type AnnouncementAudience = 'ALL' | 'SITES' | 'ADMINS';

export interface Announcement {
  id: string;
  title_de: string;
  title_en: string;
  body_de: string;
  body_en: string;
  link_url: string | null;
  severity: AnnouncementSeverity;
  audience: AnnouncementAudience;
  starts_at: string;
  ends_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  withdrawn_at: string | null;
  status: AnnouncementStatus;
}

/** Request body: ISO datetimes with offset, `null` (never "") for an empty link or end. */
export interface AnnouncementBody {
  title_de: string;
  title_en: string;
  body_de: string;
  body_en: string;
  link_url: string | null;
  severity: AnnouncementSeverity;
  audience: AnnouncementAudience;
  starts_at: string;
  ends_at: string | null;
}

function withCode<T extends object>(body: T, totpCode?: string): T & { totpCode?: string } {
  return totpCode !== undefined ? { ...body, totpCode } : body;
}

export const announcementsApi = {
  list: () =>
    axios.get<{ data: Announcement[] }>(ADMIN, { headers: authHeader() }).then((r) => r.data.data),
  create: (body: AnnouncementBody, totpCode?: string) =>
    axios.post<{ data: Announcement }>(ADMIN, withCode(body, totpCode), {
      headers: authHeader(),
    }),
  update: (id: string, body: AnnouncementBody, totpCode?: string) =>
    axios.put<{ data: Announcement }>(`${ADMIN}/${id}`, withCode(body, totpCode), {
      headers: authHeader(),
    }),
  withdraw: (id: string, totpCode?: string) =>
    axios.post<{ data: Announcement }>(`${ADMIN}/${id}/withdraw`, withCode({}, totpCode), {
      headers: authHeader(),
    }),
};
