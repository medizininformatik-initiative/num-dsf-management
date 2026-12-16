/**
 * NoticeArea.test.tsx – severity order, the three-notice cap with "+n more",
 * dismiss by key, announcement language fallback and the empty state.
 * notices.api is mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/renderWithProviders';
import type { Notice } from '../../../api/notices.api';

const { listMock, dismissMock } = vi.hoisted(() => ({ listMock: vi.fn(), dismissMock: vi.fn() }));
vi.mock('../../../api/notices.api', () => ({
  noticesApi: { list: listMock, dismiss: dismissMock },
}));
vi.mock('../../../stores/auth.store', () => ({
  useAuthStore: (sel: (s: { isAuthenticated: boolean }) => unknown) =>
    sel({ isAuthenticated: true }),
}));

import { NoticeArea } from '../NoticeArea';

const n = (key: string, severity: Notice['severity'], extra: Partial<Notice> = {}): Notice => ({
  key,
  kind: 'STATE',
  type: 'NO_DSF_ADMIN',
  severity,
  params: {},
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  dismissMock.mockResolvedValue({ data: { data: { ok: true } } });
});

describe('NoticeArea', () => {
  it('sorts URGENT first', async () => {
    listMock.mockResolvedValue({
      data: { data: [n('a', 'NORMAL'), n('b', 'URGENT'), n('c', 'IMPORTANT')] },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    const items = await screen.findAllByTestId('notice-item');
    expect(items[0]).toHaveAttribute('role', 'alert');
    expect(items[1]).toHaveAttribute('role', 'status');
  });

  it('shows 3 plus "+2 weitere" and expands to all', async () => {
    listMock.mockResolvedValue({
      data: { data: ['a', 'b', 'c', 'd', 'e'].map((k) => n(k, 'IMPORTANT')) },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    expect(await screen.findAllByTestId('notice-item')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: '+2 weitere' }));
    expect(screen.getAllByTestId('notice-item')).toHaveLength(5);
  });

  it('dismisses by key and removes the notice', async () => {
    listMock.mockResolvedValue({ data: { data: [n('k:1', 'IMPORTANT')] } });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    await screen.findByTestId('notice-item');
    listMock.mockResolvedValue({ data: { data: [] } });
    fireEvent.click(screen.getByRole('button', { name: /24 Stunden/ }));
    await waitFor(() => expect(dismissMock).toHaveBeenCalledWith('k:1', 'i1'));
    await waitFor(() => expect(screen.queryByTestId('notice-item')).not.toBeInTheDocument());
  });

  it('renders announcements in the UI language with fallback', async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          n('x', 'NORMAL', {
            kind: 'EVENT',
            type: 'ANNOUNCEMENT',
            title: { de: '', en: 'Maintenance' },
            body: { de: 'Wartung heute', en: 'Maintenance today' },
          }),
        ],
      },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    expect(await screen.findByText('Maintenance')).toBeInTheDocument();
    expect(screen.getByText('Wartung heute')).toBeInTheDocument();
  });

  it('renders nothing for an empty list', async () => {
    listMock.mockResolvedValue({ data: { data: [] } });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    await waitFor(() => expect(listMock).toHaveBeenCalled());
    expect(screen.queryByTestId('notice-area')).not.toBeInTheDocument();
  });
});
