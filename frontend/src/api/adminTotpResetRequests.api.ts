/**
 * adminTotpResetRequests.api.ts – Four-eyes reset of a colleague admin's TOTP:
 * list open and recently decided requests, request a reset, and approve,
 * reject or cancel one. Writes carry the TOTP step-up code in OTP sessions;
 * cert sessions omit it (the backend re-verifies the presented client
 * certificate instead).
 * Dependencies: axios, auth.store
 */
import axios from 'axios';
import { useAuthStore } from '../stores/auth.store';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';
/** Query key of the request list; invalidate it after every write. */
export const TOTP_REQUESTS_KEY = ['admin', 'totp-reset-requests'] as const;

const PATH = `${BASE}/admin/totp-reset-requests`;

function authHeader() {
  const token = useAuthStore.getState().accessToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function withTotp(totpCode?: string): { totpCode: string } | Record<string, never> {
  return totpCode !== undefined ? { totpCode } : {};
}

export type TotpResetRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface TotpResetRequest {
  id: string;
  targetEmail: string;
  requestedBy: string;
  status: TotpResetRequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  comment: string | null;
  createdAt: string;
}

export const adminTotpResetRequestsApi = {
  list: async (): Promise<TotpResetRequest[]> =>
    (await axios.get<{ data: TotpResetRequest[] }>(PATH, { headers: authHeader() })).data.data,
  create: (targetEmail: string, totpCode?: string) =>
    axios.post<{ data: TotpResetRequest }>(
      PATH,
      { targetEmail, ...withTotp(totpCode) },
      { headers: authHeader() },
    ),
  approve: (id: string, totpCode?: string) =>
    axios.post(`${PATH}/${id}/approve`, withTotp(totpCode), { headers: authHeader() }),
  reject: (id: string, comment: string, totpCode?: string) =>
    axios.post(
      `${PATH}/${id}/reject`,
      { comment, ...withTotp(totpCode) },
      { headers: authHeader() },
    ),
  cancel: (id: string, totpCode?: string) =>
    axios.post(`${PATH}/${id}/cancel`, withTotp(totpCode), { headers: authHeader() }),
};
