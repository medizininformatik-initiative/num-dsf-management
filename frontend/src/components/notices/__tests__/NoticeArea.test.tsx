/**
 * NoticeArea.test.tsx – the banner shows only URGENT notices (at most two) on
 * the header bar surface, names the site for site-scoped ones, dismisses by
 * key and stays empty otherwise. notices.api and the instance hook are mocked.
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
vi.mock('../../../hooks/useInstance', () => ({
  useInstance: () => ({ data: { id: 'i1', label: 'ukm.de' } }),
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
  it('shows only URGENT notices as alert banners with the severity fill', async () => {
    listMock.mockResolvedValue({
      data: { data: [n('a', 'NORMAL'), n('b', 'URGENT'), n('c', 'IMPORTANT')] },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    const items = await screen.findAllByTestId('notice-item');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveAttribute('role', 'alert');
    expect(items[0].className).toContain('bg-danger-surface');
  });

  it('puts the strip on the same bar surface as the headers', async () => {
    listMock.mockResolvedValue({ data: { data: [n('b', 'URGENT')] } });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    expect((await screen.findByTestId('notice-area')).className).toContain('glass-chrome');
  });

  it('caps the banners at two', async () => {
    listMock.mockResolvedValue({ data: { data: ['a', 'b', 'c'].map((k) => n(k, 'URGENT')) } });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    expect(await screen.findAllByTestId('notice-item')).toHaveLength(2);
  });

  it('renders nothing without an URGENT notice', async () => {
    listMock.mockResolvedValue({ data: { data: [n('a', 'IMPORTANT'), n('b', 'NORMAL')] } });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    await waitFor(() => expect(listMock).toHaveBeenCalled());
    expect(screen.queryByTestId('notice-area')).not.toBeInTheDocument();
  });

  it('prefixes site-scoped notices with the site label, announcements get none', async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          n('a', 'URGENT'),
          n('b', 'URGENT', {
            kind: 'EVENT',
            type: 'ANNOUNCEMENT',
            title: { de: 'Wartung', en: 'Maintenance' },
          }),
        ],
      },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'en' });
    expect(
      await screen.findByText('ukm.de: No DSF admin is listed as a contact for your site.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Maintenance')).toBeInTheDocument();
  });

  it('dismisses by key and removes the banner', async () => {
    listMock.mockResolvedValue({ data: { data: [n('k:1', 'URGENT')] } });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    await screen.findByTestId('notice-item');
    listMock.mockResolvedValue({ data: { data: [] } });
    fireEvent.click(screen.getByRole('button', { name: /24 Stunden/ }));
    await waitFor(() => expect(dismissMock).toHaveBeenCalledWith('k:1', 'i1'));
    await waitFor(() => expect(screen.queryByTestId('notice-item')).not.toBeInTheDocument());
  });
});
