/**
 * IpAddressListSection.test.tsx — the three IP list downloads (Excel, CSV, Apache) call
 * the API with their format, save a file with the right name, and disable together while busy.
 * Dependencies: vitest, testing-library, renderWithProviders; API and downloadBlob are stubbed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../test/renderWithProviders';

const downloadIpList = vi.hoisted(() => vi.fn());
const saveBlob = vi.hoisted(() => vi.fn());

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../api/entities.api', () => ({ api: () => ({ downloadIpList }) }));
vi.mock('../../../lib/downloadBlob', () => ({
  saveBlob,
  toBlob: (data: BlobPart) => new Blob([data]),
}));

import { IpAddressListSection } from '../IpAddressListSection';

describe('IpAddressListSection', () => {
  beforeEach(() => {
    downloadIpList.mockReset();
    saveBlob.mockReset();
    downloadIpList.mockResolvedValue({ data: 'x' });
  });

  it('downloads the Apache list and saves it as a .conf file', async () => {
    const user = userEvent.setup();
    renderWithProviders(<IpAddressListSection instanceId="i1" />);
    await user.click(screen.getByTestId('download-ip-apache-btn'));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    expect(downloadIpList).toHaveBeenCalledWith('apache');
    expect(saveBlob.mock.calls[0][1]).toMatch(/^dsf-allowed-networks-\d{4}-\d{2}-\d{2}\.conf$/);
  });

  it('still downloads Excel and CSV with their formats', async () => {
    const user = userEvent.setup();
    renderWithProviders(<IpAddressListSection instanceId="i1" />);
    await user.click(screen.getByTestId('download-ip-btn'));
    await waitFor(() => expect(downloadIpList).toHaveBeenCalledWith('xlsx'));
    await user.click(screen.getByTestId('download-ip-csv-btn'));
    await waitFor(() => expect(downloadIpList).toHaveBeenCalledWith('csv'));
  });

  it('disables all three buttons while a download is running', async () => {
    const user = userEvent.setup();
    downloadIpList.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<IpAddressListSection instanceId="i1" />);
    await user.click(screen.getByTestId('download-ip-apache-btn'));
    for (const id of ['download-ip-btn', 'download-ip-csv-btn', 'download-ip-apache-btn']) {
      expect(screen.getByTestId(id)).toBeDisabled();
    }
  });
});
