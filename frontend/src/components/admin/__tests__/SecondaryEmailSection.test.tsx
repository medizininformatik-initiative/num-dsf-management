/**
 * SecondaryEmailSection.test.tsx — the admin's receive-only second e-mail address. The API and
 * sonner are mocked; the real i18n runs. Covers the empty state, the unconfirmed state with the
 * code field, adding through the step-up dialog, confirming a code (wrong code shows an error),
 * resending and removing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/renderWithProviders';
import { useAuthStore } from '../../../stores/auth.store';

const api = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), verify: vi.fn(), remove: vi.fn() }));
vi.mock('../../../api/meSecondaryEmail.api', () => ({ meSecondaryEmailApi: api }));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

vi.mock('../../../lib/authMode', () => ({ needsTotpStepUp: () => true }));

import { SecondaryEmailSection } from '../SecondaryEmailSection';

beforeEach(() => {
  api.get.mockReset().mockResolvedValue(null);
  api.set.mockReset().mockResolvedValue(undefined);
  api.verify.mockReset().mockResolvedValue(undefined);
  api.remove.mockReset().mockResolvedValue(undefined);
  toast.success.mockReset();
  toast.error.mockReset();
  useAuthStore.setState({ isAuthenticated: true });
});

describe('SecondaryEmailSection', () => {
  it('shows the empty state and the explanation', async () => {
    renderWithProviders(<SecondaryEmailSection />);
    expect(await screen.findByText('No second address')).toBeInTheDocument();
    expect(screen.getByText(/also go to this address/)).toBeInTheDocument();
    expect(screen.queryByText('Remove')).not.toBeInTheDocument();
  });

  it('adds an address through the step-up dialog', async () => {
    renderWithProviders(<SecondaryEmailSection />);
    fireEvent.click(await screen.findByText('Add address'));
    fireEvent.change(await screen.findByLabelText('E-mail address'), {
      target: { value: 'func@example.de' },
    });
    fireEvent.change(screen.getByLabelText('TOTP Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(api.set).toHaveBeenCalledWith('func@example.de', '123456'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Confirmation code sent'));
  });

  it('shows an unconfirmed address with a code field and confirms the code', async () => {
    api.get.mockResolvedValue({ secondaryEmail: 'func@example.de', verified: false });
    renderWithProviders(<SecondaryEmailSection />);
    expect(await screen.findByText('func@example.de')).toBeInTheDocument();
    expect(screen.getByText('unconfirmed')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Confirmation code from the e-mail'), {
      target: { value: '654321' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.verify).toHaveBeenCalledWith('654321'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Second address confirmed'));
  });

  it('shows an inline error for a wrong code', async () => {
    api.get.mockResolvedValue({ secondaryEmail: 'func@example.de', verified: false });
    api.verify.mockRejectedValue({
      response: { status: 400, data: { error: { code: 'CODE_INVALID', message: 'x' } } },
    });
    renderWithProviders(<SecondaryEmailSection />);
    fireEvent.change(await screen.findByLabelText('Confirmation code from the e-mail'), {
      target: { value: '000000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The code is not correct.');
  });

  it('resends the code with the current address prefilled', async () => {
    api.get.mockResolvedValue({ secondaryEmail: 'func@example.de', verified: false });
    renderWithProviders(<SecondaryEmailSection />);
    fireEvent.click(await screen.findByText('Send code again'));
    expect(await screen.findByLabelText('E-mail address')).toHaveValue('func@example.de');
    fireEvent.change(screen.getByLabelText('TOTP Code'), {
      target: { value: '111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(api.set).toHaveBeenCalledWith('func@example.de', '111111'));
  });

  it('shows the confirmed badge and removes the address after a step-up', async () => {
    api.get.mockResolvedValue({ secondaryEmail: 'func@example.de', verified: true });
    renderWithProviders(<SecondaryEmailSection />);
    expect(await screen.findByText('confirmed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.change(await screen.findByLabelText('TOTP Code'), { target: { value: '222222' } });
    const buttons = screen.getAllByRole('button', { name: 'Remove' });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('222222'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Second address removed'));
  });
});
