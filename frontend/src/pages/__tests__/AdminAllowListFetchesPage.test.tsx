/**
 * AdminAllowListFetchesPage.test.tsx — fetch overview: rows with status, version,
 * channel and time, the status chips as filter (also preselected by ?status=),
 * the text filter, the empty state and the error state.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/renderWithProviders';
import { useCanvasStore } from '../../stores/canvas.store';

const api = vi.hoisted(() => ({ getAllowListFetches: vi.fn() }));
vi.mock('../../api/admin.api', async (orig) => ({
  ...(await orig<typeof import('../../api/admin.api')>()),
  adminApi: { getAllowListFetches: api.getAllowListFetches },
}));

import { AdminAllowListFetchesPage } from '../AdminAllowListFetchesPage';

const site = (id: string, extra: Record<string, unknown>) => ({
  organizationId: `${id}.example.de`,
  name: `Klinik ${id}`,
  instanceId: `inst-${id}`,
  status: 'CURRENT',
  lastVersion: 7,
  via: 'DSF',
  fetchedAt: '2026-05-01T10:00:00Z',
  ...extra,
});

const OVERVIEW = {
  currentVersion: 7,
  sites: [
    site('alpha', { status: 'NEVER', lastVersion: null, via: null, fetchedAt: null }),
    site('beta', { status: 'OUTDATED', lastVersion: 5, via: 'PORTAL' }),
    site('gamma', {}),
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getAllowListFetches.mockResolvedValue({ data: { data: OVERVIEW } });
});

describe('AdminAllowListFetchesPage', () => {
  it('lists every site with status, version, channel and time', async () => {
    renderWithProviders(<AdminAllowListFetchesPage />);
    const rows = await screen.findAllByTestId('fetch-row');
    expect(rows).toHaveLength(3);
    expect(screen.getByText('Current version: 7')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Never fetched')).toBeInTheDocument();
    expect(within(rows[0]).getByText('alpha.example.de')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Outdated')).toBeInTheDocument();
    expect(within(rows[1]).getByText('v5')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Portal download')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Current')).toBeInTheDocument();
    expect(within(rows[2]).getByText('DSF')).toBeInTheDocument();
  });

  it('filters by the status chips and shows the counts', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AdminAllowListFetchesPage />);
    await screen.findAllByTestId('fetch-row');
    const group = screen.getByRole('group', { name: 'Filter by status' });
    expect(within(group).getByRole('button', { name: /^All\s*3$/ })).toBeInTheDocument();
    await user.click(within(group).getByRole('button', { name: /^Outdated\s*1$/ }));
    const rows = screen.getAllByTestId('fetch-row');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText('beta.example.de')).toBeInTheDocument();
    await user.click(within(group).getByRole('button', { name: /^All/ }));
    expect(screen.getAllByTestId('fetch-row')).toHaveLength(3);
  });

  it('preselects the filter from the status query parameter', async () => {
    renderWithProviders(<AdminAllowListFetchesPage />, {
      route: '/app/admin/allow-list-fetches?status=never',
    });
    const rows = await screen.findAllByTestId('fetch-row');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText('alpha.example.de')).toBeInTheDocument();
  });

  it('filters by name or identifier and shows the empty state', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AdminAllowListFetchesPage />);
    await screen.findAllByTestId('fetch-row');
    const search = screen.getByRole('searchbox', { name: 'Search sites' });
    await user.type(search, 'GAMMA');
    expect(screen.getAllByTestId('fetch-row')).toHaveLength(1);
    await user.clear(search);
    await user.type(search, 'klinik beta');
    expect(screen.getAllByTestId('fetch-row')).toHaveLength(1);
    await user.clear(search);
    await user.type(search, 'nothing-matches');
    expect(screen.queryAllByTestId('fetch-row')).toHaveLength(0);
    expect(screen.getByText('No sites match this filter.')).toBeInTheDocument();
  });

  it('opens a site by making its instance the active one', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AdminAllowListFetchesPage />);
    await screen.findAllByTestId('fetch-row');
    await user.click(screen.getByRole('link', { name: 'Open site Klinik gamma' }));
    expect(useCanvasStore.getState().activeInstanceId).toBe('inst-gamma');
  });

  it('shows an error with a retry', async () => {
    api.getAllowListFetches.mockRejectedValue(new Error('boom'));
    renderWithProviders(<AdminAllowListFetchesPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The fetch status could not be loaded.',
    );
  });
});
