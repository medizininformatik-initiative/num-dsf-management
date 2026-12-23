/**
 * login-certificate-removal.test.ts – A login certificate an admin removed stays
 * removed: no request submitted before (or in the same second as) the removal,
 * and no re-sync after an incident block lift, brings it back. The site switching
 * login on again and submitting afterwards, or an admin enabling it, does. Deleting
 * the certificate, an incident removing the logins and an onboarding re-import that
 * replaces the login count as removals too; enable() sees a removal that runs in
 * parallel.
 * Dependencies: db, org-login-certificates.service, login-certificate-sync,
 *               certificate.service, onboarding.service, incidents, incident-suspension,
 *               incident-block-lifts,
 *               approval.service, notification.service (mocked), helpers/allowListSites,
 *               helpers/admins
 */
import { v4 as uuidv4 } from 'uuid';

jest.mock('../services/notification.service', () => ({
  ...jest.requireActual('../services/notification.service'),
  sendOrgLoginCertificateChangedEmail: jest.fn().mockResolvedValue(undefined),
}));

import { db } from '../db/connection';
import { approveRequest } from '../services/approval.service';
import {
  enable,
  remove,
  removeAllForOrganization,
} from '../services/org-login-certificates.service';
import { deleteCertificate } from '../services/certificate.service';
import { importSites, onboardingRowSchema } from '../services/onboarding.service';
import { syncLoginCertificatesFromApproval } from '../services/login-certificate-sync.service';
import { sha512FingerprintFromPem } from '../lib/certFingerprint';
import * as incidents from '../services/incidents.service';
import { suspendIncident } from '../services/incident-suspension.service';
import { confirmLift, requestLift } from '../services/incident-block-lifts.service';
import { makeCertPem } from './helpers/allowListSites';
import { removeAdmins, seedAdmins, type TestAdmin } from './helpers/admins';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const actor = `remover-${sfx}@imi-test.example.de`;
const ip = '127.0.0.1';
const adminOne = `a-${sfx}@site-one.example.de`;
const adminTwo = `b-${sfx}@site-two.example.de`;
let admins: TestAdmin[] = [];
const incidentIds: string[] = [];

beforeAll(async () => {
  admins = Object.values(await seedAdmins({ one: adminOne, two: adminTwo }));
});

afterAll(async () => {
  for (const table of [
    'certificate_block_lifts',
    'certificate_block_lift_requests',
    'incident_events',
    'blocked_certificate_thumbprints',
  ]) {
    await db(table).whereIn('incident_id', incidentIds).del();
  }
  await db('incidents').whereIn('id', incidentIds).del();
  await removeAdmins(admins);
});

interface Site {
  instanceId: string;
  org: string;
  certId: string;
  fp: string;
}

async function makeSite(label: string, linked = true): Promise<Site> {
  const userId = uuidv4();
  const instanceId = uuidv4();
  const org = `rem-${label}-${sfx}.example.de`;
  const email = `rem-${label}-${sfx}@example.de`;
  const pem = makeCertPem(`dsf.${org}`);
  const fp = sha512FingerprintFromPem(pem);
  const certId = uuidv4();
  await db('users').insert({ id: userId, email, totp_enabled: true, created_at: new Date() });
  await db('instances').insert({
    id: instanceId,
    user_id: userId,
    label: org,
    created_at: new Date(),
  });
  await db('organizations').insert({
    identifier: org,
    instance_id: instanceId,
    name: org,
    email,
    active: true,
    client_cert_fingerprint: fp,
    created_at: new Date(),
    updated_at: new Date(),
  });
  await db('certificates').insert({
    id: certId,
    organization_id: org,
    pem,
    subject: 'CN=test',
    thumbprint: uuidv4().replace(/-/g, ''),
    valid_until: new Date('2035-01-01'),
    created_at: new Date(),
    uploaded_by: email,
    uploaded_by_admin: 0,
  });
  await db('org_login_certificates').insert({
    fingerprint: fp,
    organization_id: org,
    certificate_id: linked ? certId : null,
    source: 'APPROVAL',
    created_at: new Date(),
  });
  return { instanceId, org, certId, fp };
}

/** A request whose snapshot marks the site's thumbprint for login. */
async function request(
  site: Site,
  submittedAt: Date | null,
  status: 'PENDING' | 'APPROVED' = 'APPROVED',
  createdAt = new Date(),
): Promise<string> {
  const id = uuidv4();
  await db('approval_requests').insert({
    id,
    instance_id: site.instanceId,
    status,
    created_at: createdAt,
    submitted_at: submittedAt,
    snapshot_json: JSON.stringify({
      allowList: {
        version: 1,
        active: true,
        member: { identifier: site.org, thumbprints: [site.fp] },
        loginThumbprints: [site.fp],
      },
    }),
  });
  return id;
}

