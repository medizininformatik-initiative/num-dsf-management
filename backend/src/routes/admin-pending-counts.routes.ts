/**
 * admin-pending-counts.routes.ts – GET /api/v1/admin/pending-counts: the open
 * four-eyes work of the signed-in admin, polled for the sidebar badges.
 * Admin-only (org-scoped sessions never are); the answer is never cached.
 * Dependencies: auth/admin middleware, admin-pending-counts.service
 */
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireImiAdmin } from '../middleware/admin.middleware';
import { asyncHandler } from '../lib/asyncHandler';
import { getPendingCounts } from '../services/admin-pending-counts.service';

export const adminPendingCountsRouter = Router();

adminPendingCountsRouter.get(
  '/',
  requireAuth,
  requireImiAdmin,
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: await getPendingCounts(req.user!.email) });
  }),
);
