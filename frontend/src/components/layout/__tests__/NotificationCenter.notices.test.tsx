/**
 * NotificationCenter.notices.test.tsx – the login notices in the bell popover:
 * section above the history, badge count and tone, site prefix, opening does
 * not dismiss, closing an entry calls the dismiss mutation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../test/renderWithProviders';
import { useNotificationStore } from '../../../stores/notification.store';
import { useCanvasStore } from '../../../stores/canvas.store';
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

import { NotificationCenter } from '../NotificationCenter';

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
  useNotificationStore.getState().clear();
  useCanvasStore.setState({ activeInstanceId: 'i1' });
  dismissMock.mockResolvedValue({ data: { data: { ok: true } } });
});

describe('NotificationCenter notices', () => {
  it('counts notices plus unread in the badge and turns it red for IMPORTANT', async () => {
    useNotificationStore.getState().addNotification('Saved', 'success');
    listMock.mockResolvedValue({ data: { data: [n('a', 'IMPORTANT'), n('b', 'NORMAL')] } });
    renderWithProviders(<NotificationCenter />);
    const badge = screen.getByTestId('bell-badge');
    await waitFor(() => expect(badge).toHaveTextContent('3'));
    expect(badge.className).toContain('bg-error');
    expect(screen.getByRole('button', { name: 'Notifications, 3 open' })).toBeInTheDocument();
  });

  it('keeps the badge calm when only NORMAL notices are open', async () => {
    listMock.mockResolvedValue({ data: { data: [n('b', 'NORMAL')] } });
    renderWithProviders(<NotificationCenter />);
    const badge = await screen.findByTestId('bell-badge');
    expect(badge).toHaveTextContent('1');
    expect(badge.className).not.toContain('bg-error');
  });

  it('lists all notices in a section with the site prefix and does not dismiss on open', async () => {
    const user = userEvent.setup();
    listMock.mockResolvedValue({
      data: {
        data: [
          n('a', 'URGENT'),
          n('b', 'NORMAL', { kind: 'EVENT', type: 'ANNOUNCEMENT', title: { de: 'x', en: 'News' } }),
        ],
      },
    });
    renderWithProviders(<NotificationCenter />);
    await screen.findByTestId('bell-badge');
    await user.click(screen.getByRole('button', { name: /notifications/i }));
    const section = screen.getByRole('region', { name: 'Notices' });
    expect(within(section).getAllByTestId('notice-item')).toHaveLength(2);
    expect(
      within(section).getByText('ukm.de: No DSF admin is listed as a contact for your site.'),
    ).toBeInTheDocument();
    expect(within(section).getByText('News')).toBeInTheDocument();
    expect(within(section).queryByRole('alert')).not.toBeInTheDocument();
    expect(dismissMock).not.toHaveBeenCalled();
  });

  it('dismisses an entry from the popover by key', async () => {
    const user = userEvent.setup();
    listMock.mockResolvedValue({ data: { data: [n('k:1', 'IMPORTANT')] } });
    renderWithProviders(<NotificationCenter />);
    await screen.findByTestId('bell-badge');
    await user.click(screen.getByRole('button', { name: /notifications/i }));
    listMock.mockResolvedValue({ data: { data: [] } });
    await user.click(screen.getByRole('button', { name: 'Hide for 24 hours' }));
    await waitFor(() => expect(dismissMock).toHaveBeenCalledWith('k:1', 'i1'));
  });
});
