/**
 * VerifyContactPage.test.tsx — the public confirmation page: nothing is sent until the
 * button is pressed, success names the organization, and an invalid, expired or missing
 * token asks the site to resend the mail. The api is mocked.
 * Dependencies: VerifyContactPage, contactVerification.api (mocked)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../test/renderWithProviders';

const confirmMock = vi.hoisted(() => vi.fn());
vi.mock('../../api/contactVerification.api', () => ({
  contactVerificationApi: { confirm: confirmMock },
}));

import { VerifyContactPage } from '../VerifyContactPage';

const press = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm e-mail address' }));

describe('VerifyContactPage', () => {
  beforeEach(() => {
    confirmMock.mockReset();
  });

  it('confirms only on the button press and names the organization', async () => {
    confirmMock.mockResolvedValue({ data: { data: { organizationName: 'Org One' } } });
    renderWithProviders(<VerifyContactPage />, { route: '/verify-contact?token=tok123' });
    expect(confirmMock).not.toHaveBeenCalled();
    press();
    await waitFor(() => expect(confirmMock).toHaveBeenCalledWith('tok123'));
    expect(await screen.findByText(/confirmed for Org One/)).toBeInTheDocument();
  });

  it('shows the resend hint for an expired or invalid link', async () => {
    confirmMock.mockRejectedValue({
      response: { status: 400, data: { error: { code: 'TOKEN_INVALID_OR_EXPIRED' } } },
    });
    renderWithProviders(<VerifyContactPage />, { route: '/verify-contact?token=tok123' });
    press();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Resend verification/);
  });

  it('keeps the button for a transport failure so the visitor can retry', async () => {
    confirmMock.mockRejectedValue(new Error('Network Error'));
    renderWithProviders(<VerifyContactPage />, { route: '/verify-contact?token=tok123' });
    press();
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be confirmed/);
    expect(screen.getByRole('button', { name: 'Confirm e-mail address' })).toBeEnabled();
  });

  it('shows the invalid-link message without a token and has no button', () => {
    renderWithProviders(<VerifyContactPage />, { route: '/verify-contact' });
    expect(screen.getByRole('alert')).toHaveTextContent(/invalid or has expired/);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
