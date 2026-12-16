/**
 * allowlistOutdated.ts – notice "the site has not fetched the current allow list".
 * Urgency comes from the change between the fetched and the current version
 * (HRP partner changed = URGENT, DMS = IMPORTANT); never fetched or a baseline
 * that cannot be compared is IMPORTANT without partner names. The result is
 * cached in-process for 5 minutes per (instance, fetched, current) because
 * rendering two bundles is expensive.
 * Dependencies: db/connection, allowlist-freshness.service, allowlist-change-detect, ./types
 */
import { db } from '../../db/connection';
import { getAllowListFreshness } from '../allowlist-freshness.service';
import { detectChange } from '../allowlist-change-detect';
import type { Notice, NoticeSeverity } from './types';

const CACHE_MS = 5 * 60 * 1000;
const MAX_NAMES = 5;
const cache = new Map<string, { expires: number; notices: Notice[] }>();

/** Test hook: drop all cached results. */
export function __resetCacheForTests(): void {
  cache.clear();
}

async function compute(
  instanceId: string,
  current: number,
  fetched: number | null,
): Promise<Notice[]> {
  const params: Notice['params'] = { current };
  if (fetched !== null) params.fetched = fetched;
  let severity: NoticeSeverity = 'IMPORTANT';
  let hrp: string[] = [];
  let dms: string[] = [];
  let more = 0;

  if (fetched !== null) {
    const org = await db('organizations').where({ instance_id: instanceId }).first('identifier');
    if (org) {
      const endpoints: Array<{ identifier: string }> = await db('endpoints')
        .where({ organization_id: org.identifier })
        .select('identifier');
      const outcome = await detectChange(
        instanceId,
        org.identifier,
        endpoints.map((e) => e.identifier),
        fetched,
        current,
      );
      // changed + no diff = baseline not comparable (stays IMPORTANT, no partner list);
      // unchanged view = NORMAL.
      if (!(outcome.changed && outcome.diff === null)) {
        severity = outcome.urgency.urgency;
        const nameOf = (id: string): string => outcome.names.get(id) ?? id;
        const all = [...outcome.urgency.hrp.map(nameOf), ...outcome.urgency.dms.map(nameOf)];
        const shown = all.slice(0, MAX_NAMES);
        hrp = shown.slice(0, Math.min(outcome.urgency.hrp.length, shown.length));
        dms = shown.slice(hrp.length);
        more = all.length - shown.length;
      }
    }
  }
  params.hrp = hrp;
  params.dms = dms;
  params.more = more;
  return [
    {
      key: `allowlist-outdated:${instanceId}:${current}`,
      kind: 'STATE',
      type: 'ALLOWLIST_OUTDATED',
      severity,
      params,
      // No deep link to the download dialog exists in the frontend: open the canvas.
      link: '/app',
    },
  ];
}

export async function allowListOutdatedNotices(instanceId: string): Promise<Notice[]> {
  const freshness = await getAllowListFreshness(instanceId);
  if (!freshness.outdated || freshness.currentVersion === null) return [];
  const cacheKey = `${instanceId}:${freshness.lastObtainedVersion ?? 'never'}:${freshness.currentVersion}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.notices;
  const notices = await compute(instanceId, freshness.currentVersion, freshness.lastObtainedVersion);
  cache.set(cacheKey, { expires: Date.now() + CACHE_MS, notices });
  return notices;
}
