import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { listUserCenters, resolveCurrentCenter, CENTER_COOKIE } from '@/lib/centers';
import { sanitizeApiError } from '@/lib/api-errors';

/**
 * GET /api/centers/me[?audience=admin]
 *
 * Returns the centers visible to the current user, plus the currently-
 * selected center based on cookie/query/default resolution.
 *
 * audience=user (default) — every active center. Used by the public
 *   user-side selector (in the Navbar). Centers are public; permissions
 *   are enforced per-route.
 * audience=admin — only the active centers where the current user can open
 *   the admin panel: an ADMIN or MODERATOR membership (super admins still
 *   see every active center). Used by the admin sidebar switcher so an ABCA
 *   admin can't accidentally start editing Toplay's data via a cookie flip.
 *
 * Both audiences also return `currentCenter`, the center this request
 * resolved to, which may sit outside `centers` (an admin on a center they
 * don't run, a super admin on an inactive one). Switchers name it from
 * here rather than showing some other center in its place.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    const audience = new URL(req.url).searchParams.get('audience') === 'admin' ? 'admin' : 'user';

    const centers =
      audience === 'admin'
        ? await listAdminCenters(user)
        : await listUserCenters(user);
    const current = await resolveCurrentCenter(req, user);

    const adminCenterIds = user
      ? user.centerMemberships.filter((m) => m.role === 'ADMIN').map((m) => m.centerId)
      : [];
    // Centers where the user is a MODERATOR (restricted admin). Drives the
    // user-side "Admin" entry button — moderators reach the admin panel the
    // same way admins do, they just see a reduced set of surfaces there.
    const moderatorCenterIds = user
      ? user.centerMemberships.filter((m) => m.role === 'MODERATOR').map((m) => m.centerId)
      : [];
    const staffCenterIds = user
      ? user.centerMemberships
          .filter((m) => m.role === 'OPERATOR' || m.role === 'COACH' || m.role === 'SIDEARM_SPECIALIST')
          .map((m) => m.centerId)
      : [];
    // Centers where the user is specifically a sidearm specialist — drives
    // the user-side "Sidearm" tab, which lets them manage their own
    // availability.
    const sidearmCenterIds = user
      ? user.centerMemberships
          .filter((m) => m.role === 'SIDEARM_SPECIALIST')
          .map((m) => m.centerId)
      : [];
    // Centers where the user is specifically a coach — drives the
    // user-side "Personal Coach" tab, mirroring sidearmCenterIds.
    const coachCenterIds = user
      ? user.centerMemberships
          .filter((m) => m.role === 'COACH')
          .map((m) => m.centerId)
      : [];

    return NextResponse.json({
      user: user
        ? {
            id: user.id,
            role: user.role,
            isSuperAdmin: user.isSuperAdmin,
            adminCenterIds,
            moderatorCenterIds,
            staffCenterIds,
            sidearmCenterIds,
            coachCenterIds,
          }
        : null,
      centers,
      currentCenterId: current?.id ?? null,
      currentCenter: current
        ? {
            id: current.id,
            slug: current.slug,
            name: current.name,
            shortName: current.shortName,
            isActive: current.isActive,
            bookingModel: current.bookingModel,
          }
        : null,
      cookieName: CENTER_COOKIE,
    });
  } catch (error) {
    // Critical path — when this 500s, the user app blanks out. Sanitize
    // (so a Neon cold-start stack trace doesn't leak) and return a
    // graceful empty payload so the client just shows the loading state
    // and retries on its own.
    const { message, status } = sanitizeApiError(
      error,
      'centers.me',
      'Could not load centers. Please try again.',
    );
    return NextResponse.json({ error: message }, { status });
  }
}

/**
 * Centers the current user can open the admin panel at:
 *   - super admins → every active center
 *   - admins and moderators → the centers where they hold an ADMIN or
 *     MODERATOR membership (moderators are restricted admins: the user-side
 *     Admin button and requireCenterAdmin let them in too)
 *   - everyone else → empty list (admin sidebar will hide the switcher)
 */
async function listAdminCenters(user: Awaited<ReturnType<typeof getAuthenticatedUser>>) {
  if (!user) return [];
  if (user.isSuperAdmin) {
    return prisma.center.findMany({
      where: { isActive: true },
      orderBy: { displayOrder: 'asc' },
      select: { id: true, slug: true, name: true, shortName: true, isActive: true, bookingModel: true },
    });
  }
  const panelCenterIds = [
    ...new Set(
      user.centerMemberships
        .filter((m) => m.role === 'ADMIN' || m.role === 'MODERATOR')
        .map((m) => m.centerId),
    ),
  ];
  if (panelCenterIds.length === 0) return [];
  return prisma.center.findMany({
    where: { id: { in: panelCenterIds }, isActive: true },
    orderBy: { displayOrder: 'asc' },
    select: { id: true, slug: true, name: true, shortName: true, isActive: true, bookingModel: true },
  });
}
