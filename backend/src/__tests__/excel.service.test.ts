/**
 * excel.service.test.ts – Tests for generateIpAddressListExcel.
 * The shape test reads whatever the test DB holds (no seed) and asserts the
 * output is a non-empty Buffer whose first two bytes are the XLSX/zip magic
 * number "PK" (0x50 0x4B), proving a real workbook was serialized.
 * The approval-gate test seeds an APPROVED+active org and a PENDING org and
 * asserts only the approved org's IP is exported.
 * portalIpRows tests cover the portal's own IPs (PORTAL_IP_ADDRESSES) that lead every format.
 * Dependencies: excel.service, ip-list-apache.service, db/connection, exceljs
 */
import ExcelJS from 'exceljs';
import { logger } from '../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import {
  generateIpAddressListCsv,
  generateIpAddressListExcel,
  portalIpRows,
} from '../services/excel.service';
import {
  generateIpAddressListApache,
  renderApacheIpList,
} from '../services/ip-list-apache.service';

describe('excel.service – generateIpAddressListExcel', () => {
  it('returns a non-empty Buffer that begins with the XLSX/zip magic bytes (PK)', async () => {
    const buf = await generateIpAddressListExcel();
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.length).toBeGreaterThan(0);
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
  });
});

describe('excel.service – generateIpAddressListExcel approval/active gate', () => {
  const userId = uuidv4();
  const approvedInstance = uuidv4();
  const pendingInstance = uuidv4();
  const approvedOrg = `excel-approved-${uuidv4().slice(0, 8)}.example.de`;
  const pendingOrg = `excel-pending-${uuidv4().slice(0, 8)}.example.de`;
  const approvedEp = `ep-approved-${uuidv4().slice(0, 8)}.example.de`;
  const pendingEp = `ep-pending-${uuidv4().slice(0, 8)}.example.de`;
  const approvedIp = '10.77.0.1';
  const pendingIp = '10.88.0.1';

  beforeAll(async () => {
    await db('users').insert({ id: userId, email: `${userId}@x.de`, created_at: new Date() });
    for (const [instanceId, orgId, status] of [
      [approvedInstance, approvedOrg, 'APPROVED'],
      [pendingInstance, pendingOrg, 'PENDING'],
    ] as const) {
      await db('instances').insert({
        id: instanceId,
        user_id: userId,
        label: 'excel',
        created_at: new Date(),
      });
      await db('organizations').insert({
        identifier: orgId,
        instance_id: instanceId,
        name: orgId,
        active: true,
        email: 'org@example.de',
        created_at: new Date(),
        updated_at: new Date(),
      });
      await db('approval_requests').insert({
        id: uuidv4(),
        instance_id: instanceId,
        status,
        submitted_at: new Date(),
        created_at: new Date(),
        snapshot_json: JSON.stringify({}),
      });
    }
    for (const [orgId, epId, ip] of [
      [approvedOrg, approvedEp, approvedIp],
      [pendingOrg, pendingEp, pendingIp],
    ] as const) {
      await db('endpoints').insert({
        identifier: epId,
        organization_id: orgId,
        name: epId,
        address: `https://${epId}/fhir`,
        created_at: new Date(),
        updated_at: new Date(),
      });
      await db('endpoint_ips').insert({
        id: uuidv4(),
        endpoint_id: epId,
        ip,
        is_fhir: 1,
        is_bpe: 0,
      });
    }
  });

  afterAll(async () => {
    await db('endpoint_ips').whereIn('endpoint_id', [approvedEp, pendingEp]).del();
    await db('endpoints').whereIn('identifier', [approvedEp, pendingEp]).del();
    await db('approval_requests').whereIn('instance_id', [approvedInstance, pendingInstance]).del();
    await db('organizations').whereIn('identifier', [approvedOrg, pendingOrg]).del();
    await db('instances').whereIn('id', [approvedInstance, pendingInstance]).del();
    await db('users').where({ id: userId }).del();
  });

  it('includes the approved+active org IP and excludes the pending org IP', async () => {
    const buf = await generateIpAddressListExcel();
    const wb = new ExcelJS.Workbook();
    // ExcelJS .d.ts types load() as the legacy global Buffer; modern
    // @types/node typed Buffer.from output trips strict generics. Cast to
    // the declared parameter type — the runtime accepts the Node Buffer.
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('IP Address List')!;
    // Column keys are not preserved across load(); the IP Address column is
    // the 5th defined column (E) in the service's column order.
    const ips: string[] = [];
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return; // header
      ips.push(String(row.getCell(5).value));
    });
    expect(ips).toContain(approvedIp);
    expect(ips).not.toContain(pendingIp);
  });
});

