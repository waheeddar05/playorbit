import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { NoticePatchSchema } from '@/lib/notices';
import { ADMIN_NOTICE_SELECT, requireNoticeAdmin, toAdminNotice } from '@/lib/notices-server';

/**
 * PATCH  /api/admin/notices/[id]   Edit a notice (any subset of fields)
 * DELETE /api/admin/notices/[id]   Delete a notice
 *
 * Both verbs re-read the row and check it belongs to the caller's current
 * center — the id alone must never reach another center's notices. An
 * all-centers notice (centerId NULL) is super-admin only; a center admin
 * gets a 404 for it, the same as for a row that doesn't exist.
 *
 * PATCH is partial: keys left out keep their stored value (switching a
 * notice off sends just `{ isActive: false }`); null or "" clears an
 * optional field.
 */

type Params = { id: string };

async function loadEditable(
  id: string,
  auth: NonNullable<Awaited<ReturnType<typeof requireNoticeAdmin>>>,
) {
  const existing = await prisma.notice.findUnique({
    where: { id },
    select: { id: true, centerId: true, startsAt: true, endsAt: true },
  });
  if (!existing) return null;
  if (existing.centerId === null) return auth.user.isSuperAdmin ? existing : null;
  return existing.centerId === auth.center.id ? existing : null;
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<Params> }) {
  try {
    const auth = await requireNoticeAdmin(req);
    if (!auth) return NextResponse.json({ error: 'Admin access required' }, { status: 403 });

    const { id } = await ctx.params;
    const existing = await loadEditable(id, auth);
    if (!existing) return NextResponse.json({ error: 'Notice not found' }, { status: 404 });

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const parsed = NoticePatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid notice', issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { scope, ...fields } = parsed.data;

    // The schema only sees the dates that were sent; check the order
    // against what the row will hold after the edit.
    const startsAt = fields.startsAt !== undefined ? fields.startsAt : existing.startsAt;
    const endsAt = fields.endsAt !== undefined ? fields.endsAt : existing.endsAt;
    if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) {
      return NextResponse.json({ error: 'End must be after start' }, { status: 400 });
    }

    let centerId: string | null | undefined;
    if (scope !== undefined) {
      if (!auth.user.isSuperAdmin) {
        // A center admin can't widen a notice to every center, and only
        // ever edits their own center's notices, so CENTER is a no-op.
        if (scope === 'ALL') {
          return NextResponse.json(
            { error: 'Only a super admin can show a notice at every center' },
            { status: 403 },
          );
        }
      } else {
        centerId = scope === 'ALL' ? null : auth.center.id;
      }
    }

    const row = await prisma.notice.update({
      where: { id },
      data: { ...fields, ...(centerId !== undefined ? { centerId } : {}) },
      select: ADMIN_NOTICE_SELECT,
    });

    return NextResponse.json(toAdminNotice(row, new Date(), auth.user.isSuperAdmin));
  } catch (error) {
    console.error('Admin notice update error:', error);
    return NextResponse.json({ error: 'Failed to update notice' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<Params> }) {
  try {
    const auth = await requireNoticeAdmin(req);
    if (!auth) return NextResponse.json({ error: 'Admin access required' }, { status: 403 });

    const { id } = await ctx.params;
    const existing = await loadEditable(id, auth);
    if (!existing) return NextResponse.json({ error: 'Notice not found' }, { status: 404 });

    await prisma.notice.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Admin notice delete error:', error);
    return NextResponse.json({ error: 'Failed to delete notice' }, { status: 500 });
  }
}
