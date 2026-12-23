/**
 * admin-totp-reset-requests.routes.ts – Four-eyes reset of a colleague admin's
 * TOTP. Mounted at /api/v1/admin/totp-reset-requests.
 *
 *   GET  /                 pending + recently decided requests
 *   POST /                 { targetEmail } open a request (step-up)
 *   POST /:id/approve      third admin, other site than the requester (step-up)
 *   POST /:id/reject       { comment } (step-up)
 *   POST /:id/cancel       requester only (step-up)
 *
 * Admin-only (org-scoped sessions never are).
 * Dependencies: auth/admin/totp/rateLimit middleware, admin-totp-reset-requests.service, Zod
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.middleware';
import { requireImiAdmin } from '../middleware/admin.middleware';
import { requireFreshTotp } from '../middleware/totp.middleware';
import { stepUpTotpRateLimit } from '../middleware/rateLimit.middleware';
import { asyncHandler } from '../lib/asyncHandler';
import * as svc from '../services/admin-totp-reset-requests.service';
import { TotpResetRequestError } from '../services/admin-totp-reset-requests.service';

const createSchema = z.object({ targetEmail: z.string().email().max(255) });
const rejectSchema = z.object({ comment: z.string().min(1).max(1000) });

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_PENDING: 409,
  REQUESTER_NOT_ADMIN: 409,
  REQUEST_ALREADY_PENDING: 409,
  TARGET_HAS_NO_TOTP: 409,
  SELF_APPROVE: 403,
  TARGET_APPROVE: 403,
  SAME_SITE: 403,
  NOT_REQUESTER: 403,
  NOT_ADMIN: 403,
  USE_CANCEL: 400,
  COMMENT_REQUIRED: 400,
  NOT_AN_ADMIN: 400,
  USE_SELF_SERVICE: 400,
};

function fail(res: Response, err: unknown): boolean {
  if (!(err instanceof TotpResetRequestError)) return false;
  const status = STATUS[err.code];
  if (!status) return false;
  res.status(status).json({ error: { code: err.code, message: err.message } });
  return true;
}

export const adminTotpResetRequestsRouter = Router();
adminTotpResetRequestsRouter.use(requireAuth, requireImiAdmin);

// Step-up rate limiter for the guarded writes (skipped under jest).
const stepUp = process.env.NODE_ENV === 'test' ? [] : [stepUpTotpRateLimit];

adminTotpResetRequestsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ data: await svc.listRequests() });
  }),
);

adminTotpResetRequestsRouter.post(
  '/',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: { code: 'VALIDATION', message: 'targetEmail required' } });
    }
    try {
      const created = await svc.createRequest({
        targetEmail: parsed.data.targetEmail,
        requestedBy: req.user!.email,
        ip: req.ip || 'unknown',
      });
      res.status(201).json({ data: created });
    } catch (err) {
      if (!fail(res, err)) throw err;
    }
  }),
);

adminTotpResetRequestsRouter.post(
  '/:id/approve',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    try {
      await svc.approveRequest(req.params.id, req.user!.email, req.ip || 'unknown');
      res.json({ data: { ok: true } });
    } catch (err) {
      if (!fail(res, err)) throw err;
    }
  }),
);

adminTotpResetRequestsRouter.post(
  '/:id/reject',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    const parsed = rejectSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: { code: 'VALIDATION', message: 'comment required (max 1000 characters)' } });
    }
    try {
      await svc.rejectRequest(req.params.id, req.user!.email, parsed.data.comment, req.ip || '-');
      res.json({ data: { ok: true } });
    } catch (err) {
      if (!fail(res, err)) throw err;
    }
  }),
);

adminTotpResetRequestsRouter.post(
  '/:id/cancel',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    try {
      await svc.cancelRequest(req.params.id, req.user!.email, req.ip || 'unknown');
      res.json({ data: { ok: true } });
    } catch (err) {
      if (!fail(res, err)) throw err;
    }
  }),
);
