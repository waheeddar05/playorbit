import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { NoticeInputSchema } from '@/lib/notices';
import { ADMIN_NOTICE_SELECT, requireNoticeAdmin, toAdminNotice } from '@/lib/notices-server';

/**
 * In-app notices for the current center (Admin → Notices).
 *
 *   GET  /api/admin/notices   This center's notices + all-centers ones
 *   POST /api/admin/notices   Post a notice
 *
 * Access: full center admins and super admins (`requireNoticeAdmin`).
 * An all-centers notice (`scope: 'ALL'`, stored as centerId NULL) can only
 * be posted or edited by a super admin; center admins see it read-only so
 * they know what their players are already being shown.
 */

export async function GET(req: NextRequest) {
  try {
    const auth = await requireNoticeAdmin(req);
    if (!auth) return NextResponse.json({ error: 'Admin access required' }, { status: 403 });

    const rows = await prisma.notice.findMany({
      where: { OR: [{ centerId: auth.center.id }, { centerId: null }] },
      select: ADMIN_NOTICE_SELECT,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    const now = new Date();
    return NextResponse.json({
      center: { id: auth.center.id, name: auth.center.name },
      isSuperAdmin: auth.user.isSuperAdmin,
      notices: rows.map((r) => toAdminNotice(r, now, auth.user.isSuperAdmin)),
    });
  } catch (error) {
    console.error('Admin notices list error:', error);
    return NextResponse.json({ error: 'Failed to load notices' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireNoticeAdmin(req);
    if (!auth) return NextResponse.json({ error: 'Admin access required' }, { status: 403 });

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const parsed = NoticeInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid notice', issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { scope, ...fields } = parsed.data;

    if (scope === 'ALL' && !auth.user.isSuperAdmin) {
      return NextResponse.json(
        { error: 'Only a super admin can post a notice to every center' },
        { status: 403 },
      );
    }

    const row = await prisma.notice.create({
      data: {
        ...fields,
        centerId: scope === 'ALL' ? null : auth.center.id,
        createdById: auth.user.id,
      },
      select: ADMIN_NOTICE_SELECT,
    });

    return NextResponse.json(toAdminNotice(row, new Date(), auth.user.isSuperAdmin), { status: 201 });
  } catch (error) {
    console.error('Admin notice create error:', error);
    return NextResponse.json({ error: 'Failed to post notice' }, { status: 500 });
  }
}
