import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { resolveCurrentCenter } from '@/lib/centers';
import { sortNotices, toPublicNotice } from '@/lib/notices';
import { liveNoticesWhere, MAX_LIVE_NOTICES, PUBLIC_NOTICE_SELECT } from '@/lib/notices-server';

/**
 * GET /api/notices
 *
 * Live in-app notices for the caller's current center — the center's own
 * plus every all-centers notice — Urgent first. Read by the banner under
 * the navbar (`AppNotices`) and the Alerts page.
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

    const rows = await prisma.notice.findMany({
      where: liveNoticesWhere(center.id, new Date()),
      select: PUBLIC_NOTICE_SELECT,
      orderBy: { createdAt: 'desc' },
      take: MAX_LIVE_NOTICES,
    });

    return NextResponse.json(
      { centerId: center.id, notices: sortNotices(rows).map(toPublicNotice) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    console.error('Notices fetch error:', error);
    return NextResponse.json({ error: 'Failed to load notices' }, { status: 500 });
  }
}
