/**
 * parseSnapshot.ts — Snapshot payload type + tolerant parser for the admin
 * approval request card. Extracted from RequestCard.tsx (project 500-line file
 * limit). Pure data: no React, no side effects. Stored snapshots keep an
 * endpoint's addresses under `ipAddresses` (endpoint_ips rows, flags 0/1);
 * parseSnapshot normalises them into `ips` with boolean flags.
 */
export interface SnapshotData {
  organization?: {
    name?: string;
    identifier?: string;
    email?: string;
    city?: string;
    country_code?: string;
    active?: boolean;
    address_line?: string;
    postal_code?: string;
  };
  endpoints?: Array<{
    identifier?: string;
    address?: string;
    name?: string;
    ips?: Array<{ ip: string; is_fhir?: boolean; is_bpe?: boolean }>;
  }>;
  certificates?: Array<{
    subject?: string;
    thumbprint?: string;
    valid_until?: string;
    /** Purpose flags (migration 040); absent in older snapshots, where both were true. */
    publish_in_allowlist?: boolean;
    use_for_login?: boolean;
    /** Set from this release on; absent in older snapshots. */
    allowListIneligibleReason?: 'NOT_OV' | 'PERSONAL' | null;
  }>;
  memberships?: Array<{ parent_organization?: string; roles?: string[]; endpoint_id?: string }>;
  contacts?: Array<{ id?: string; name?: string; email?: string; types?: string[] }>;
}

type StoredIp = { ip: string; is_fhir?: boolean | number; is_bpe?: boolean | number };

function normalise(data: SnapshotData): SnapshotData {
  if (!Array.isArray(data.endpoints)) return data;
  return {
    ...data,
    endpoints: data.endpoints.map((ep) => {
      const stored = ep as { ipAddresses?: StoredIp[]; ips?: StoredIp[] };
      const raw = Array.isArray(stored.ipAddresses) ? stored.ipAddresses : stored.ips;
      if (!Array.isArray(raw)) return ep;
      return {
        ...ep,
        ips: raw.map((r) => ({ ip: r.ip, is_fhir: !!r.is_fhir, is_bpe: !!r.is_bpe })),
      };
    }),
  };
}

export function parseSnapshot(raw: string | object | null | undefined): SnapshotData {
  if (!raw) return {};
  if (typeof raw === 'object') return normalise(raw as SnapshotData);
  try {
    const parsed: unknown = JSON.parse(raw as string);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? normalise(parsed as SnapshotData)
      : {};
  } catch {
    return {};
  }
}