const entry = (fp: string) => db('org_login_certificates').where({ fingerprint: fp }).first();
const flag = async (certId: string) =>
  Number((await db('certificates').where({ id: certId }).first()).use_for_login);
const removal = (site: { org: string; fp: string }) =>
  db('org_login_certificate_removals')
    .where({ organization_id: site.org, fingerprint: site.fp })
    .first();
const past = () => new Date(Date.now() - 60_000);
const later = () => new Date(Date.now() + 5_000);

describe('removing a login certificate', () => {
  it('records the removal, clears the mirror column and switches the login flag off', async () => {
    const site = await makeSite('a');

    await remove(site.org, site.fp, actor, ip);

    expect(await entry(site.fp)).toBeUndefined();
    expect(await flag(site.certId)).toBe(0);
    expect(await removal(site)).toMatchObject({ removed_by: actor });
    const org = await db('organizations').where({ identifier: site.org }).first();
    expect(org.client_cert_fingerprint).toBeNull();
  });

  it('switches the flag off for a certificate the entry was not linked to', async () => {
    const site = await makeSite('b', false);

    await remove(site.org, site.fp, actor, ip);

    expect(await flag(site.certId)).toBe(0);
  });

  it('leaves no record when there is no such entry', async () => {
    const site = await makeSite('c');
    await db('org_login_certificates').where({ fingerprint: site.fp }).del();

    await expect(remove(site.org, site.fp, actor, ip)).rejects.toThrow(
      'LOGIN_CERTIFICATE_NOT_FOUND',
    );

    expect(await removal(site)).toBeUndefined();
    expect(await flag(site.certId)).toBe(1);
  });
});

describe('approval after a removal', () => {
  it('does not enable it when an older pending request is approved', async () => {
    const site = await makeSite('d');
    const id = await request(site, past(), 'PENDING');
    await remove(site.org, site.fp, actor, ip);

    await approveRequest(id, adminOne, ip);
    await approveRequest(id, adminTwo, ip);

    expect((await db('approval_requests').where({ id }).first()).status).toBe('APPROVED');
    expect(await entry(site.fp)).toBeUndefined();
  });

  it('does not enable it for a request submitted in the same second (rounded up)', async () => {
    const site = await makeSite('e');
    await remove(site.org, site.fp, actor, ip);
    const second = Math.floor(new Date((await removal(site)).removed_at).getTime() / 1000);

    const id = await request(site, new Date((second + 1) * 1000));
    expect((await syncLoginCertificatesFromApproval(id)).added).toEqual([]);
  });

  it('falls back to created_at when the request has no submission time', async () => {
    const site = await makeSite('f');
    const id = await request(site, null, 'APPROVED', past());
    await remove(site.org, site.fp, actor, ip);

    expect((await syncLoginCertificatesFromApproval(id)).added).toEqual([]);
  });

  it('enables it again for a request submitted after the removal', async () => {
    const site = await makeSite('g');
    await remove(site.org, site.fp, actor, ip);
    await db('certificates').where({ id: site.certId }).update({ use_for_login: 1 });

    const id = await request(site, later(), 'PENDING');
    await approveRequest(id, adminOne, ip);
    await approveRequest(id, adminTwo, ip);

    expect(await entry(site.fp)).toMatchObject({ organization_id: site.org, source: 'APPROVAL' });
  });
});

describe('enabling after a removal', () => {
  it('needs the login flag on again and deletes the removal record', async () => {
    const site = await makeSite('h');
    await remove(site.org, site.fp, actor, ip);
    await expect(enable(site.org, site.certId, actor, ip)).rejects.toThrow('NOT_FOR_LOGIN');

    await db('certificates').where({ id: site.certId }).update({ use_for_login: 1 });
    await enable(site.org, site.certId, actor, ip);

    expect(await entry(site.fp)).toMatchObject({ source: 'ADMIN' });
    expect(await removal(site)).toBeUndefined();
  });
});

/** Approve a pending request with two admins of different sites. */
async function approveBoth(id: string): Promise<void> {
  await approveRequest(id, adminOne, ip);
  await approveRequest(id, adminTwo, ip);
}

