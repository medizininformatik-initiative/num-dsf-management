/**
 * PendingCertRequestsCard.test.tsx – open four-eyes certificate requests: a
 * confirmation refused because of the requester is explained in words.
 * Dependencies: PendingCertRequestsCard, adminCertificates.api (mocked)
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../test/renderWithProviders';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('../../../api/adminCertificates.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/adminCertificates.api')>()),
  adminCertRequestsApi: api,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../../../lib/authMode', () => ({ isCertMode: () => false, needsTotpStepUp: () => true }));

import { PendingCertRequestsCard } from '../PendingCertRequestsCard';

describe('PendingCertRequestsCard', () => {
  it('explains a confirmation refused because of the requester', async () => {
    api.list.mockResolvedValue([
      {
        id: 'r1',
        targetEmail: 'carol@imi-c.example.de',
        requestedBy: 'dave@imi-d.example.de',
        status: 'PENDING',
        label: null,
        subject: 'CN=Carol',
        validUntil: null,
        createdAt: new Date().toISOString(),
      },
    ]);
    api.approve.mockRejectedValue({
      response: { data: { error: { code: 'REQUESTER_NOT_ADMIN', message: 'raw' } } },
    });
    const user = userEvent.setup();
    renderWithProviders(<PendingCertRequestsCard meEmail="me@imi-a.example.de" />);
    const card = await screen.findByTestId('pending-cert-requests');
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
});
