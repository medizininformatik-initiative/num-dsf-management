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

  it('lists the non-zero admin counts', async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          n('ap', 'IMPORTANT', {
            type: 'ADMIN_PENDING',
            params: { approvals: 2, promotions: 1, certRequests: 0, total: 3 },
          }),
        ],
      },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    expect(
      await screen.findByText('Offene Admin-Aufgaben – Freigaben: 2, Admin-Anträge: 1.'),
    ).toBeInTheDocument();
  });

  it('distinguishes pending from unapproved certificates', async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          n('c1', 'IMPORTANT', { type: 'CERT_UNAPPROVED', params: { subject: 'CN=a' } }),
          n('c2', 'NORMAL', { type: 'CERT_UNAPPROVED', params: { subject: 'CN=b', pending: 1 } }),
        ],
      },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'en' });
    expect(
      await screen.findByText('The certificate CN=a is not approved yet.'),
    ).toBeInTheDocument();
    expect(screen.getByText('The certificate CN=b is waiting for approval.')).toBeInTheDocument();
  });

  it('uses subject-less texts for an empty certificate subject', async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          n('c1', 'IMPORTANT', { type: 'CERT_UNAPPROVED', params: { subject: '' } }),
          n('c2', 'NORMAL', { type: 'CERT_UNAPPROVED', params: { subject: '', pending: 1 } }),
        ],
      },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    expect(
      await screen.findByText('Ein Zertifikat deines Standorts ist noch nicht freigegeben.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Ein Zertifikat deines Standorts wartet auf die Freigabe.'),
    ).toBeInTheDocument();
  });

  it('renders only http(s) and in-app links', async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          n('l1', 'NORMAL', { link: 'javascript:alert(1)' }),
          n('l2', 'NORMAL', { link: 'https://example.de/x' }),
          n('l3', 'NORMAL', { link: '/app' }),
        ],
      },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'en' });
    const items = await screen.findAllByTestId('notice-item');
    expect(items[0].querySelector('a')).toBeNull();
    expect(items[1].querySelector('a')).toHaveAttribute('href', 'https://example.de/x');
    expect(items[2].querySelector('a')).toHaveAttribute('href', '/app');
  });

  it('covers the never-fetched and partner-name allow list texts', async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          n('a1', 'IMPORTANT', { type: 'ALLOWLIST_OUTDATED', params: { current: 3 } }),
          n('a2', 'IMPORTANT', {
            type: 'ALLOWLIST_OUTDATED',
            params: { current: 3, fetched: 2, hrp: ['UKM'], dms: ['UKB'], more: 2 },
          }),
        ],
      },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'en' });
    expect(
      await screen.findByText('You have never downloaded the allow list.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Your allow list is outdated, these changed: UKM, UKB +2 more.'),
    ).toBeInTheDocument();
  });

  it('renders external links as new-tab anchors and /app as a router link', async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          n('l1', 'NORMAL', { link: 'https://example.de/x' }),
          n('l2', 'NORMAL', { link: '/app' }),
        ],
      },
    });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'en' });
    const links = await screen.findAllByRole('link', { name: 'Open' });
    expect(links[0]).toHaveAttribute('href', 'https://example.de/x');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(links[1]).toHaveAttribute('href', '/app');
    expect(links[1]).not.toHaveAttribute('target');
  });

  it('renders nothing for an empty list', async () => {
    listMock.mockResolvedValue({ data: { data: [] } });
    renderWithProviders(<NoticeArea instanceId="i1" />, { lang: 'de' });
    await waitFor(() => expect(listMock).toHaveBeenCalled());
    expect(screen.queryByTestId('notice-area')).not.toBeInTheDocument();
  });
});