describe('other ways a login is removed', () => {
  it('records it when the certificate is deleted', async () => {
    const site = await makeSite('del');
    const id = await request(site, past(), 'PENDING');

    await deleteCertificate(site.instanceId, site.certId, actor, ip);
    await approveBoth(id);

    expect(await removal(site)).toMatchObject({ removed_by: actor });
    expect(await entry(site.fp)).toBeUndefined();
  });

  it('records it when an incident removes the logins without blocking them', async () => {
    const site = await makeSite('inc');
    const id = await request(site, past(), 'PENDING');

    await removeAllForOrganization(site.org, actor, ip, { incidentId: uuidv4() });
    await approveBoth(id);

    expect(await removal(site)).toBeDefined();
    expect(await entry(site.fp)).toBeUndefined();
  });

  it('records it when an onboarding re-import replaces the login, until it is enabled again', async () => {
    const first = await makeSite('onb');
    const email = `rem-onb-${sfx}@example.de`;
    await db('org_login_certificates').where({ fingerprint: first.fp }).update({
      source: 'ONBOARDING',
    });
    const pem = makeCertPem(`new.${first.org}`);
    await db('certificates').insert({
      id: uuidv4(),
      organization_id: first.org,
      pem,
      subject: 'CN=test',
      thumbprint: uuidv4().replace(/-/g, ''),
      valid_until: new Date('2035-01-01'),
      created_at: new Date(),
      uploaded_by: email,
      uploaded_by_admin: 0,
    });
    const newFp = sha512FingerprintFromPem(pem);
    const load = (fingerprint: string) =>
      importSites(
        [
          onboardingRowSchema.parse({
            organizationIdentifier: first.org,
            organizationName: first.org,
            contactEmail: email,
            clientCertFingerprint: fingerprint,
          }),
        ],
        actor,
        ip,
      );
    const id = await request(first, past(), 'PENDING');

    expect((await load(newFp)).rows[0]).toMatchObject({ ok: true });
    await approveBoth(id);

    expect(await removal(first)).toMatchObject({ removed_by: actor });
    expect(await entry(first.fp)).toBeUndefined();

    expect((await load(first.fp)).rows[0]).toMatchObject({ ok: true });

    expect(await entry(first.fp)).toMatchObject({ source: 'ONBOARDING' });
    expect(await removal(first)).toBeUndefined();
    expect(await removal({ org: first.org, fp: newFp })).toBeDefined();
  });
});

describe('a false alarm lift', () => {
  const caller = (email: string): incidents.IncidentCaller => ({
    email,
    isAdmin: true,
    instanceIds: [],
    ip,
    scopeInstanceId: null,
  });

  it.each([
    ['blocking before removing the logins', 'o1', 'BLOCK_CERTIFICATES', 'REMOVE_LOGINS'],
    ['removing the logins before blocking', 'o2', 'REMOVE_LOGINS', 'BLOCK_CERTIFICATES'],
  ] as const)('restores the logins after %s', async (_name, label, first, second) => {
    const site = await makeSite(label);
    await request(site, past());
    const incident = await incidents.reportIncident(
      { organizationId: site.org, title: 't', description: 'd', escalationLevel: 3 },
      caller(adminOne),
    );
    incidentIds.push(incident.id);
    await suspendIncident(incident.id, [first], true, caller(adminOne));
    await suspendIncident(incident.id, [second], false, caller(adminOne));
    expect(await entry(site.fp)).toBeUndefined();
    await incidents.closeIncident(incident.id, 'FALSE_ALARM', 'checked', caller(adminOne));

    const lift = await requestLift(incident.id, 'drill', caller(adminOne));
    await confirmLift(incident.id, lift.id, caller(adminTwo));

    expect(await entry(site.fp)).toMatchObject({ source: 'APPROVAL' });
    expect(await removal(site)).toBeUndefined();
  });
});

describe('enabling while a removal is in flight', () => {
  it('waits for the removal and then refuses', async () => {
    const site = await makeSite('race');
    let pending: Promise<unknown> = Promise.resolve();
    // Holds the organization lock like remove() does, until after enable() started.
    await db.transaction(async (trx) => {
      await trx('organizations').where({ identifier: site.org }).forUpdate().first('identifier');
      await trx('certificates').where({ id: site.certId }).update({ use_for_login: 0 });
      await trx('org_login_certificates').where({ fingerprint: site.fp }).del();
      pending = enable(site.org, site.certId, actor, ip).then(
        () => 'ENABLED',
        (e: Error) => e.message,
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
    });

    expect(await pending).toBe('NOT_FOR_LOGIN');
    expect(await entry(site.fp)).toBeUndefined();
  });
});
