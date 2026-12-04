/**
 * site-bundle-notice.service.ts – tell the contacts of a site about a new
 * allow-list version (the "new allow-list version" mail). Used by the delayed
 * approval notification and, after a restore, for every live site.
 * Dependencies: db/connection, notification.service, bundle-versions.service,
 *               bundle-signing.service, mail-templates/mailCommon, lib/logger
 */
import { db } from '../db/connection';
import { sendApprovedBundleNotification } from './notification.service';
import { KEY_ID } from './bundle-signing.service';
import { supportAddress } from './mail-templates/mailCommon';
import { logger } from '../lib/logger';

export interface SiteNoticeVersion {
  id: string;
  version_number: number;
  content_hash: string;
}

export async function sendApprovedBundleToContacts(args: {
  orgIdentifier: string;
  instanceId: string;
  latest: SiteNoticeVersion;
  contacts: Array<{ email: string; language: string }>;
}): Promise<void> {
  const { orgIdentifier, instanceId, latest, contacts } = args;
  // Diff against the previous version for added/removed/changed counts.
  const previous = await db('bundle_versions')
    .where('version_number', '<', latest.version_number)
    .orderBy('version_number', 'desc')
    .first();
  let changes: { addedOrgs: number; removedOrgs: number; changedOrgs: number } | undefined;
  if (previous) {
    try {
      const { diffVersions } = await import('./bundle-versions.service');
      const diff = await diffVersions(previous.id, latest.id);
      // The diff buckets hold every FHIR entry type (Endpoint,
      // OrganizationAffiliation, DELETE). The mail labels these as
      // organization counts, so keep only Organization resources.
      // DELETE entries carry no resource and are excluded anyway.
      const isOrg = (e: { resource?: { resourceType?: string } }) =>
        e.resource?.resourceType === 'Organization';
      changes = {
        addedOrgs: diff.added.filter(isOrg).length,
        removedOrgs: diff.removed.filter(isOrg).length,
        changedOrgs: diff.changed.filter((c) => isOrg(c.after)).length,
      };
    } catch (e) {
      logger.warn({ err: e }, '[PendingNotify] diffVersions failed, sending mail without diff');
    }
  }

  // Pick a representative endpoint for the headline. Sites with
  // multiple endpoints still get a single mail; the recipient can
  // see the rest by clicking the verify link.
  const ep = await db('endpoints')
    .where({ organization_id: orgIdentifier })
    .orderBy('created_at', 'asc')
    .first();
  const endpointIdentifier = ep?.identifier ?? orgIdentifier;

  const portalUrl = process.env.FRONTEND_URL || 'http://localhost';
  const apiBase = process.env.API_BASE_URL || `${portalUrl}/api/v1`;
  const supportEmail = supportAddress();
  // Stamp the same kid the bundle JWT carries so the value in the
  // mail matches the header the recipient inspects offline.
  const signatureKid = KEY_ID;

  for (const c of contacts) {
    const language: 'en' | 'de' = c.language === 'de' ? 'de' : 'en';
    try {
      await sendApprovedBundleNotification(
        { email: c.email, language },
        {
          endpointIdentifier,
          environment: process.env.DSF_ENVIRONMENT === 'PRODUCTION' ? 'PRODUCTION' : 'TEST',
          bundleVersionNumber: latest.version_number,
          contentHash: latest.content_hash,
          signatureKid,
          changes,
          // Site contacts are not IMI admins, so the admin-only
          // /admin/bundle-versions/:id/download (requireImiAdmin) would
          // 403 for them. Link the instance-scoped full-bundle export,
          // which is gated by requireAuth only.
          downloadUrl: `${apiBase}/instances/${instanceId}/download/full-bundle`,
          supportEmail,
        },
      );
    } catch (e) {
      logger.error(
        { err: e, email: c.email },
        '[PendingNotify] sendApprovedBundleNotification failed',
      );
    }
  }
  logger.info(
    `[PendingNotify] Notified ${contacts.length} contact(s) of APPROVED v${latest.version_number} for ${orgIdentifier}`,
  );
}

/**
 * Mail every contact of every live site (instance not removed) about a version.
 * @returns the number of sites that were mailed
 */
export async function notifyAllSitesOfVersion(versionId: string): Promise<number> {
  const latest: SiteNoticeVersion | undefined = await db('bundle_versions')
    .where({ id: versionId })
    .first('id', 'version_number', 'content_hash');
  if (!latest) return 0;
  const orgs: Array<{ identifier: string; instance_id: string }> = await db('organizations as o')
    .join('instances as i', 'i.id', 'o.instance_id')
    .whereNull('i.removed_at')
    .select('o.identifier', 'o.instance_id');
  let mailed = 0;
  for (const org of orgs) {
    try {
      const contacts: Array<{ email: string; language: string }> = await db('contacts')
        .where({ organization_id: org.identifier })
        .select('email', 'language');
      if (contacts.length === 0) continue;
      await sendApprovedBundleToContacts({
        orgIdentifier: org.identifier,
        instanceId: org.instance_id,
        latest,
        contacts,
      });
      mailed += 1;
    } catch (err) {
      logger.error({ err, organization: org.identifier }, '[SiteBundleNotice] site notice failed');
    }
  }
  return mailed;
}
