/**
 * Server-side helpers for in-app notices (Prisma query shapes and the
 * admin serializer). The shared rules live in `./notices`, which stays
 * client-safe; this file is only imported by API routes.
 */

import type { NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { requireCenterAdmin } from '@/lib/adminAuth';
import { noticeStatus, normalizeTone, type AdminNotice } from '@/lib/notices';

/**
 * Who may post notices: full center admins and super admins, at the
 * current center. Moderators are turned away — a notice reaches every
 * player of the center, the same reach as Offers and Settings, which are
 * full-admin surfaces too. Returns null when the caller may not.
 */
export async function requireNoticeAdmin(req: NextRequest) {
  const auth = await requireCenterAdmin(req);
  if (!auth || auth.isModerator) return null;
  return auth;
}

/** Cap on how many live notices one center can push at a player at once. */
export const MAX_LIVE_NOTICES = 10;

/**
 * Rows read per tone before ranking. The live list is read tone by tone
 * and only then cut to MAX_LIVE_NOTICES, so a pile of newer Info notices
 * ("No end" ones accumulate) can never crowd out an older Urgent one.
 */
export const LIVE_NOTICES_PER_TONE = 50;

/**
 * Notices that start within this window ride along with the live ones,
 * so the app can show them the moment they start instead of on its next
 * refresh. The client keeps only what is live right now (`isNoticeLive`).
 */
export const UPCOMING_NOTICES_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_UPCOMING_NOTICES = 10;

/** Rows the user-facing API needs (no author, no audit fields). */
export const PUBLIC_NOTICE_SELECT = {
  id: true,
  centerId: true,
  title: true,
  message: true,
  tone: true,
  linkUrl: true,
  linkLabel: true,
  startsAt: true,
  endsAt: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.NoticeSelect;

export const ADMIN_NOTICE_SELECT = {
  ...PUBLIC_NOTICE_SELECT,
  isActive: true,
  createdBy: { select: { id: true, name: true } },
} as const satisfies Prisma.NoticeSelect;

type AdminNoticeRow = Prisma.NoticeGetPayload<{ select: typeof ADMIN_NOTICE_SELECT }>;

/**
 * Live notices for a center: its own plus every all-centers notice,
 * switched on, and inside their [startsAt, endsAt) window right now.
 */
export function liveNoticesWhere(centerId: string, now: Date): Prisma.NoticeWhereInput {
  return {
    isActive: true,
    OR: [{ centerId }, { centerId: null }],
    AND: [
      { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
      { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    ],
  };
}

/**
 * Switched-on notices for a center (own + all-centers) that start after
 * `now` and no later than `until`. Their end is after their start by
 * validation, so it needs no check here.
 */
export function upcomingNoticesWhere(centerId: string, now: Date, until: Date): Prisma.NoticeWhereInput {
  return {
    isActive: true,
    OR: [{ centerId }, { centerId: null }],
    startsAt: { gt: now, lte: until },
  };
}

export function toAdminNotice(row: AdminNoticeRow, now: Date, isSuperAdmin: boolean): AdminNotice {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    tone: normalizeTone(row.tone),
    linkUrl: row.linkUrl,
    linkLabel: row.linkLabel,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    isActive: row.isActive,
    status: noticeStatus(row, now),
    allCenters: row.centerId == null,
    canEdit: row.centerId != null || isSuperAdmin,
    createdBy: row.createdBy?.name ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
