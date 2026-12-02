/**
 * CertificatePossession.test.tsx — status line ("confirmed on <date>" / "not confirmed"), the
 * "Confirm now" button, success toast, and the how-to guide plus error toast when the browser
 * presented no (or another) client certificate.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithProviders } from '../../../test/renderWithProviders';

const mutate = vi.hoisted(() => vi.fn());
vi.mock('../../../hooks/useCertificates', () => ({
  useVerifyCertificatePossession: () => ({ mutate, isPending: false }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { CertificatePossession } from '../CertificatePossession';

const apiError = (code: string) => ({ response: { data: { error: { code, message: code } } } });

beforeEach(() => {
  mutate.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

describe('CertificatePossession', () => {
  it('shows the confirmation date and no button when possession is proven', () => {
    renderWithProviders(
      <CertificatePossession
        instanceId="i1"
        cert={{ id: 'c1', possessionVerifiedAt: '2026-03-04T10:00:00.000Z' }}
      />,
    );
    expect(screen.getByText(/Key possession confirmed on .*2026/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm now' })).not.toBeInTheDocument();
  });

  it('confirms on click and toasts success', () => {
    mutate.mockImplementation((_id, opts) => opts.onSuccess());
    renderWithProviders(<CertificatePossession instanceId="i1" cert={{ id: 'c1' }} />);
    expect(screen.getByText('Key possession not confirmed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm now' }));
    expect(mutate).toHaveBeenCalledWith('c1', expect.any(Object));
    expect(toast.success).toHaveBeenCalledWith('Key possession confirmed.');
  });

  it('shows the import guide and an error toast without a client certificate', () => {
    mutate.mockImplementation((_id, opts) => opts.onError(apiError('NO_CLIENT_CERTIFICATE')));
    renderWithProviders(<CertificatePossession instanceId="i1" cert={{ id: 'c1' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm now' }));
    expect(toast.error).toHaveBeenCalledWith('Your browser did not present a client certificate.');
    expect(screen.getByText('How to confirm key possession')).toBeInTheDocument();
    expect(screen.getByText(/\.p12 \/ \.pfx/)).toBeInTheDocument();
  });

  it('names a mismatch and shows the guide', () => {
    mutate.mockImplementation((_id, opts) => opts.onError(apiError('CLIENT_CERTIFICATE_MISMATCH')));
    renderWithProviders(<CertificatePossession instanceId="i1" cert={{ id: 'c1' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm now' }));
    expect(toast.error).toHaveBeenCalledWith('Your browser presented a different certificate.');
    expect(screen.getByText('How to confirm key possession')).toBeInTheDocument();
  });

  it('falls back to the generic message for other errors, without the guide', () => {
    mutate.mockImplementation((_id, opts) => opts.onError(new Error('boom')));
    renderWithProviders(<CertificatePossession instanceId="i1" cert={{ id: 'c1' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm now' }));
    expect(toast.error).toHaveBeenCalledWith('Action failed');
    expect(screen.queryByText('How to confirm key possession')).not.toBeInTheDocument();
  });
});
