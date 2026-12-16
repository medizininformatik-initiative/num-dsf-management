/**
 * adminPending.test.ts – admin notice from the open-task summary (Task 3 service mocked).
 * Dependencies: services/admin-pending-counts.service (mocked), services/notices/adminPending
 */
import crypto from 'crypto';
import { getPendingTasks } from '../../services/admin-pending-counts.service';
import { adminPendingNotices } from '../../services/notices/adminPending';

jest.mock('../../services/admin-pending-counts.service');
const mocked = getPendingTasks as jest.MockedFunction<typeof getPendingTasks>;

const zero = {
  approvals: 0,
  promotions: 0,
  certRequests: 0,
  totpResets: 0,
  siteRemovals: 0,
  bundleRestores: 0,
  total: 0,
};

describe('adminPendingNotices', () => {
  it('returns nothing without open tasks', async () => {
    mocked.mockResolvedValue({ counts: zero, ids: [] });
    expect(await adminPendingNotices('a@example.de')).toEqual([]);
  });

  it('keys on the hash of the ids and links the largest group', async () => {
    mocked.mockResolvedValue({
      counts: { ...zero, approvals: 1, certRequests: 1, totpResets: 2, total: 4 },
      ids: ['a', 'b', 'c', 'd'],
    });
    const r = await adminPendingNotices('a@example.de');
    const hash = crypto.createHash('sha256').update('a,b,c,d').digest('hex').slice(0, 16);
    expect(r).toHaveLength(1);
    expect(r[0].key).toBe(`admin-pending:${hash}`);
    expect(r[0].severity).toBe('IMPORTANT');
    expect(r[0].link).toBe('/app/admin/users');
    expect(r[0].params).toMatchObject({ approvals: 1, certRequests: 1, totpResets: 2 });
  });

  it('breaks ties in the order approvals, promotions, certs, restores', async () => {
    mocked.mockResolvedValue({
      counts: { ...zero, promotions: 1, bundleRestores: 1, total: 2 },
      ids: ['x', 'y'],
    });
    expect((await adminPendingNotices('a@example.de'))[0].link).toBe('/app/admin/promotions');
  });
});
