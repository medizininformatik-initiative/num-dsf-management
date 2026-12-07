/**
 * contact-verification.routes.ts – public confirmation of a contact's e-mail address
 * Dependencies: zod, validate middleware, rateLimit.middleware, contact-verification.service
 *
 * No authentication: the one-time token from the mail is the credential. POST only,
 * so a mail scanner prefetching the link cannot confirm the address.
 */
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.middleware';
import { contactVerifyRateLimit } from '../middleware/rateLimit.middleware';
import { confirmContactVerification } from '../services/contact-verification.service';
import { asyncHandler } from '../lib/asyncHandler';

const confirmSchema = z.object({ token: z.string().min(20).max(128) });

export const contactVerificationRouter = Router();

contactVerificationRouter.post(
  '/confirm',
  contactVerifyRateLimit,
  validate(confirmSchema),
  asyncHandler(async (req, res) => {
    try {
      const data = await confirmContactVerification(req.body.token, req.ip || 'unknown');
      res.json({ data, error: null });
    } catch (err) {
      if ((err as Error).message !== 'TOKEN_INVALID_OR_EXPIRED') throw err;
      res.status(400).json({
        data: null,
        error: {
          code: 'TOKEN_INVALID_OR_EXPIRED',
          message: 'The link is invalid or has expired.',
        },
      });
    }
  }),
);