describe('excel.service – portal IP rows', () => {
  const portalUrl = 'https://dsf-management.imi.uni-muenster.de';
  const savedIps = process.env.PORTAL_IP_ADDRESSES;
  const savedUrl = process.env.FRONTEND_URL;

  afterEach(() => {
    if (savedIps === undefined) delete process.env.PORTAL_IP_ADDRESSES;
    else process.env.PORTAL_IP_ADDRESSES = savedIps;
    if (savedUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = savedUrl;
  });

  const row = (ip: string, host = 'dsf-management.imi.uni-muenster.de', url = portalUrl) => ({
    orgIdentifier: 'DSF Management Portal',
    orgName: 'DSF Management Portal',
    endpointIdentifier: host,
    endpointAddress: url,
    ip,
    isFhir: true,
    isBpe: false,
  });

  it('keeps valid IPs, skips blanks and invalid entries, tolerates spaces', () => {
    expect(
      portalIpRows({
        PORTAL_IP_ADDRESSES: ' 128.176.232.147 , ,2001:db8::1,not-an-ip',
        FRONTEND_URL: portalUrl,
      }),
    ).toEqual([row('128.176.232.147'), row('2001:db8::1')]);
  });

  it('returns no rows when unset or empty', () => {
    expect(portalIpRows({ FRONTEND_URL: portalUrl })).toEqual([]);
    expect(portalIpRows({ PORTAL_IP_ADDRESSES: '', FRONTEND_URL: portalUrl })).toEqual([]);
  });

  it('leaves endpoint columns empty when FRONTEND_URL is unset or unparsable', () => {
    expect(portalIpRows({ PORTAL_IP_ADDRESSES: '10.0.0.1' })).toEqual([row('10.0.0.1', '', '')]);
    expect(portalIpRows({ PORTAL_IP_ADDRESSES: '10.0.0.1', FRONTEND_URL: 'nope' })).toEqual([
      row('10.0.0.1', '', ''),
    ]);
  });

  it('puts the portal rows first in the Excel sheet', async () => {
    process.env.PORTAL_IP_ADDRESSES = '128.176.232.147,2001:db8::1';
    process.env.FRONTEND_URL = portalUrl;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await generateIpAddressListExcel()) as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const sheet = wb.getWorksheet('IP Address List')!;
    expect(String(sheet.getRow(2).getCell(5).value)).toBe('128.176.232.147');
    expect(String(sheet.getRow(3).getCell(5).value)).toBe('2001:db8::1');
    expect(String(sheet.getRow(2).getCell(1).value)).toBe('DSF Management Portal');
  });

  it('puts the portal IP into the CSV', async () => {
    process.env.PORTAL_IP_ADDRESSES = '128.176.232.147';
    process.env.FRONTEND_URL = portalUrl;
    const lines = (await generateIpAddressListCsv()).toString('utf8').split(/\r?\n/);
    expect(lines[1]).toContain('DSF Management Portal');
    expect(lines[1]).toContain('128.176.232.147');
  });

  it('puts the portal IP into the Apache output with the portal comment line', async () => {
    process.env.PORTAL_IP_ADDRESSES = '128.176.232.147';
    process.env.FRONTEND_URL = portalUrl;
    const out = (await generateIpAddressListApache()).toString('utf8');
    expect(out).toContain('# DSF Management Portal (DSF Management Portal)');
    expect(out).toContain('Require ip 128.176.232.147');
  });

  it('dedupes entries and rejects zone ids', () => {
    expect(
      portalIpRows({
        PORTAL_IP_ADDRESSES: '1.1.1.1, 1.1.1.1,fe80::1%eth0,2.2.2.2',
        FRONTEND_URL: portalUrl,
      }).map((r) => r.ip),
    ).toEqual(['1.1.1.1', '2.2.2.2']);
  });

  it('warns once per invalid count, without naming any value', () => {
    const spy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const env = { PORTAL_IP_ADDRESSES: '9.9.9.9,secret-a,secret-b,secret-c,secret-d' };
    portalIpRows(env);
    portalIpRows(env);
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).toContain('4');
    expect(logged).not.toMatch(/secret|9\.9\.9\.9/);
    spy.mockRestore();
  });

  it('keeps the portal block ahead of sites that sort before its name (Apache)', () => {
    const out = renderApacheIpList(
      [
        { orgIdentifier: 'charite.de', orgName: 'Charité', ip: '10.1.1.1' },
        {
          orgIdentifier: 'DSF Management Portal',
          orgName: 'DSF Management Portal',
          ip: '10.2.2.2',
        },
      ],
      new Date(),
    );
    expect(out.indexOf('# DSF Management Portal')).toBeGreaterThan(-1);
    expect(out.indexOf('# DSF Management Portal')).toBeLessThan(out.indexOf('# Charité'));
  });
});
