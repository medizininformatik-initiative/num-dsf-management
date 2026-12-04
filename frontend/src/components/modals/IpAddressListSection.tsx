/**
 * IpAddressListSection.tsx — visible section of the download dialog with the IP address
 * list of the whole network (firewall configuration), as Excel, CSV or Apache `Require ip` lines.
 * Dependencies: Button, entities API, lib/downloadBlob, i18n store, sonner.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../ui/Button';
import { api } from '../../api/entities.api';
import { saveBlob, toBlob } from '../../lib/downloadBlob';
import { useI18n } from '../../stores/i18n.store';

type IpListFormat = 'xlsx' | 'csv' | 'apache';

const MIME: Record<IpListFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv;charset=utf-8',
  apache: 'text/plain;charset=utf-8',
};

const FILE_PREFIX: Record<IpListFormat, string> = {
  xlsx: 'dsf-ip-address-list',
  csv: 'dsf-ip-address-list',
  apache: 'dsf-allowed-networks',
};

const FILE_EXT: Record<IpListFormat, string> = { xlsx: 'xlsx', csv: 'csv', apache: 'conf' };

export function IpAddressListSection({ instanceId }: { instanceId: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  async function download(format: IpListFormat) {
    setBusy(true);
    try {
      const res = await api(instanceId).downloadIpList(format);
      saveBlob(
        toBlob(res.data, MIME[format]),
        `${FILE_PREFIX[format]}-${new Date().toISOString().split('T')[0]}.${FILE_EXT[format]}`,
      );
      toast.success(t('downloadIpSuccess'));
    } catch {
      toast.error(t('downloadIpFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 rounded-control border border-[color:var(--border)] p-3">
      <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">
        {t('downloadModalIpTitle')}
      </h3>
      <p className="text-xs leading-relaxed text-[color:var(--text-muted)]">
        {t('downloadModalIpDesc')}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          variant="secondary"
          onClick={() => void download('xlsx')}
          disabled={busy}
          data-testid="download-ip-btn"
          className="w-full"
        >
          {busy ? t('downloadModalDownloading') : t('downloadModalDownloadIp')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => void download('csv')}
          disabled={busy}
          data-testid="download-ip-csv-btn"
          className="w-full"
        >
          {busy ? t('downloadModalDownloading') : t('downloadModalDownloadIpCsv')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => void download('apache')}
          disabled={busy}
          data-testid="download-ip-apache-btn"
          className="w-full"
        >
          {busy ? t('downloadModalDownloading') : t('downloadModalDownloadIpApache')}
        </Button>
      </div>
    </section>
  );
}
