/**
 * me-notices.routes.ts – the signed-in person's login notices.
 * Mounted at /api/v1/me/notices.
 *
 *   GET  /?instanceId=      → { data: Notice[] } (never cached)
 *   POST /:key/dismiss      { instanceId? } → { data: { ok: true } }, 404 NOTICE_NOT_FOUND
 * Dependencies: auth.middleware, notices.service, lib/asyncHandler, zod
 */
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.middleware';
import { dismissNotice, listNotices } from '../services/notices/notices.service';
import { asyncHandler } from '../lib/asyncHandler';

export const meNoticesRouter = Router();

const instanceIdSchema = z.string().max(64).optional();

meNoticesRouter.use(requireAuth);

meNoticesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const instanceId = instanceIdSchema.safeParse(
      typeof req.query.instanceId === 'string' ? req.query.instanceId : undefined,
    );
    res.set('Cache-Control', 'no-store');
    res.json({
      data: await listNotices(req.user!, instanceId.success ? instanceId.data : undefined),
    });
  }),
);

meNoticesRouter.post(
  '/:key/dismiss',
  asyncHandler(async (req, res) => {
    const body = z.object({ instanceId: instanceIdSchema }).safeParse(req.body ?? {});
    const result = await dismissNotice(
      req.user!,
      req.params.key,
      body.success ? body.data.instanceId : undefined,
    );
    if (result === 'not_found') {
      res.status(404).json({ error: { code: 'NOTICE_NOT_FOUND', message: 'Notice not found.' } });
      return;
    }
    res.json({ data: { ok: true } });
  }),
);
