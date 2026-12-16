/**
 * announcementsActive.test.ts – audience, window and withdrawal filtering.
 * Dependencies: db/connection, services/notices/announcementsActive
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../../db/connection';
import { activeAnnouncementNotices } from '../../services/notices/announcementsActive';

const ids: string[] = [];
const now = new Date();
const hours = (h: number): Date => new Date(now.getTime() + h * 3600_000);

async function insert(over: Record<string, unknown>): Promise<string> {
  const id = uuidv4();
  ids.push(id);
  await db('announcements').insert({
    id,
    title_de: 'Titel',
    title_en: 'Title',
    body_de: 'Text',
    body_en: 'Body',
    severity: 'NORMAL',
    audience: 'ALL',
    starts_at: hours(-1),
    ends_at: null,
    created_by: 'admin@example.de',
    created_at: now,
    updated_at: now,
    ...over,
  });
  return id;
}

afterAll(async () => {
  await db('announcements').whereIn('id', ids).del();
});

const keys = async (aud: 'SITES' | 'ADMINS'): Promise<string[]> =>
  (await activeAnnouncementNotices(aud, new Date()))
    .map((n) => n.key)
    .filter((k) => ids.some((i) => k === `announcement:${i}`));

describe('activeAnnouncementNotices', () => {
  it('maps an active announcement to an EVENT notice', async () => {
    const id = await insert({
      severity: 'URGENT',
      audience: 'SITES',
      link_url: 'https://example.de/x',
    });
    const r = (await activeAnnouncementNotices('SITES', new Date())).find(
      (n) => n.key === `announcement:${id}`,
    );
    expect(r).toMatchObject({
      kind: 'EVENT',
      type: 'ANNOUNCEMENT',
      severity: 'URGENT',
      title: { de: 'Titel', en: 'Title' },
      body: { de: 'Text', en: 'Body' },
      link: 'https://example.de/x',
    });
  });

  it('filters by audience', async () => {
    const a = await insert({ audience: 'ADMINS' });
    const s = await insert({ audience: 'SITES' });
    const all = await insert({ audience: 'ALL' });
    const sites = await keys('SITES');
    expect(sites).toContain(`announcement:${s}`);
    expect(sites).toContain(`announcement:${all}`);
    expect(sites).not.toContain(`announcement:${a}`);
    expect(await keys('ADMINS')).toContain(`announcement:${a}`);
  });

  it('hides expired, future and withdrawn announcements', async () => {
    const past = await insert({ ends_at: hours(-0.5) });
    const future = await insert({ starts_at: hours(1) });
    const withdrawn = await insert({ withdrawn_at: now });
    const open = await insert({ ends_at: hours(2) });
    const k = await keys('SITES');
    expect(k).toContain(`announcement:${open}`);
    for (const id of [past, future, withdrawn]) expect(k).not.toContain(`announcement:${id}`);
  });
});
