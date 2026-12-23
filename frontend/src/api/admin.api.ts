/**
 * admin.api.ts – API client for IMI admin approval + user-management endpoints
 * Dependencies: axios, auth.store
 */
import axios from 'axios';
import { useAuthStore } from '../stores/auth.store';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

function authHeader() {
  const token = useAuthStore.getState().accessToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// Cert-mode sessions omit totpCode entirely — the backend step-up check
// re-verifies the forwarded client certificate instead of a TOTP code.
function withTotp(totpCode?: string): { totpCode: string } | Record<string, never> {
  return totpCode !== undefined ? { totpCode } : {};
}

const api = {
  get: <T>(url: string) => axios.get<T>(`${BASE}${url}`, { headers: authHeader() }),
  post: <T = unknown>(url: string, data?: unknown) =>
    axios.post<T>(`${BASE}${url}`, data, { headers: authHeader() }),
  delete: <T = unknown>(url: string, config?: { data?: unknown }) =>
    axios.request<T>({
      method: 'DELETE',
      url: `${BASE}${url}`,
      headers: authHeader(),
      data: config?.data,
    }),
};

export interface ApprovalSignature {
  id: string;
  admin_email: string;
  admin_site: string;
  decision: 'APPROVE' | 'REJECT';
  signed_at: string;
  comment?: string | null;
}

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type RiskSeverity = 'info' | 'low' | 'medium' | 'high';

export interface RiskFinding {
  code: string;
  severity: RiskSeverity;
  weight: number;
  params: Record<string, string | number>;
}

/** Suspiciousness verdict the backend attaches to each pending request (null if unavailable). */
export interface RiskAssessment {
  level: RiskLevel;
  score: number;
  firstRequest: boolean;
  findings: RiskFinding[];
}

export interface PendingRequest {
  id: string;
  status: string;
  created_at?: string;
  submitted_at?: string;
  /** Who submitted the request; absent from an older backend. */
  submitted_by?: string | null;
  /** Submitted from an admin session: two approvals needed, no silent consent. */
  submitted_by_admin?: boolean;
  snapshot_json: string | object | null;
  signatures: ApprovalSignature[];
  risk?: RiskAssessment | null;
  /** Current e-mails of the instance's contacts by contact id (not stored in the snapshot). */
  contactEmails?: Record<string, string>;
}

export interface AdminStats {
  sites: {
    total: number;
    active: number;
    withLoginCertificate: number;
    everLoggedIn: number;
    loggedInLast24h: number;
    published: number;
  };
  requests: {
    pending: number;
    approved: number;
    rejected: number;
    withdrawn: number;
    draft: number;
    approvedLast24h: number;
  };
  allowList: {
    currentVersion: number | null;
    currentPublishedAt: string | null;
    sitesUpToDate: number;
    sitesNeverFetched: number;
  };
  incidents: { open: number };
}

/** Open four-eyes work the signed-in admin can act on (Task 7 endpoint). */
export interface PendingCounts {
  approvals: number;
  promotions: number;
  certRequests: number;
  totpResets: number;
  siteRemovals: number;
  bundleRestores: number;
  total: number;
}

export type SiteFetchStatus = 'CURRENT' | 'OUTDATED' | 'NEVER';

export type NoticeUrgency = 'URGENT' | 'IMPORTANT' | 'NORMAL';

export interface LastChangeMail {
  version: number;
  urgency: NoticeUrgency;
  mailedAt: string;
  remindersSent: number;
}

export interface SiteFetchRow {
  organizationId: string;
  name: string;
  instanceId: string;
  status: SiteFetchStatus;
  lastVersion: number | null;
  via: 'DSF' | 'PORTAL' | null;
  fetchedAt: string | null;
  lastMail: LastChangeMail | null;
  hasContacts: boolean;
}

export interface AllowListFetchOverview {
  currentVersion: number | null;
  sites: SiteFetchRow[];
}

export const adminApi = {
  getStats: () => api.get<{ data: AdminStats }>('/admin/stats'),

  getAllowListFetches: () => api.get<{ data: AllowListFetchOverview }>('/admin/allow-list-fetches'),

  getPendingCounts: () => api.get<{ data: PendingCounts }>('/admin/pending-counts'),

  getPendingApprovals: () => api.get<{ data: PendingRequest[] }>('/admin/approval/pending'),

  approveRequest: (requestId: string, totpCode?: string) =>
    api.post<{ data: { status: 'PENDING' | 'APPROVED'; reason?: string } }>(
      `/admin/approval/${requestId}/approve`,
      withTotp(totpCode),
    ),

  rejectRequest: (requestId: string, comment: string, totpCode?: string) =>
    api.post<{ data: { id: string; status: string } }>(`/admin/approval/${requestId}/reject`, {
      comment,
      ...withTotp(totpCode),
    }),
};

export interface WhitelistEntry {
  email: string;
  created_at: string;
  created_by: string | null;
  locked_at: string | null;
  locked_by: string | null;
  locked_reason: string | null;
  is_admin: boolean;
  organizations: Array<{ identifier: string; name: string }>;
}

export const adminUsersApi = {
  list: async (): Promise<WhitelistEntry[]> => {
    const res = await api.get<{ data: WhitelistEntry[] }>('/admin/users');
    return res.data.data;
  },
  add: async (email: string, totpCode?: string) => {
    const res = await api.post<{ data: { ok: true } }>('/admin/users', {
      email,
      ...withTotp(totpCode),
    });
    return res.data.data;
  },
  lock: async (email: string, reason: string, totpCode?: string) => {
    const res = await api.post(`/admin/users/${encodeURIComponent(email)}/lock`, {
      reason,
      ...withTotp(totpCode),
    });
    return res.data;
  },
  unlock: async (email: string, totpCode?: string) => {
    const res = await api.post(
      `/admin/users/${encodeURIComponent(email)}/unlock`,
      withTotp(totpCode),
    );
    return res.data;
  },
  demote: async (email: string, totpCode?: string) => {
    const res = await api.post(
      `/admin/users/${encodeURIComponent(email)}/demote`,
      withTotp(totpCode),
    );
    return res.data;
  },
  remove: async (email: string, totpCode?: string) => {
    const res = await api.delete(`/admin/users/${encodeURIComponent(email)}`, {
      data: withTotp(totpCode),
    });
    return res.data;
  },
};

export interface PromotionRequest {
  id: string;
  target_email: string;
  requested_by: string;
  requested_at: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  approver_b: string | null;
  approved_at: string | null;
  rejected_by: string | null;
  rejection_reason: string | null;
  resolved_at: string | null;
}

export const adminPromotionsApi = {
  list: async (): Promise<PromotionRequest[]> => {
    const res = await api.get<{ data: PromotionRequest[] }>('/admin/promotions');
    return res.data.data;
  },
  create: async (targetEmail: string, totpCode?: string) => {
    const res = await api.post<{ data: { id: string } }>('/admin/promotions', {
      targetEmail,
      ...withTotp(totpCode),
    });
    return res.data.data;
  },
  approve: async (id: string, totpCode?: string) => {
    return api.post(`/admin/promotions/${encodeURIComponent(id)}/approve`, withTotp(totpCode));
  },
  reject: async (id: string, reason: string, totpCode?: string) => {
    return api.post(`/admin/promotions/${encodeURIComponent(id)}/reject`, {
      reason,
      ...withTotp(totpCode),
    });
  },
  cancel: async (id: string, totpCode?: string) => {
    return api.post(`/admin/promotions/${encodeURIComponent(id)}/cancel`, withTotp(totpCode));
  },
};
