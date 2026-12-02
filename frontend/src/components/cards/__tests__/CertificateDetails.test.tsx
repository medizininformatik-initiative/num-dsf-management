/**
 * CertificateDetails.test.tsx — validity start, subject DN and DNS names are shown; missing
 * fields are left out and an empty certificate renders nothing.
 */
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/renderWithProviders';
import { CertificateDetails } from '../CertificateDetails';

describe('CertificateDetails', () => {
  it('shows valid from, subject DN and the DNS names', () => {
    renderWithProviders(
      <CertificateDetails
        cert={{
          validFrom: '2025-03-04T00:00:00.000Z',
          subjectDn: 'C=DE,O=UKM,CN=dsf.ukm.de',
          sanDns: ['dsf.ukm.de', 'fhir.ukm.de'],
        }}
      />,
    );
    expect(screen.getByText('Valid from')).toBeInTheDocument();
    expect(screen.getByText(/2025/)).toBeInTheDocument();
    expect(screen.getByText('C=DE,O=UKM,CN=dsf.ukm.de')).toBeInTheDocument();
    expect(screen.getByText('dsf.ukm.de, fhir.ukm.de')).toBeInTheDocument();
  });

  it('leaves out fields the backend did not send', () => {
    renderWithProviders(<CertificateDetails cert={{ subjectDn: 'CN=a.de', sanDns: [] }} />);
    expect(screen.getByText('CN=a.de')).toBeInTheDocument();
    expect(screen.queryByText('Valid from')).not.toBeInTheDocument();
    expect(screen.queryByText('Alternative names (DNS)')).not.toBeInTheDocument();
  });

  it('renders nothing without any detail', () => {
    renderWithProviders(
      <CertificateDetails cert={{ validFrom: null, subjectDn: '', sanDns: [] }} />,
    );
    expect(screen.queryByTestId('certificate-details')).not.toBeInTheDocument();
  });
});
