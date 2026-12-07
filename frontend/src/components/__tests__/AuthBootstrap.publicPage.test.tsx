/**
 * AuthBootstrap.publicPage.test.tsx — the public /verify-contact page renders at once:
 * no session restore (refresh) and no certificate login are attempted for it.
 * Dependencies: AuthBootstrap, authApi (mocked)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../test/renderWithProviders';
import { useAuthStore } from '../../stores/auth.store';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('../../api/auth.api', () => ({ authApi: { refresh } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));
vi.mock('jwt-decode', () => ({ jwtDecode: () => ({}) }));

import { AuthBootstrap } from '../AuthBootstrap';

describe('AuthBootstrap on a public page', () => {
  beforeEach(() => {
    refresh.mockReset();
    useAuthStore.getState().clearAuth();
    window.history.pushState({}, '', '/verify-contact?token=x');
  });
  afterEach(() => window.history.pushState({}, '', '/'));

  it('shows the page without restoring a session', () => {
    renderWithProviders(
      <AuthBootstrap>
        <div data-testid="page" />
      </AuthBootstrap>,
    );
    expect(screen.getByTestId('page')).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });
});
