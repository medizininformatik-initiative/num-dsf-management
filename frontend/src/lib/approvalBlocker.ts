/**
 * approvalBlocker.ts – four-eyes check shared by the request cards on the users
 * page: why a viewer may not approve a request (own request, own account as
 * target, or same site as the requester). Cards map the reason to their texts.
 * Dependencies: none
 */
export type ApprovalBlocker = 'own' | 'target' | 'site';

export const siteOf = (email: string) => (email.split('@')[1] || '').toLowerCase();

/** Case-insensitive e-mail comparison; false while the viewer is unknown. */
export const sameEmail = (a: string, b: string | null) =>
  b != null && a.toLowerCase() === b.toLowerCase();

/** Why this viewer cannot approve the request (null = may approve). */
export function approveBlocker(
  req: { requestedBy: string; targetEmail: string },
  me: string | null,
): ApprovalBlocker | null {
  if (me == null) return null;
  if (sameEmail(req.requestedBy, me)) return 'own';
  if (sameEmail(req.targetEmail, me)) return 'target';
  if (siteOf(req.requestedBy) === siteOf(me)) return 'site';
  return null;
}
