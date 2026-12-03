/**
 * notification-urls.test.ts — guard against linking to non-existent admin
 * routes in the mail texts. The router exposes /app/admin, not /admin/approvals.
 *
 * Dependencies: fs (read-only source scan).
 */
import fs from 'fs';
import path from 'path';

describe('notification mail URL hygiene', () => {
  const dir = path.join(__dirname, '..', 'services', 'mail-templates');
  const src = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n');

  it('never links to the non-existent /admin/approvals path', () => {
    expect(src).not.toMatch(/\/admin\/approvals/);
  });

  it('uses /app/admin for admin-facing approval links', () => {
    expect(src).toMatch(/\/app\/admin/);
  });
});
