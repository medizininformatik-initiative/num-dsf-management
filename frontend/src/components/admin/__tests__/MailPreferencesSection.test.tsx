/**
 * MailPreferencesSection.test.tsx — the admin's e-mail notification switches.
 * The API and sonner are mocked; the real i18n runs. Covers the four switches
 * reflecting the loaded preferences, toggling calling set(), and a 409
 * LAST_RECIPIENT showing its message and returning the switch to checked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/renderWithProviders';
import { useAuthStore } from '../../../stores/auth.store';

const api = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('../../../api/meMailPreferences.api', () => ({ meMailPreferencesApi: api }));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { MailPreferencesSection } from '../MailPreferencesSection';

const ALL_ON = { NEW_REQUEST: true, REMINDER: true, FIRST_APPROVAL: true, RESULT: true };

beforeEach(() => {
  api.get.mockReset().mockResolvedValue(ALL_ON);
  api.set.mockReset().mockResolvedValue({ ...ALL_ON, RESULT: false });
  toast.success.mockReset();
  toast.error.mockReset();
  useAuthStore.setState({ isAuthenticated: true });
});

describe('MailPreferencesSection', () => {
  it('renders four checked switches from the API', async () => {
    renderWithProviders(<MailPreferencesSection />);
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes).toHaveLength(4);
    boxes.forEach((b) => expect(b).toBeChecked());
    expect(screen.getByLabelText('Result (approved/rejected)')).toBeInTheDocument();
  });

  it('calls set() when a switch is toggled', async () => {
    renderWithProviders(<MailPreferencesSection />);
    fireEvent.click(await screen.findByLabelText('Result (approved/rejected)'));
    await waitFor(() => expect(api.set).toHaveBeenCalledWith('RESULT', false));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved'));
  });

  it('shows the last-recipient message and keeps the switch checked on 409', async () => {
    api.set.mockRejectedValue({
      response: { status: 409, data: { error: { code: 'LAST_RECIPIENT', message: 'x' } } },
    });
    renderWithProviders(<MailPreferencesSection />);
    const box = await screen.findByLabelText('Result (approved/rejected)');
    fireEvent.click(box);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You are the last admin receiving this e-mail.',
    );
    await waitFor(() => expect(box).toBeChecked());
  });
});
