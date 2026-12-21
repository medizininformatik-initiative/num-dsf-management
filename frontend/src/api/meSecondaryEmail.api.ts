/**
 * meSecondaryEmail.api.ts – the signed-in admin's receive-only second e-mail
 * address (/api/v1/me/secondary-email): read it, set it (step-up, sends a code),
 * confirm the code and remove it (step-up).
 * Dependencies: axios, auth store.
 */
import axios from 'axios';
import { useAuthStore } from '../stores/auth.store';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

function authHeader() {
  const token = useAuthStore.getState().accessToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface SecondaryEmail {
  secondaryEmail: string;
  verified: boolean;
}

export const meSecondaryEmailApi = {
  get: (): Promise<SecondaryEmail | null> =>
    axios
      .get<{ data: SecondaryEmail | null }>(`${BASE}/me/secondary-email`, {
        headers: authHeader(),
      })
      .then((r) => r.data.data),

  /** Stores the address unverified and mails a code to it. Also used to resend the code. */
  set: (secondaryEmail: string, totpCode?: string): Promise<void> =>
    axios
      .put(
        `${BASE}/me/secondary-email`,
        totpCode ? { secondaryEmail, totpCode } : { secondaryEmail },
        { headers: authHeader() },
      )
      .then(() => undefined),

  /** 400 CODE_INVALID for a wrong code, 400 CODE_EXPIRED when none is pending. */
  verify: (code: string): Promise<void> =>
    axios
      .post(`${BASE}/me/secondary-email/verify`, { code }, { headers: authHeader() })
      .then(() => undefined),

  remove: (totpCode?: string): Promise<void> =>
    axios
      .delete(`${BASE}/me/secondary-email`, {
        headers: authHeader(),
        data: totpCode ? { totpCode } : {},
      })
      .then(() => undefined),
};
