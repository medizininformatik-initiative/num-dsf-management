/**
 * PendingTotpResetRequestsCard.test.tsx – open four-eyes TOTP reset requests:
 * hidden without pending requests, shows target/requester/age, approve and
 * reject go through the step-up dialog, the requester can only cancel, and the
 * target and admins of the requester's site get a written reason instead.
 * Dependencies: PendingTotpResetRequestsCard, adminTotpResetRequests.api (mocked)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../test/renderWithProviders';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('../../../api/adminTotpResetRequests.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/adminTotpResetRequests.api')>()),
  adminTotpResetRequestsApi: api,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { PendingTotpResetRequestsCard } from '../PendingTotpResetRequestsCard';

const req = (over: Record<string, unknown>) => ({
  id: 'r',
  targetEmail: 'carol@imi-c.example.de',
  requestedBy: 'dave@imi-d.example.de',
  status: 'PENDING',
  decidedBy: null,
  decidedAt: null,
  comment: null,
  createdAt: new Date().toISOString(),
  ...over,
});

const ME = 'me@imi-a.example.de';

describe('PendingTotpResetRequestsCard', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
  });

  it('renders nothing without pending requests', async () => {
    api.list.mockResolvedValue([req({ status: 'APPROVED' })]);
    renderWithProviders(<PendingTotpResetRequestsCard meEmail={ME} />);
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(screen.queryByTestId('pending-totp-reset-requests')).toBeNull();
  });

  it('shows target and requester of a pending request', async () => {
    api.list.mockResolvedValue([req({})]);
    renderWithProviders(<PendingTotpResetRequestsCard meEmail={ME} />);
    const card = await screen.findByTestId('pending-totp-reset-requests');
    expect(within(card).getByText('For carol@imi-c.example.de')).toBeInTheDocument();
    expect(within(card).getByText(/dave@imi-d.example.de/)).toBeInTheDocument();
  });

  it('approves through the step-up dialog and rejects only with a reason', async () => {
    api.list.mockResolvedValue([req({ id: 'ok' })]);
    api.approve.mockResolvedValue({});
    api.reject.mockResolvedValue({});
    const user = userEvent.setup();
    renderWithProviders(<PendingTotpResetRequestsCard meEmail={ME} />);
    const card = await screen.findByTestId('pending-totp-reset-requests');

    await user.click(within(card).getByRole('button', { name: 'Approve' }));
    let dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText('000000'), {
      target: { value: '123456' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.approve).toHaveBeenCalledWith('ok', '123456'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(within(card).getByRole('button', { name: 'Reject' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText('000000'), {
      target: { value: '654321' },
    });
    expect(within(dialog).getByRole('button', { name: 'Reject' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'not ok' } });
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(api.reject).toHaveBeenCalledWith('ok', 'not ok', '654321'));
  });

  it('explains a confirmation refused because of the requester', async () => {
    api.list.mockResolvedValue([req({ id: 'gone' })]);
    api.approve.mockRejectedValue({
      response: { data: { error: { code: 'REQUESTER_NOT_ADMIN', message: 'raw' } } },
    });
    const user = userEvent.setup();
    renderWithProviders(<PendingTotpResetRequestsCard meEmail={ME} />);
    const card = await screen.findByTestId('pending-totp-reset-requests');
    await user.click(within(card).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText('000000'), {
      target: { value: '123456' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'The requester is locked or no longer an admin, so this request cannot be confirmed.',
      ),
    );
  });

  it('lets the requester only cancel and explains why', async () => {
    api.list.mockResolvedValue([req({ id: 'own', requestedBy: ME })]);
    api.cancel.mockResolvedValue({});
    const user = userEvent.setup();
    renderWithProviders(<PendingTotpResetRequestsCard meEmail={ME} />);
    const card = await screen.findByTestId('pending-totp-reset-requests');
    expect(within(card).getByText(/You requested this reset/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(within(card).queryByRole('button', { name: 'Reject' })).toBeNull();

    await user.click(within(card).getByRole('button', { name: 'Cancel request' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText('000000'), {
      target: { value: '111111' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('own', '111111'));
  });

  it('disables approval with the reason for the target and the requester site', async () => {
    api.list.mockResolvedValue([
      req({ id: 'target', targetEmail: ME, requestedBy: 'dave@imi-d.example.de' }),
      req({ id: 'site', requestedBy: 'zoe@imi-a.example.de' }),
    ]);
    renderWithProviders(<PendingTotpResetRequestsCard meEmail={ME} />);
    const card = await screen.findByTestId('pending-totp-reset-requests');
    const items = within(card).getAllByRole('listitem');
    expect(within(items[0]).getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(within(items[0]).getByText(/your own account/)).toBeInTheDocument();
    expect(within(items[1]).getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(within(items[1]).getByText(/different site than the requester/)).toBeInTheDocument();
  });
});
