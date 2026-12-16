/**
 * admin-announcements.routes.ts – operator announcements shown to users after login.
 * Mounted at /api/v1/admin/announcements (behind requireAuth + requireImiAdmin).
 *
 *   GET    /                list all, newest first, with derived status
 *   POST   /                create
 *   PUT    /:id             replace (keeps the id, so earlier dismissals stay valid)
 *   POST   /:id/withdraw    withdraw (idempotent)
 *
 * Writes need the step-up like other admin writes.
 * Dependencies: auth/admin/totp/rateLimit middleware, announcements.service, announcement.schema
 */
import { Router, type Response } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireImiAdmin } from '../middleware/admin.middleware';
import { requireFreshTotp } from '../middleware/totp.middleware';
import { stepUpTotpRateLimit } from '../middleware/rateLimit.middleware';
import { asyncHandler } from '../lib/asyncHandler';
import { announcementSchema } from '../schemas/announcement.schema';
import * as svc from '../services/announcements.service';

const STATUS: Record<string, number> = {
  ANNOUNCEMENT_NOT_FOUND: 404,
  ANNOUNCEMENT_WITHDRAWN: 409,
};

function fail(res: Response, err: unknown): boolean {
  const code = err instanceof Error ? err.message : '';
  const status = STATUS[code];
  if (!status) return false;
  res.status(status).json({ error: { code, message: code } });
  return true;
}

export const adminAnnouncementsRouter = Router();
adminAnnouncementsRouter.use(requireAuth, requireImiAdmin);

// Step-up rate limiter for the guarded writes (skipped under jest).
const stepUp = process.env.NODE_ENV === 'test' ? [] : [stepUpTotpRateLimit];

adminAnnouncementsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ data: await svc.listAnnouncements() });
  }),
);

adminAnnouncementsRouter.post(
  '/',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    const parsed = announcementSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION',
          message: parsed.error.issues[0]?.message || 'Invalid input',
          details: parsed.error.issues,
        },
      });
    }
    const { totpCode: _totpCode, ...input } = parsed.data;
    const data = await svc.createAnnouncement(input, req.user!.email, req.ip || 'unknown');
    res.status(201).json({ data });
  }),
);

adminAnnouncementsRouter.put(
  '/:id',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    const parsed = announcementSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION',
          message: parsed.error.issues[0]?.message || 'Invalid input',
          details: parsed.error.issues,
        },
      });
    }
    const { totpCode: _totpCode, ...input } = parsed.data;
    try {
      const data = await svc.updateAnnouncement(
        req.params.id,
        input,
        req.user!.email,
        req.ip || 'unknown',
      );
      res.json({ data });
    } catch (err) {
      if (!fail(res, err)) throw err;
    }
  }),
);

adminAnnouncementsRouter.post(
  '/:id/withdraw',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    try {
      const data = await svc.withdrawAnnouncement(
        req.params.id,
        req.user!.email,
        req.ip || 'unknown',
      );
      res.json({ data });
    } catch (err) {
      if (!fail(res, err)) throw err;
    }
  }),
);
