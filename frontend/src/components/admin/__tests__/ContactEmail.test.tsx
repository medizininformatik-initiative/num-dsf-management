/**
 * ContactEmail.test.tsx — the contact e-mail in the approval review: a mailto:
 * link plus a copy button (clipboard write, success and failure toasts).
 * sonner is mocked; the real i18n runs.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/renderWithProviders';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { ContactEmail } from '../ContactEmail';

describe('ContactEmail', () => {
  it('links the address with mailto:', () => {
    renderWithProviders(<ContactEmail email="admin@ukm.de" />);
    expect(screen.getByRole('link', { name: 'admin@ukm.de' })).toHaveAttribute(
      'href',
      'mailto:admin@ukm.de',
    );
  });

  it('copies the address and confirms with a toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderWithProviders(<ContactEmail email="admin@ukm.de" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy e-mail address' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('admin@ukm.de'));
    expect(toast.success).toHaveBeenCalledWith('E-mail address copied');
  });

  it('shows an error toast when the clipboard refuses', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderWithProviders(<ContactEmail email="admin@ukm.de" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy e-mail address' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not copy to the clipboard'),
    );
  });

  it('renders nothing without an address', () => {
    const { container } = renderWithProviders(<ContactEmail email="" />);
    expect(container).toBeEmptyDOMElement();
  });
});
