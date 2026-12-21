/**
 * app.ts – Express App Setup
 * Configures and exports the Express app without starting the server.
 * Used by index.ts (production) and tests (supertest).
 * Dependencies: all route modules, middleware, express, helmet, cors, cookie-parser
 */
import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { authRouter } from './routes/auth.routes';
import { meRouter } from './routes/me.routes';
import { meTotpRouter } from './routes/me-totp.routes';
import { meMailPreferencesRouter } from './routes/me-mail-preferences.routes';
import { meSecondaryEmailRouter } from './routes/me-secondary-email.routes';
import { meNoticesRouter } from './routes/me-notices.routes';
import { instancesRouter } from './routes/instances.routes';
import { organizationRouter } from './routes/organization.routes';
import { contactsRouter } from './routes/contacts.routes';
import { contactVerificationRouter } from './routes/contact-verification.routes';
import { endpointsRouter } from './routes/endpoints.routes';
import { certificatesRouter } from './routes/certificates.routes';
import { membershipsRouter } from './routes/memberships.routes';
import { approvalRouter } from './routes/approval.routes';
import { adminApprovalRouter } from './routes/admin-approval.routes';
import { adminUsersRouter } from './routes/admin-users.routes';
import { adminPromotionsRouter } from './routes/admin-promotions.routes';
import { adminCaBlacklistRouter } from './routes/admin-ca-blacklist.routes';
import { adminCaWhitelistRouter } from './routes/admin-ca-whitelist.routes';
import { adminBundleVersionsRouter } from './routes/admin-bundle-versions.routes';
import { adminBundleRestoresRouter } from './routes/admin-bundle-restores.routes';
import { adminInstanceRemovalsRouter } from './routes/admin-instance-removals.routes';
import { onboardingRouter } from './routes/onboarding.routes';
import { adminBackupsRouter } from './routes/admin-backups.routes';
import { adminLoginCertificatesRouter } from './routes/admin-login-certificates.routes';
import { adminAnnouncementsRouter } from './routes/admin-announcements.routes';
import { adminCertificatesRouter } from './routes/admin-certificates.routes';
import { adminCertRequestsRouter } from './routes/admin-cert-requests.routes';
import { adminTotpResetRequestsRouter } from './routes/admin-totp-reset-requests.routes';
import { adminPendingCountsRouter } from './routes/admin-pending-counts.routes';
import { adminRouter } from './routes/admin.routes';
import { downloadRouter } from './routes/download.routes';
import { allowListFreshnessRouter } from './routes/allowlist-freshness.routes';
import { auditRouter, crossInstanceAuditRouter } from './routes/audit.routes';
import { fhirRouter } from './routes/fhir.routes';
import { networkRouter } from './routes/network.routes';
import { parentOrganizationsRouter } from './routes/parent-organizations.routes';
import { marketplaceRouter } from './routes/marketplace.routes';
import { adminMarketplaceRouter } from './routes/admin-marketplace.routes';
import { incidentsRouter } from './routes/incidents.routes';
import { adminIncidentsRouter } from './routes/admin-incidents.routes';
import { noStore } from './middleware/noStore.middleware';
import { apiRateLimit } from './middleware/rateLimit.middleware';
import { randomUUID } from 'crypto';
import { logger } from './lib/logger';
import { NOT_FOUND_CODES } from './lib/notFoundCodes';
import { installProcessHandlers } from './lib/processHandlers';
import { isLoopbackAddress } from './lib/loopback';
import { assertCertProxyConfig, warnIfProxySecretMissing } from './lib/certProxyTrust';

installProcessHandlers();
// Cert mode in production must not trust X-Client-* from arbitrary peers.
assertCertProxyConfig();
warnIfProxySecretMissing(logger);

const app = express();

// Security Middleware
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
    frameguard: { action: 'deny' },
    noSniff: true,
    xssFilter: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
  }),
);

