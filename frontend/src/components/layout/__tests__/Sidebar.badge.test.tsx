/**
 * Sidebar.badge.test.tsx — the pending-work count pills on the admin links, the
 * Administration section header and the rail dot (admins only, count > 0).
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Sidebar } from '../Sidebar';

const ZERO = {
  approvals: 0,
  promotions: 0,
  certRequests: 0,
  totpResets: 0,
  siteRemovals: 0,
  bundleRestores: 0,
  total: 0,
};
const NINE = {
  approvals: 2,
  siteRemovals: 1,
  certRequests: 1,
  totpResets: 1,
  promotions: 1,
  bundleRestores: 4,
  total: 9,
};
const counts = vi.hoisted(() => ({ data: undefined as unknown }));
const me = vi.hoisted(() => ({ isAdmin: true }));
const hook = vi.hoisted(() => vi.fn());
vi.mock('../../../hooks/useInstance', () => ({
  useInstances: () => ({ data: [{ id: 'i1', label: 'Test Instance' }], isLoading: false }),
}));
vi.mock('../../../hooks/useMe', () => ({
  useMe: () => ({ data: { email: 'a@x.de', isAdmin: me.isAdmin }, isLoading: false }),
}));
vi.mock('../../../hooks/useAdmin', () => ({
  usePendingCounts: (enabled?: boolean) => {
    hook(enabled);
    return { data: enabled ? counts.data : undefined };
  },
}));

function renderSidebar(
  props: { variant?: 'rail'; initialGroup?: 'admin' } = { initialGroup: 'admin' },
) {
  const qc = new QueryClient();
  return render(
    <MemoryRouter initialEntries={['/app/admin']}>
      <QueryClientProvider client={qc}>
        <Sidebar {...props} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function pillOf(linkName: string) {
  const link = screen.getByRole('link', { name: new RegExp(linkName) });
  return within(link).queryByRole('status');
}

describe('Sidebar pending badges', () => {
  beforeEach(() => {
    me.isAdmin = true;
    counts.data = NINE;
    hook.mockClear();
  });

  it('shows per-link pills with accessible labels', () => {
    renderSidebar();
    expect(pillOf('Approval review')).toHaveAttribute('aria-label', '3 open requests');
    expect(pillOf('User management')).toHaveAttribute('aria-label', '2 open requests');
    expect(pillOf('Promotions')).toHaveAttribute('aria-label', '1 open request');
    expect(pillOf('Bundle versions')).toHaveAttribute('aria-label', '4 open requests');
  });

  it('shows the total on the collapsed section header', () => {
    renderSidebar({});
    expect(screen.getByLabelText('9 open requests')).toBeInTheDocument();
  });

  it('shows no pill when everything is zero', () => {
    counts.data = ZERO;
    renderSidebar();
    expect(screen.queryByLabelText(/open requests?/)).toBeNull();
  });

  it('shows no pill for non-admins and disables the query', () => {
    me.isAdmin = false;
    renderSidebar();
    expect(screen.queryByLabelText(/open requests?/)).toBeNull();
    expect(hook).toHaveBeenCalledWith(false);
  });

  it('shows the rail dot with a total, not at zero, not for non-admins', () => {
    const { unmount } = renderSidebar({ variant: 'rail' });
    expect(screen.getByTestId('rail-dot')).toHaveAttribute(
      'aria-label',
      'Open tasks in administration',
    );
    unmount();
    counts.data = ZERO;
    const second = renderSidebar({ variant: 'rail' });
    expect(screen.queryByTestId('rail-dot')).toBeNull();
    second.unmount();
    counts.data = NINE;
    me.isAdmin = false;
    renderSidebar({ variant: 'rail' });
    expect(screen.queryByTestId('rail-dot')).toBeNull();
  });
});
