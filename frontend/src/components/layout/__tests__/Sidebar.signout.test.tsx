/**
 * Sidebar.signout.test.tsx – sign-out lands on /login in OTP mode and on the
 * public /signed-out page in certificate mode (where /login would bounce to /
 * and log the same certificate straight back in).
 * Dependencies: Sidebar, authApi (mocked), react-router-dom useNavigate (mocked)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../test/renderWithProviders';
import { useAuthStore } from '../../../stores/auth.store';

const navigate = vi.hoisted(() => vi.fn());
const logout = vi.hoisted(() => vi.fn());

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));
vi.mock('../../../api/auth.api', () => ({ authApi: { logout } }));
vi.mock('../../../hooks/useInstance', () => ({
  useInstances: () => ({ data: [{ id: 'i1', label: 'alpha.example.de' }], isLoading: false }),
}));
vi.mock('../../../hooks/useMe', () => ({
  useMe: () => ({ data: { email: 'op@imi-test.example.de', isAdmin: false }, isLoading: false }),
}));
vi.mock('../../../hooks/useAdmin', () => ({ usePendingCounts: () => ({ data: undefined }) }));

import { Sidebar } from '../Sidebar';

beforeEach(() => {
  navigate.mockReset();
  logout.mockReset();
  logout.mockResolvedValue(undefined);
  useAuthStore.getState().setTokens('tok', { id: 'u1', email: 'op@imi-test.example.de' });
});
afterEach(() => vi.unstubAllEnvs());

describe('Sidebar sign-out', () => {
  it('navigates to /login in OTP mode', async () => {
    renderWithProviders(<Sidebar />, { route: '/app' });
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/login', { replace: true }));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('navigates to /signed-out in certificate mode', async () => {
    vi.stubEnv('VITE_AUTH_MODE', 'cert');
    renderWithProviders(<Sidebar />, { route: '/app' });
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/signed-out', { replace: true }));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });
});
