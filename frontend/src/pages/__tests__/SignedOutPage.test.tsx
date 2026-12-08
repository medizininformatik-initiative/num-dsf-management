/**
 * SignedOutPage.test.tsx – the sign-out page explains that the browser keeps the
 * selected certificate until it is closed and offers a full navigation to /.
 * Dependencies: SignedOutPage
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithProviders } from '../../test/renderWithProviders';
import { SignedOutPage } from '../SignedOutPage';

const original = window.location;
afterEach(() => {
  Object.defineProperty(window, 'location', { value: original, writable: true });
});

describe('SignedOutPage', () => {
  it('explains the certificate caching and signs in again via a full navigation to /', () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...original, assign }, writable: true });
    renderWithProviders(<SignedOutPage />, { route: '/signed-out' });

    expect(screen.getByRole('heading', { name: 'Signed out' })).toBeInTheDocument();
    expect(screen.getByText(/close the browser completely/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(assign).toHaveBeenCalledWith('/');
  });
});
