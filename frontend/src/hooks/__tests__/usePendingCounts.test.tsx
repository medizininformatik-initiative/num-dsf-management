/**
 * usePendingCounts.test.tsx — the pending-work counts query fetches once,
 * exposes the data and stays idle when disabled. adminApi is stubbed.
 * Dependencies: vitest, @testing-library/react, @tanstack/react-query, useAdmin.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const getPendingCounts = vi.hoisted(() => vi.fn());
vi.mock('../../api/admin.api', async (orig) => ({
  ...(await orig<typeof import('../../api/admin.api')>()),
  adminApi: { getPendingCounts },
}));

import { usePendingCounts } from '../useAdmin';

const COUNTS = {
  approvals: 1,
  promotions: 2,
  certRequests: 3,
  totpResets: 4,
  siteRemovals: 5,
  bundleRestores: 6,
  total: 21,
};

let qc: QueryClient;
function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  getPendingCounts.mockReset();
  getPendingCounts.mockResolvedValue({ data: { data: COUNTS } });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('usePendingCounts', () => {
  it('fetches once and exposes the counts', async () => {
    const { result } = renderHook(() => usePendingCounts(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(COUNTS));
    expect(getPendingCounts).toHaveBeenCalledTimes(1);
  });

  it('does not fetch when disabled', async () => {
    const { result } = renderHook(() => usePendingCounts(false), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.data).toBeUndefined();
    expect(getPendingCounts).not.toHaveBeenCalled();
  });
});
