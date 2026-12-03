/**
 * me-mail-preferences.routes.ts – the signed-in admin's opt-outs for the approval mails.
 * Mounted at /api/v1/me/mail-preferences.
 *
 *   GET /   → { data: { NEW_REQUEST, REMINDER, FIRST_APPROVAL, RESULT } } (true = receives it)
 *   PUT /   { event, enabled } → the updated map. 409 LAST_RECIPIENT when switching a guarded
 *           event off would leave no verified admin receiving it.
 * Administrators only; an organization-scoped site session gets 403. Every change is written
 * to the audit log without blocking the response.
 * Dependencies: auth.middleware, admin.middleware, admin-mail-preferences.service, audit.service,
 * zod, lib/asyncHandler
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.middleware';
import { requireImiAdmin } from '../middleware/admin.middleware';
import {
  ADMIN_MAIL_EVENTS,
  MailPreferenceError,
  getMailPreferences,
  setMailPreference,
} from '../services/admin-mail-preferences.service';
import { writeAuditLog } from '../services/audit.service';
import { asyncHandler } from '../lib/asyncHandler';

export const meMailPreferencesRouter = Router();

const bodySchema = z.object({
  event: z.enum(ADMIN_MAIL_EVENTS as [string, ...string[]]),
  enabled: z.boolean(),
});

function refuseScoped(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.scopeInstanceId) {
    res.status(403).json({
      error: {
        code: 'FORBIDDEN',
        message: 'Mail preferences are only for administrator sessions.',
      },
    });
    return;
  }
  next();
}

meMailPreferencesRouter.use(requireAuth, refuseScoped, requireImiAdmin);

meMailPreferencesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ data: await getMailPreferences(req.user!.email) });
  }),
);

meMailPreferencesRouter.put(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION',
          message: parsed.error.issues[0]?.message || 'Invalid input',
        },
      });
      return;
    }
    const { event, enabled } = parsed.data;
    const email = req.user!.email;
    try {
      await setMailPreference(email, event as (typeof ADMIN_MAIL_EVENTS)[number], enabled);
    } catch (err) {
      if (err instanceof MailPreferenceError) {
        res.status(409).json({ error: { code: err.code, message: err.message } });
        return;
      }
      throw err;
    }
    writeAuditLog({
      userEmail: email,
      resourceType: 'AUTH',
      operation: 'UPDATE',
      diffJson: { action: 'mail_preference', event, enabled },
      ipAddress: req.ip || 'unknown',
    }).catch(() => {});
    res.json({ data: await getMailPreferences(email) });
  }),
);
