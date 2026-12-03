/**
 * sameOrigin.middleware.test.ts – Cross-site guard: Sec-Fetch-Site decides when present, the Origin
 * header must match FRONTEND_URL otherwise, no header at all passes.
 * Dependencies: middleware/sameOrigin.middleware
 */
import type { Request, Response } from 'express';
import { requireSameOrigin } from '../middleware/sameOrigin.middleware';

function run(headers: Record<string, string>) {
  const next = jest.fn();
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  requireSameOrigin({ headers } as unknown as Request, { status } as unknown as Response, next);
  return { next, status, json };
}

describe('requireSameOrigin', () => {
  const saved = process.env.FRONTEND_URL;
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.example.org';
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = saved;
  });

  it.each(['same-origin', 'none'])('allows Sec-Fetch-Site %s', (site) => {
    const r = run({ 'sec-fetch-site': site });
    expect(r.next).toHaveBeenCalled();
    expect(r.status).not.toHaveBeenCalled();
  });

  it('allows a request without any fetch metadata', () => {
    expect(run({}).next).toHaveBeenCalled();
  });

  it('allows a matching Origin when Sec-Fetch-Site is absent', () => {
    expect(run({ origin: 'https://app.example.org' }).next).toHaveBeenCalled();
  });

  it.each(['cross-site', 'same-site'])('blocks Sec-Fetch-Site %s', (site) => {
    const r = run({ 'sec-fetch-site': site });
    expect(r.next).not.toHaveBeenCalled();
    expect(r.status).toHaveBeenCalledWith(403);
    expect(r.json).toHaveBeenCalledWith({
      error: { code: 'CROSS_SITE_REQUEST', message: expect.any(String) },
    });
  });

  it.each(['https://evil.example', 'null'])('blocks a mismatching Origin %s', (origin) => {
    const r = run({ origin });
    expect(r.next).not.toHaveBeenCalled();
    expect(r.status).toHaveBeenCalledWith(403);
  });
});
