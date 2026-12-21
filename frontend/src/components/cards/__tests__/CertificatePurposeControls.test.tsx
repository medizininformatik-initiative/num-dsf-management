/**
 * CertificatePurposeControls.test.tsx — the two per-certificate checkboxes ("Publish in allow
 * list", "Use for login"): they reflect the flags (a missing flag counts as set), save the one
 * that was toggled and toast success or the backend error.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithProviders } from '../../../test/renderWithProviders';

const mutate = vi.hoisted(() => vi.fn());
vi.mock('../../../hooks/useCertificates', () => ({
  useUpdateCertificatePurpose: () => ({ mutate, isPending: false }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { CertificatePurposeControls } from '../CertificatePurposeControls';

beforeEach(() => {
  mutate.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

describe('CertificatePurposeControls', () => {
  it('treats missing flags as set and shows the explanation', () => {
    renderWithProviders(<CertificatePurposeControls instanceId="i1" cert={{ id: 'c1' }} />);
    expect(screen.getByLabelText('Publish in allow list')).toBeChecked();
    expect(screen.getByLabelText('Use for login')).toBeChecked();
    expect(screen.getByText(/Changes apply after the next approval/)).toBeInTheDocument();
  });

  it('saves the toggled flag only and toasts success', () => {
    mutate.mockImplementation((_v, opts) => opts.onSuccess());
    renderWithProviders(
      <CertificatePurposeControls
        instanceId="i1"
        cert={{ id: 'c1', publishInAllowlist: true, useForLogin: false }}
      />,
    );
    expect(screen.getByLabelText('Use for login')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('Publish in allow list'));
    expect(mutate).toHaveBeenCalledWith(
      { certId: 'c1', patch: { publishInAllowlist: false } },
      expect.any(Object),
    );
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it('shows a login-only badge and disables publishing for a certificate that is not OV', () => {
    renderWithProviders(
      <CertificatePurposeControls
        instanceId="i1"
        cert={{ id: 'c1', publishInAllowlist: false, allowListIneligibleReason: 'NOT_OV' }}
      />,
    );
    expect(screen.getByTestId('cert-ineligible-c1')).toHaveTextContent(
      'Not an OV certificate – login only, not in the allow list',
    );
    const publish = screen.getByLabelText('Publish in allow list');
    expect(publish).toBeDisabled();
    expect(publish).toHaveAttribute('title', expect.stringContaining('Only OV certificates'));
    expect(screen.getByLabelText('Use for login')).toBeEnabled();
  });

  it('shows the personal-certificate badge', () => {
    renderWithProviders(
      <CertificatePurposeControls
        instanceId="i1"
        cert={{ id: 'c1', publishInAllowlist: false, allowListIneligibleReason: 'PERSONAL' }}
      />,
    );
    expect(screen.getByTestId('cert-ineligible-c1')).toHaveTextContent(
      'Personal certificate – login only, not in the allow list',
    );
    expect(screen.getByLabelText('Publish in allow list')).toBeDisabled();
  });

  it('warns informatively about a published ineligible certificate and still allows switching it off', () => {
    renderWithProviders(
      <CertificatePurposeControls
        instanceId="i1"
        cert={{
          id: 'c1',
          publishInAllowlist: true,
          allowListIneligibleReason: 'NOT_OV',
          publishedInApprovedAllowList: true,
        }}
      />,
    );
    expect(screen.getByTestId('cert-ineligible-c1')).toHaveTextContent(
      'It stays published until it expires. Please use an OV server certificate when you renew it.',
    );
    const publish = screen.getByLabelText('Publish in allow list');
    expect(publish).toBeEnabled();
    fireEvent.click(publish);
    expect(mutate).toHaveBeenCalledWith(
      { certId: 'c1', patch: { publishInAllowlist: false } },
      expect.any(Object),
    );
  });

  it('says it will be refused for a published ineligible certificate that was never approved', () => {
    renderWithProviders(
      <CertificatePurposeControls
        instanceId="i1"
        cert={{
          id: 'c1',
          publishInAllowlist: true,
          allowListIneligibleReason: 'NOT_OV',
          publishedInApprovedAllowList: false,
        }}
      />,
    );
    const note = screen.getByTestId('cert-ineligible-c1');
    expect(note).toHaveTextContent('login only, not in the allow list');
    expect(note).toHaveTextContent('will not be accepted');
    expect(note).not.toHaveTextContent('stays published');
  });

  it('lets an unpublished certificate that the last approval publishes be switched back on', () => {
    renderWithProviders(
      <CertificatePurposeControls
        instanceId="i1"
        cert={{
          id: 'c1',
          publishInAllowlist: false,
          allowListIneligibleReason: 'NOT_OV',
          publishedInApprovedAllowList: true,
        }}
      />,
    );
    const publish = screen.getByLabelText('Publish in allow list');
    expect(publish).toBeEnabled();
    fireEvent.click(publish);
    expect(mutate).toHaveBeenCalledWith(
      { certId: 'c1', patch: { publishInAllowlist: true } },
      expect.any(Object),
    );
  });

  it('explains a disabled toggle with visible text that the checkbox points to', () => {
    renderWithProviders(
      <CertificatePurposeControls
        instanceId="i1"
        cert={{ id: 'c1', publishInAllowlist: false, allowListIneligibleReason: 'NOT_OV' }}
      />,
    );
    const note = screen.getByTestId('cert-ineligible-c1');
    expect(note).toHaveTextContent('Only OV certificates');
    expect(
      screen.getByLabelText('Publish in allow list').getAttribute('aria-describedby'),
    ).toContain(note.id);
  });

  it('toasts a translated message for a refused purpose change', () => {
    mutate.mockImplementation((_v, opts) =>
      opts.onError({
        response: {
          data: {
            error: { code: 'CERT_NOT_OV', message: 'raw', details: { subject: 'dsf.example.de' } },
          },
        },
      }),
    );
    renderWithProviders(<CertificatePurposeControls instanceId="i1" cert={{ id: 'c1' }} />);
    fireEvent.click(screen.getByLabelText('Publish in allow list'));
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('dsf.example.de is not an OV'),
    );
  });

  it('shows nothing extra for an eligible certificate', () => {
    renderWithProviders(
      <CertificatePurposeControls
        instanceId="i1"
        cert={{ id: 'c1', allowListIneligibleReason: null }}
      />,
    );
    expect(screen.queryByTestId('cert-ineligible-c1')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Publish in allow list')).toBeEnabled();
  });

  it('toasts the error of a failed save', () => {
    mutate.mockImplementation((_v, opts) =>
      opts.onError({ response: { data: { error: { message: 'Nope' } } } }),
    );
    renderWithProviders(<CertificatePurposeControls instanceId="i1" cert={{ id: 'c1' }} />);
    fireEvent.click(screen.getByLabelText('Use for login'));
    expect(toast.error).toHaveBeenCalledWith('Nope');
  });
});
