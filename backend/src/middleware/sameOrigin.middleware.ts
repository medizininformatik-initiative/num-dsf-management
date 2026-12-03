/**
 * sameOrigin.middleware.ts – Refuses cross-site browser requests on routes that act on ambient
 * credentials (the refresh cookie, the TLS client certificate the browser attaches by itself).
 * A browser always sends Sec-Fetch-Site: anything but same-origin/none is rejected. Clients without
 * that header (non-browsers, old browsers) pass, but an Origin header they send must equal the
 * configured frontend origin (FRONTEND_URL, as used for CORS).
 * Dependencies: express
 */
import type { Request, Response, NextFunction } from 'express';

function frontendOrigin(): string {
  const url = process.env.FRONTEND_URL || 'http://localhost:5173';
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

function reject(res: Response): void {
  res.status(403).json({
    error: { code: 'CROSS_SITE_REQUEST', message: 'Cross-site requests are not allowed.' },
  });
}

export function requireSameOrigin(req: Request, res: Response, next: NextFunction): void {
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string') {
    if (site === 'same-origin' || site === 'none') return next();
    return reject(res);
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin !== frontendOrigin()) return reject(res);
  next();
}
