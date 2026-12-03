/**
 * meMailPreferences.api.ts – the signed-in admin's e-mail notification
 * switches (/api/v1/me/mail-preferences): read all four and set one.
 * Dependencies: axios, auth store.
 */
import axios from 'axios';
import { useAuthStore } from '../stores/auth.store';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

function authHeader() {
  const token = useAuthStore.getState().accessToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export type AdminMailEvent = 'NEW_REQUEST' | 'REMINDER' | 'FIRST_APPROVAL' | 'RESULT';
export type MailPreferences = Record<AdminMailEvent, boolean>;

export const meMailPreferencesApi = {
  get: (): Promise<MailPreferences> =>
    axios
      .get<{ data: MailPreferences }>(`${BASE}/me/mail-preferences`, { headers: authHeader() })
      .then((r) => r.data.data),

  /** 409 LAST_RECIPIENT when the admin is the last one receiving that event. */
  set: (event: AdminMailEvent, enabled: boolean): Promise<MailPreferences> =>
    axios
      .put<{
        data: MailPreferences;
      }>(`${BASE}/me/mail-preferences`, { event, enabled }, { headers: authHeader() })
      .then((r) => r.data.data),
};
