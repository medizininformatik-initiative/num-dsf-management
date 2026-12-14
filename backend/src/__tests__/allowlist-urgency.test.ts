/**
 * allowlist-urgency.test.ts – classification of a site's allow-list diff:
 * HRP wins over DMS, either view counts. Pure unit tests.
 */
import { classifyUrgency, type RolesByOrg } from '../lib/allowListUrgency';

const roles = (o: Record<string, string[]>): RolesByOrg =>
  new Map(Object.entries(o).map(([k, v]) => [k, new Set(v)]));
const none: RolesByOrg = new Map();

describe('classifyUrgency', () => {
  it('URGENT for an added HRP organization (role only in the new view)', () => {
    const r = classifyUrgency(
      { added: ['fdpg'], removed: [], changed: [] },
      none,
      roles({ fdpg: ['HRP'] }),
    );
    expect(r).toEqual({ urgency: 'URGENT', hrp: ['fdpg'], dms: [] });
  });

  it('URGENT for a removed HRP organization (role only in the old view)', () => {
    const r = classifyUrgency(
      { added: [], removed: ['fdpg'], changed: [] },
      roles({ fdpg: ['HRP'] }),
      none,
    );
    expect(r.urgency).toBe('URGENT');
  });

  it('URGENT for a changed organization that holds HRP in one view', () => {
    const r = classifyUrgency(
      { added: [], removed: [], changed: ['x'] },
      roles({ x: ['HRP', 'DIC'] }),
      roles({ x: ['DIC'] }),
    );
    expect(r.urgency).toBe('URGENT');
  });

  it('IMPORTANT when only DMS organizations are affected', () => {
    const r = classifyUrgency(
      { added: ['a'], removed: [], changed: ['b'] },
      none,
      roles({ a: ['DMS'], b: ['DIC'] }),
    );
    expect(r).toEqual({ urgency: 'IMPORTANT', hrp: [], dms: ['a'] });
  });

  it('NORMAL without HRP or DMS among the affected organizations', () => {
    const r = classifyUrgency(
      { added: ['a'], removed: [], changed: [] },
      none,
      roles({ a: ['DIC'] }),
    );
    expect(r.urgency).toBe('NORMAL');
  });

  it('ignores HRP holders that are not part of the diff', () => {
    const r = classifyUrgency(
      { added: ['a'], removed: [], changed: [] },
      roles({ h: ['HRP'] }),
      roles({ a: ['DIC'], h: ['HRP'] }),
    );
    expect(r.urgency).toBe('NORMAL');
  });

  it('HRP wins over DMS and lists both', () => {
    const r = classifyUrgency(
      { added: ['a', 'b'], removed: [], changed: [] },
      none,
      roles({ a: ['DMS'], b: ['HRP'] }),
    );
    expect(r).toEqual({ urgency: 'URGENT', hrp: ['b'], dms: ['a'] });
  });

  it('NORMAL for an empty diff', () => {
    expect(classifyUrgency({ added: [], removed: [], changed: [] }, none, none).urgency).toBe(
      'NORMAL',
    );
  });
});
