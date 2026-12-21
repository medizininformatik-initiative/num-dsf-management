/**
 * me-secondary-email.routes.ts – the signed-in admin's receive-only second e-mail address.
 * Mounted at /api/v1/me/secondary-email.
 *
 *   GET    /        → { data: { secondaryEmail, verified } | null }
 *   PUT    /        { secondaryEmail, totpCode } → 204; stores it unverified and mails a code to it.
 *                   400 SECONDARY_EMAIL_INVALID, 409 SECONDARY_EMAIL_TAKEN.
 *   POST   /verify  { code } → { data: { verified: true } }; 400 CODE_INVALID / CODE_EXPIRED.
 *   DELETE /        { totpCode } → 204
 * Administrators only; an organization-scoped session gets 403. PUT and DELETE need a fresh
 * step-up (TOTP or certificate), POST /verify is rate limited per admin.
 * Dependencies: auth.middleware, admin.middleware, totp.middleware, rateLimit.middleware,
 * admin-secondary-email.service, zod, lib/asyncHandler
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.middleware';
import { requireImiAdmin } from '../middleware/admin.middleware';
import { requireFreshTotp } from '../middleware/totp.middleware';
import { stepUpTotpRateLimit } from '../middleware/rateLimit.middleware';
import {
  SecondaryEmailError,
  getSecondaryEmail,
  removeSecondaryEmail,
  requestSecondaryEmail,
  verifySecondaryEmail,
} from '../services/admin-secondary-email.service';
import { asyncHandler } from '../lib/asyncHandler';

export const meSecondaryEmailRouter = Router();

// Step-up rate limiter (skipped under jest), same as the other TOTP-gated writes.
const stepUp = process.env.NODE_ENV === 'test' ? [] : [stepUpTotpRateLimit];

const putSchema = z.object({ secondaryEmail: z.string().trim().email().max(255) });
const verifySchema = z.object({ code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits') });

function refuseScoped(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.scopeInstanceId) {
    res.status(403).json({
      error: { code: 'FORBIDDEN', message: 'Only for administrator sessions.' },
    });
    return;
  }
  next();
}

function validation(res: Response, message: string): void {
  res.status(400).json({ error: { code: 'VALIDATION', message } });
}

meSecondaryEmailRouter.use(requireAuth, refuseScoped, requireImiAdmin);

meSecondaryEmailRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ data: await getSecondaryEmail(req.user!.email) });
  }),
);

meSecondaryEmailRouter.put(
  '/',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    const parsed = putSchema.safeParse(req.body);
    if (!parsed.success) {
      validation(res, parsed.error.issues[0]?.message || 'Invalid input');
      return;
    }
    try {
      await requestSecondaryEmail(req.user!.email, parsed.data.secondaryEmail, {
        ip: req.ip || 'unknown',
      });
    } catch (err) {
      if (err instanceof SecondaryEmailError) {
        const status = err.code === 'SECONDARY_EMAIL_TAKEN' ? 409 : 400;
        res.status(status).json({ error: { code: err.code, message: err.message } });
        return;
      }
      throw err;
    }
    res.status(204).end();
  }),
);

meSecondaryEmailRouter.post(
  '/verify',
  ...stepUp,
  asyncHandler(async (req, res) => {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      validation(res, parsed.error.issues[0]?.message || 'Invalid input');
      return;
    }
    try {
      const ok = await verifySecondaryEmail(req.user!.email, parsed.data.code, {
        ip: req.ip || 'unknown',
      });
      if (!ok) {
        res.status(400).json({ error: { code: 'CODE_INVALID', message: 'The code is wrong' } });
        return;
      }
    } catch (err) {
      if (err instanceof SecondaryEmailError) {
        res.status(400).json({ error: { code: err.code, message: err.message } });
        return;
      }
      throw err;
    }
    res.json({ data: { verified: true } });
  }),
);

meSecondaryEmailRouter.delete(
  '/',
  ...stepUp,
  requireFreshTotp,
  asyncHandler(async (req, res) => {
    await removeSecondaryEmail(req.user!.email, { ip: req.ip || 'unknown' });
    res.status(204).end();
  }),
);
