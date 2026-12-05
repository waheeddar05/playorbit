import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { resolveCurrentCenter } from '@/lib/centers';
import { sortNotices, toPublicNotice } from '@/lib/notices';
import {
  LIVE_NOTICES_PER_TONE,
  liveNoticesWhere,
  MAX_LIVE_NOTICES,
  MAX_UPCOMING_NOTICES,
  PUBLIC_NOTICE_SELECT,
  UPCOMING_NOTICES_WINDOW_MS,
  upcomingNoticesWhere,
} from '@/lib/notices-server';

/**
 * GET /api/notices
 *
 * In-app notices for the caller's current center — the center's own plus
 * every all-centers notice. Read by the banner under the navbar
 * (`AppNotices`) and the Alerts page.
 *
 * `notices` holds the live ones, Urgent first, at most MAX_LIVE_NOTICES,
 * followed by those starting within the next 24 hours so the app can show
 * them on time. Clients must keep only what is live (`isNoticeLive`); the
 * client store does.
 *
 * Notices are public facility news, so the handler doesn't insist on a
 * user (the middleware already keeps signed-out visitors out of /api);
 * the user only steers which center is "current". `no-store` so an admin
 * switching a notice off takes effect on the next app open.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    const center = await resolveCurrentCenter(req, user);
    if (!center) {
      return NextResponse.json(
        { centerId: null, notices: [] },
        { headers: { 'Cache-Control': 'private, no-store' } },
      );
    }

    const now = new Date();
    const live = liveNoticesWhere(center.id, now);
    // Read tone by tone, then rank and cut: a single "newest N" query let
    // newer Info notices push an older Urgent one out of the list.
    const liveOfTone = (tone: string | { notIn: string[] }) =>
      prisma.notice.findMany({
        where: { AND: [live, { tone }] },
        select: PUBLIC_NOTICE_SELECT,
        orderBy: { createdAt: 'desc' },
        take: LIVE_NOTICES_PER_TONE,
      });

    const [urgent, important, other, upcoming] = await Promise.all([
      liveOfTone('URGENT'),
      liveOfTone('IMPORTANT'),
      liveOfTone({ notIn: ['URGENT', 'IMPORTANT'] }),
      prisma.notice.findMany({
        where: upcomingNoticesWhere(center.id, now, new Date(now.getTime() + UPCOMING_NOTICES_WINDOW_MS)),
        select: PUBLIC_NOTICE_SELECT,
        orderBy: { startsAt: 'asc' },
        take: MAX_UPCOMING_NOTICES,
      }),
    ]);

    const rows = [...sortNotices([...urgent, ...important, ...other]).slice(0, MAX_LIVE_NOTICES), ...upcoming];

    return NextResponse.json(
      { centerId: center.id, notices: rows.map(toPublicNotice) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    console.error('Notices fetch error:', error);
    return NextResponse.json({ error: 'Failed to load notices' }, { status: 500 });
  }
}