app.use(
  cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    // Bundle downloads carry their verification data in headers; without this
    // a frontend on another origin (Vite dev server) cannot read them.
    exposedHeaders: [
      'X-Bundle-Signature',
      'X-Content-Hash',
      'X-Bundle-Version',
      'Content-Disposition',
    ],
  }),
);

// Onboarding import reads its own raw body (see onboarding.routes.ts) — it
// must be mounted before the global json/urlencoded parsers below, otherwise
// an application/json upload is already parsed into an object by the time
// it gets there and the raw Buffer read breaks.
// The API limiter (per user, bearer-decoded) runs first; it reads no body, so the raw-body
// handling inside the router is unaffected.
app.use(
  '/api/v1/admin/onboarding',
  ...(process.env.NODE_ENV !== 'test' ? [apiRateLimit] : []),
  onboardingRouter,
);

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(cookieParser());

// Trust nginx proxy
app.set('trust proxy', 1);

// No automatic ETags: responses are never cacheable (noStore below), so a
// validator would only invite conditional reuse by proxies. The FHIR routes
// set their own ETag explicitly for the DSF conditional GET; that is unaffected.
app.set('etag', false);

// Nothing under /api, /auth or /fhir may be cached by browsers or proxies.
app.use(['/api', '/auth', '/fhir'], noStore);

// Request ID + structured logging
app.use((req: any, _res, next) => {
  req.id = req.headers['x-request-id'] || randomUUID();
  next();
});

// Rate limiting on API routes — skip in test environment to avoid flaky tests
if (process.env.NODE_ENV !== 'test') {
  app.use('/api', apiRateLimit);
}

// FHIR Bundle endpoint — machine-to-machine, mTLS auth via client cert thumbprint (no JWT required)
app.use('/fhir', fhirRouter);

// Routes
app.use('/auth/me', ...(process.env.NODE_ENV !== 'test' ? [apiRateLimit] : []), meRouter);
app.use('/api/v1/me/totp', meTotpRouter);
// Rate-limited by the app-wide apiRateLimit on /api above.
app.use('/api/v1/me/mail-preferences', meMailPreferencesRouter);
app.use('/api/v1/me/secondary-email', meSecondaryEmailRouter);
app.use('/api/v1/me/notices', meNoticesRouter);
app.use('/auth', authRouter);
// Public (token is the credential); has its own per-IP limiter in addition to the /api one.
app.use('/api/v1/contact-verification', contactVerificationRouter);
app.use('/api/v1/instances', instancesRouter);

// Entity routes under /api/v1/instances/:instanceId/
app.use('/api/v1/instances/:instanceId/organization', organizationRouter);
app.use('/api/v1/instances/:instanceId/contacts', contactsRouter);
app.use('/api/v1/instances/:instanceId/endpoints', endpointsRouter);
app.use('/api/v1/instances/:instanceId/certificates', certificatesRouter);
app.use('/api/v1/instances/:instanceId/memberships', membershipsRouter);
app.use('/api/v1/instances/:instanceId/approval', approvalRouter);
app.use('/api/v1/instances/:instanceId/download', downloadRouter);
app.use('/api/v1/instances/:instanceId/allow-list', allowListFreshnessRouter);
app.use('/api/v1/instances/:instanceId/audit', auditRouter);

// Download without instance scope (IP address list for all orgs)
app.use('/api/v1/download', downloadRouter);

// Cross-instance audit log (user scope — all instances the user owns; admin scope — all instances)
app.use('/api/v1/audit', crossInstanceAuditRouter);

// Cross-instance allow-list network map (all authenticated users)
app.use('/api/v1/network', networkRouter);

// Parent organizations for the membership form (all authenticated users)
app.use('/api/v1/parent-organizations', parentOrganizationsRouter);

