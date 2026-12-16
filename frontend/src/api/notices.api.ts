/**
 * notices.api.ts – login notices of the signed-in user: list the notices for
 * an instance and dismiss one (snooze for 24 h or hide for good, decided by the
 * server from the notice kind). Mirrors backend/src/services/notices/types.ts.
 * Dependencies: axios, auth.store.
 */
import axios from 'axios';
import { useAuthStore } from '../stores/auth.store';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

function authHeader() {
  const token = useAuthStore.getState().accessToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export type NoticeSeverity = 'NORMAL' | 'IMPORTANT' | 'URGENT';

export interface Notice {
  key: string;
  kind: 'EVENT' | 'STATE';
  type: 'ALLOWLIST_OUTDATED' | 'CERT_UNAPPROVED' | 'NO_DSF_ADMIN' | 'ANNOUNCEMENT' | 'ADMIN_PENDING';
  severity: NoticeSeverity;
  params: Record<string, string | number | string[]>;
  title?: { de: string; en: string };
  body?: { de: string; en: string };
  link?: string;
}

export const noticesApi = {
  list: (instanceId: string | null) =>
    axios.get<{ data: Notice[] }>(`${BASE}/me/notices`, {
      headers: authHeader(),
      params: instanceId ? { instanceId } : undefined,
    }),
  dismiss: (key: string, instanceId: string | null) =>
    axios.post<{ data: { ok: true } }>(
      `${BASE}/me/notices/${encodeURIComponent(key)}/dismiss`,
      instanceId ? { instanceId } : {},
      { headers: authHeader() },
    ),
};
