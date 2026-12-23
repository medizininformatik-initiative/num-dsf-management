/**
 * rateLimitAudit.ts – express-rate-limit handler that leaves an audit trail.
 * Dependencies: express-rate-limit (types), audit.service
 *
 * Writes one RATE_LIMITED row per key and window, when the key first exceeds its
 * limit (bucket + path, never anything from the request body; the user only when
 * the request is authenticated). Every rejected request gets the limiter's
 * configured 429 body. The audit write never blocks the response.
 */
import type { Options, RateLimitInfo } from 'express-rate-limit';
import { writeAuditLog } from '../services/audit.service';

export function auditedLimitHandler(bucket: string): Options['handler'] {
  return (req, res, _next, options) => {
    const request = req as unknown as { user?: { email?: string } } & Record<string, unknown>;
    const { limit, used } = request[options.requestPropertyName] as RateLimitInfo;
    if (used === limit + 1) {
      writeAuditLog({
        userEmail: request.user?.email,
        resourceType: 'AUTH',
        operation: 'RATE_LIMITED',
        diffJson: { bucket, path: (req.originalUrl ?? req.url ?? '').split('?')[0] },
        ipAddress: req.ip || 'unknown',
      }).catch(() => {});
    }
    res.status(options.statusCode).send(options.message);
  };
}
