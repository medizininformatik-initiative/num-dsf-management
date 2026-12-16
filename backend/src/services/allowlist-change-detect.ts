/**
 * allowlist-change-detect.ts – compares the receiver view of a site between two
 * published allow-list versions and classifies how urgent the change is.
 * Shared by the daily change-notice mail and the login banners.
 * Dependencies: bundle-versions.service, allowlist-notice-view, lib/allowListUrgency
 */
import {
  getPublishedReceiverBundle,
  type PublishedReceiverBundle,
} from './bundle-versions.service';
import {
  compareViews,
  organizationView,
  type OrgView,
  type SiteDiff,
} from './allowlist-notice-view';
import { classifyUrgency, type NoticeUrgency, type UrgencyResult } from '../lib/allowListUrgency';

async function renderView(
  instanceId: string,
  endpointId: string,
  versionNumber: number,
): Promise<PublishedReceiverBundle> {
  return getPublishedReceiverBundle(instanceId, endpointId, versionNumber);
}

export interface ChangeOutcome {
  changed: boolean;
  diff: SiteDiff | null;
  names: Map<string, string>;
  urgency: UrgencyResult;
}

export const NO_URGENCY: UrgencyResult = { urgency: 'NORMAL', hrp: [], dms: [] };

/** Compare baseline and current view over all endpoints of the site. */
export async function detectChange(
  instanceId: string,
  orgId: string,
  endpointIds: string[],
  baseline: number,
  current: number,
): Promise<ChangeOutcome> {
  const names = new Map<string, string>();
  const total: SiteDiff = { added: [], removed: [], changed: [] };
  const hrp = new Set<string>();
  const dms = new Set<string>();
  let changed = false;
  for (const endpointId of endpointIds) {
    let before: OrgView;
    try {
      before = organizationView(
        (await renderView(instanceId, endpointId, baseline)).bundle.entry ?? [],
      );
    } catch {
      // Version too old or stored without input: nothing to compare with.
      return { changed: true, diff: null, names, urgency: NO_URGENCY };
    }
    const after = organizationView(
      (await renderView(instanceId, endpointId, current)).bundle.entry ?? [],
    );
    for (const view of [before, after]) for (const [k, v] of view.names) names.set(k, v);
    const diff = compareViews(before, after, orgId);
    if (!diff) continue;
    changed = true;
    const u = classifyUrgency(diff, before.roles, after.roles);
    u.hrp.forEach((o) => hrp.add(o));
    u.dms.forEach((o) => dms.add(o));
    for (const key of ['added', 'removed', 'changed'] as const) {
      for (const org of diff[key]) if (!total[key].includes(org)) total[key].push(org);
    }
  }
  const urgency: NoticeUrgency = hrp.size > 0 ? 'URGENT' : dms.size > 0 ? 'IMPORTANT' : 'NORMAL';
  return {
    changed,
    diff: changed ? total : null,
    names,
    urgency: { urgency, hrp: [...hrp], dms: [...dms] },
  };
}
