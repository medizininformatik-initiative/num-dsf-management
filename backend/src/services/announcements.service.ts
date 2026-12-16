/**
 * announcements.service.ts – operator announcements shown to users after login
 * (table announcements, migration 048). Withdrawn instead of deleted; the status is
 * derived from the clock at read time. Every change is audited (ANNOUNCEMENT).
 * Dependencies: db/connection, uuid, audit.service, schemas/announcement.schema
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { writeAuditLog } from './audit.service';
import type { AnnouncementInput } from '../schemas/announcement.schema';

export type AnnouncementStatus = 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'WITHDRAWN';

interface Row {
  id: string;
  title_de: string;
  title_en: string;
  body_de: string;
  body_en: string;
  link_url: string | null;
  severity: 'NORMAL' | 'IMPORTANT' | 'URGENT';
  audience: 'ALL' | 'SITES' | 'ADMINS';
  starts_at: Date;
  ends_at: Date | null;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  withdrawn_at: Date | null;
}

export interface Announcement extends Omit<Row, 'withdrawn_at'> {
  withdrawn_at: Date | null;
  status: AnnouncementStatus;
}

const TEXT_FIELDS = ['title_de', 'title_en', 'body_de', 'body_en'] as const;
const FIELDS = [
  ...TEXT_FIELDS,
  'link_url',
  'severity',
  'audience',
  'starts_at',
  'ends_at',
] as const;

export function statusOf(r: Row, now: Date): AnnouncementStatus {
  if (r.withdrawn_at) return 'WITHDRAWN';
  if (r.starts_at > now) return 'SCHEDULED';
  if (r.ends_at && r.ends_at <= now) return 'EXPIRED';
  return 'ACTIVE';
}

function toApi(r: Row, now: Date): Announcement {
  return { ...r, status: statusOf(r, now) };
}

function values(input: AnnouncementInput) {
  return {
    title_de: input.title_de,
    title_en: input.title_en,
    body_de: input.body_de,
    body_en: input.body_en,
    link_url: input.link_url ?? null,
    severity: input.severity,
    audience: input.audience,
    starts_at: new Date(input.starts_at),
    ends_at: input.ends_at ? new Date(input.ends_at) : null,
  };
}

/** Text of a changed field for the audit diff: long bodies only as their length. */
function shown(v: unknown): unknown {
  if (typeof v === 'string' && v.length > 200) return { length: v.length };
  if (v instanceof Date) return v.toISOString();
  return v;
}

async function audit(
  operation: 'CREATE' | 'UPDATE' | 'WITHDRAW',
  id: string,
  actor: string,
  ip: string,
  diffJson: object,
): Promise<void> {
  try {
    await writeAuditLog({
      userEmail: actor,
      resourceType: 'ANNOUNCEMENT',
      resourceId: id,
      operation,
      diffJson,
      ipAddress: ip,
    });
  } catch {
    // an audit failure never blocks the operation
  }
}

export async function listAnnouncements(now = new Date()): Promise<Announcement[]> {
  const rows: Row[] = await db('announcements').orderBy('created_at', 'desc').select('*');
  return rows.map((r) => toApi(r, now));
}

export async function createAnnouncement(
  input: AnnouncementInput,
  actor: string,
  ip: string,
): Promise<Announcement> {
  const now = new Date();
  const id = uuidv4();
  const v = values(input);
  await db('announcements').insert({
    id,
    ...v,
    created_by: actor,
    created_at: now,
    updated_at: now,
    withdrawn_at: null,
  });
  const diff: Record<string, unknown> = {};
  for (const f of FIELDS) diff[f] = shown(v[f]);
  await audit('CREATE', id, actor, ip, diff);
  return toApi((await db('announcements').where({ id }).first()) as Row, now);
}

export async function updateAnnouncement(
  id: string,
  input: AnnouncementInput,
  actor: string,
  ip: string,
): Promise<Announcement> {
  const old = (await db('announcements').where({ id }).first()) as Row | undefined;
  if (!old) throw new Error('ANNOUNCEMENT_NOT_FOUND');
  if (old.withdrawn_at) throw new Error('ANNOUNCEMENT_WITHDRAWN');
  const v = values(input);
  const now = new Date();
  await db('announcements')
    .where({ id })
    .update({ ...v, updated_at: now });
  const diff: Record<string, unknown> = {};
  for (const f of FIELDS) {
    const a = old[f] instanceof Date ? (old[f] as Date).getTime() : old[f];
    const b = v[f] instanceof Date ? (v[f] as Date).getTime() : v[f];
    if (a !== b) diff[f] = shown(v[f]);
  }
  await audit('UPDATE', id, actor, ip, diff);
  return toApi((await db('announcements').where({ id }).first()) as Row, now);
}

/** Idempotent: an already withdrawn announcement is returned without a second audit entry. */
export async function withdrawAnnouncement(
  id: string,
  actor: string,
  ip: string,
): Promise<Announcement> {
  const old = (await db('announcements').where({ id }).first()) as Row | undefined;
  if (!old) throw new Error('ANNOUNCEMENT_NOT_FOUND');
  const now = new Date();
  if (old.withdrawn_at) return toApi(old, now);
  await db('announcements').where({ id }).update({ withdrawn_at: now, updated_at: now });
  await audit('WITHDRAW', id, actor, ip, {});
  return toApi((await db('announcements').where({ id }).first()) as Row, now);
}
