// Purpose: Test helper – seed uniquely named verified admins (whitelist, user, signed grant) and
// remove them again, together with their audit entries and bundle versions.
// Dependencies: db/connection (Knex), helpers/seed

import { db } from '../../db/connection';
import { seedAdminUser } from './seed';

export interface TestAdmin {
  email: string;
  id: string;
}

export async function seedAdmins<K extends string>(
  emails: Record<K, string>,
): Promise<Record<K, TestAdmin>> {
  const out = {} as Record<K, TestAdmin>;
  for (const key of Object.keys(emails) as K[]) {
    const { userId, email } = await seedAdminUser(emails[key]);
    out[key] = { email, id: userId };
  }
  return out;
}

export async function removeAdmins(admins: TestAdmin[]): Promise<void> {
  const emails = admins.map((a) => a.email);
  await db('bundle_versions').whereIn('triggered_by_email', emails).del();
  await db('audit_logs').whereIn('user_email', emails).del();
  await db('admin_grants').whereIn('email', emails).del();
  await db('users').whereIn('email', emails).del();
  await db('email_whitelist').whereIn('email', emails).del();
}
