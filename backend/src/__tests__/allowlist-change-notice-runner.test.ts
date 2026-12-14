/**
 * allowlist-change-notice-runner.test.ts – the shared overlap guard and the
 * fire-and-forget trigger after a publish. The notice service is mocked; no DB.
 */
const run = jest.fn();
jest.mock('../services/allowlist-change-notice.service', () => ({
  runAllowListChangeNotices: run,
}));
const error = jest.fn();
const warn = jest.fn();
jest.mock('../lib/logger', () => ({ logger: { info: jest.fn(), warn, error } }));

import {
  runChangeNoticeExclusive,
  triggerUrgentChangeNotice,
} from '../services/allowlist-change-notice-runner';

const result = { checked: 0, mailed: 0, skipped: 0, reminded: 0 };
const flush = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  run.mockReset().mockResolvedValue(result);
  error.mockClear();
  warn.mockClear();
  delete process.env.ALLOWLIST_CHANGE_NOTICE_ENABLED;
});

describe('runChangeNoticeExclusive', () => {
  it('skips a trigger while another run is in flight and runs again afterwards', async () => {
    let release!: () => void;
    run.mockReturnValueOnce(new Promise((resolve) => (release = () => resolve(result))));
    const first = runChangeNoticeExclusive();
    expect(await runChangeNoticeExclusive({ onlyUrgent: true })).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    release();
    expect(await first).toEqual(result);
    expect(await runChangeNoticeExclusive()).toEqual(result);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('releases the guard when a run fails', async () => {
    run.mockRejectedValueOnce(new Error('boom'));
    await expect(runChangeNoticeExclusive()).rejects.toThrow('boom');
    expect(await runChangeNoticeExclusive()).toEqual(result);
  });
});

describe('triggerUrgentChangeNotice', () => {
  it('starts an urgent-only run', async () => {
    triggerUrgentChangeNotice();
    await flush();
    expect(run).toHaveBeenCalledWith(expect.any(Date), { onlyUrgent: true });
  });

  it('does nothing when the change notice is disabled', async () => {
    process.env.ALLOWLIST_CHANGE_NOTICE_ENABLED = 'false';
    triggerUrgentChangeNotice();
    await flush();
    expect(run).not.toHaveBeenCalled();
  });

  it('catches and logs a failing run instead of throwing', async () => {
    run.mockRejectedValueOnce(new Error('boom'));
    expect(() => triggerUrgentChangeNotice()).not.toThrow();
    await flush();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