// Admin routes
app.use('/api/v1/admin/approval', adminApprovalRouter);
app.use('/api/v1/admin/admin-cert-requests', adminCertRequestsRouter);
app.use('/api/v1/admin/totp-reset-requests', adminTotpResetRequestsRouter);
app.use('/api/v1/admin/pending-counts', adminPendingCountsRouter);
app.use('/api/v1/admin', adminCertificatesRouter);
app.use('/api/v1/admin/users', adminUsersRouter);
app.use('/api/v1/admin/promotions', adminPromotionsRouter);
app.use('/api/v1/admin/marketplace', adminMarketplaceRouter);
app.use('/api/v1/admin/ca-blacklist', adminCaBlacklistRouter);
app.use('/api/v1/admin/ca-whitelist', adminCaWhitelistRouter);
app.use('/api/v1/admin/bundle-versions', adminBundleVersionsRouter);
app.use('/api/v1/admin/bundle-restores', adminBundleRestoresRouter);
app.use('/api/v1/admin/instance-removals', adminInstanceRemovalsRouter);
app.use('/api/v1/admin/backups', adminBackupsRouter);
app.use('/api/v1/admin/incidents', adminIncidentsRouter);
app.use('/api/v1/admin/organizations', adminLoginCertificatesRouter);
app.use('/api/v1/admin/announcements', adminAnnouncementsRouter);
app.use('/api/v1/admin', adminRouter);

// Marketplace (read, auth required)
app.use('/api/v1/marketplace', marketplaceRouter);

// Incident register: every signed-in user reports and reads.
app.use('/api/v1/incidents', incidentsRouter);

// Health Check — liveness (always ok) and readiness (checks DB + Redis)
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/health/live', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/health/ready', async (req, res) => {
  // Component status is for the container healthcheck only (loopback);
  // anyone else, including the proxy, sees a plain 404.
  if (!isLoopbackAddress(req.socket?.remoteAddress)) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  }
  const checks: Record<string, string> = { db: 'ok', redis: 'ok' };
  try {
    const { db: knex } = await import('./db/connection');
    await knex.raw('SELECT 1');
  } catch (err) {
    logger.error({ err }, 'health.ready: db check failed');
    checks.db = 'error';
  }
  try {
    const { redis } = await import('./services/redis.service');
    await redis.ping();
  } catch (err) {
    logger.error({ err }, 'health.ready: redis check failed');
    checks.redis = 'error';
  }
  const allOk = checks.db === 'ok' && checks.redis === 'ok';
  res.status(allOk ? 200 : 503).json({
    status: allOk ? 'ok' : 'degraded',
    ...checks,
  });
});

// 404
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

// Global error handler
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  // body-parser puts the raw request text into err.body, and that text may be
  // a PEM or a private key: answer without logging the error object.
  if ((err as { type?: string } | null)?.type === 'entity.parse.failed') {
    logger.warn({ requestId: (req as Request & { id?: string }).id }, 'Malformed request body');
    return res
      .status(400)
      .json({ error: { code: 'INVALID_JSON', message: 'Malformed request body' } });
  }
  const requestId = (req as Request & { id?: string }).id;

  // Narrow err
  const errObj = err as { name?: string; message?: string; issues?: unknown } | null;
  const name = errObj?.name;
  const message = errObj?.message;

  if (name === 'ZodError') {
    logger.warn({ requestId }, 'Invalid input');
    return res.status(400).json({
      error: { code: 'VALIDATION', message: 'Invalid input', details: errObj?.issues },
    });
  }
  if (message === 'PRIVATE_KEY_REJECTED') {
    logger.warn({ requestId }, 'Private key material rejected');
    return res
      .status(400)
      .json({ error: { code: 'SECURITY', message: 'Private key material detected.' } });
  }
  if (message && NOT_FOUND_CODES.has(message)) {
    // An expected 404 (unknown id), not a server fault: no error-level log.
    logger.info({ requestId, code: message }, 'Resource not found');
    return res.status(404).json({ error: { code: message, message: 'Resource not found' } });
  }
  logger.error({ err, requestId }, 'Unhandled error');
  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message:
        process.env.NODE_ENV === 'production'
          ? 'An internal error occurred.'
          : message || 'Unknown error',
    },
  });
});

export { app };
