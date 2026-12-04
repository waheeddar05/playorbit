import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCenterAdminForCenter } from '@/lib/adminAuth';
import { z } from 'zod';

// Three surfaces only (Astro Turf, Cement, Natural Turf). 'TURF' is
// dropped from incoming validation; old rows that still hold it stay
// readable but can't be re-saved with that value.
const PitchTypeEnum = z.enum(['ASTRO', 'CEMENT', 'NATURAL']);
const BallTypeEnum = z.enum(['TENNIS', 'LEATHER', 'MACHINE']);

const MachinePatchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  shortName: z.string().max(60).optional().nullable(),
  resourceId: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
  displayOrder: z.number().int().optional(),
  /** Per-machine pitch compatibility — drives the user-facing chip row.
   *  Empty means "no pitch picker shown". Replaces the legacy global
   *  MACHINE_PITCH_CONFIG policy for any new center. */
  supportedPitchTypes: z.array(PitchTypeEnum).optional(),
  /** Per-machine ball compatibility (e.g. Yantra → leather + machine). */
  supportedBallTypes: z.array(BallTypeEnum).optional(),
  metadata: z.record(z.string(), z.unknown()).optional().nullable(),
});

type Params = { id: string; machineId: string };

export async function PATCH(req: NextRequest, ctx: { params: Promise<Params> }) {
  const { id: centerId, machineId } = await ctx.params;
  const ctxAuth = await requireCenterAdminForCenter(req, centerId);
  if (!ctxAuth) return NextResponse.json({ error: 'Admin required' }, { status: 403 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = MachinePatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', issues: parsed.error.issues }, { status: 400 });
  }

  // Confirm machine belongs to this center, and resource (if changing) belongs too.
  const machine = await prisma.machine.findUnique({ where: { id: machineId } });
  if (!machine || machine.centerId !== centerId) {
    return NextResponse.json({ error: 'Machine not found at this center' }, { status: 404 });
  }
  // A removed machine is gone from the center for good; it must not come
  // back through a stale admin tab's Activate / Edit.
  if (machine.archivedAt) {
    return NextResponse.json({ error: 'This machine was removed from the center' }, { status: 409 });
  }
  if (parsed.data.resourceId) {
    const resource = await prisma.resource.findUnique({ where: { id: parsed.data.resourceId } });
    if (!resource || resource.centerId !== centerId) {
      return NextResponse.json({ error: 'Resource does not belong to this center' }, { status: 400 });
    }
  }

  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed.data)) {
    data[k] = v === '' ? null : v;
  }

  const updated = await prisma.machine.update({
    where: { id: machineId },
    data,
    include: {
      machineType: { select: { id: true, code: true, name: true, ballType: true, imageUrl: true } },
      resource: { select: { id: true, name: true, type: true } },
    },
  });
  return NextResponse.json(updated);
}

/**
 * DELETE /api/admin/centers/[id]/machines/[machineId]
 *   → deactivate (default; what the Deactivate button and older cached
 *     admin bundles send). Reversible with PATCH { isActive: true }.
 * DELETE …?remove=true
 *   → remove the machine from the center. Deactivates it and stamps
 *     `archivedAt`, so it leaves the admin list and can't be re-activated.
 *
 * Neither path deletes the row: bookings (`assignedMachineId`), packages
 * pinned to it (`machineRowId`) and reports still point at it, and a hard
 * delete would null those links and rewrite history.
 */
export async function DELETE(req: NextRequest, ctx: { params: Promise<Params> }) {
  const { id: centerId, machineId } = await ctx.params;
  const ctxAuth = await requireCenterAdminForCenter(req, centerId);
  if (!ctxAuth) return NextResponse.json({ error: 'Admin required' }, { status: 403 });
  const machine = await prisma.machine.findUnique({ where: { id: machineId } });
  if (!machine || machine.centerId !== centerId) {
    return NextResponse.json({ error: 'Machine not found at this center' }, { status: 404 });
  }

  const remove = new URL(req.url).searchParams.get('remove') === 'true';
  const updated = await prisma.machine.update({
    where: { id: machineId },
    data: remove
      ? { isActive: false, archivedAt: machine.archivedAt ?? new Date() }
      : { isActive: false },
  });
  return NextResponse.json({
    id: updated.id,
    isActive: updated.isActive,
    removed: updated.archivedAt !== null,
  });
}
