import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCenterAdmin } from '@/lib/adminAuth';

// DELETE /api/admin/packages/[id]
//
// Removes a package from the admin's current center. The row is never
// deleted: UserPackage / PackageBooking history and the package reports
// point at it. Removing takes it off sale (`isActive = false`), stamps
// `archivedAt` so it drops out of the admin catalog, and blocks it from
// being re-activated. Customers who still hold sessions on it can't
// redeem them any more (same as an inactive package), so the response
// reports how many active holders there were for the toast.
//
// Responds with `{ removed: true, activeHolders }`.
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const admin = await requireCenterAdmin(req);
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (admin.isModerator) {
    return NextResponse.json({ error: 'Moderators cannot modify packages.' }, { status: 403 });
  }

  const { id } = await ctx.params;
  const pkg = await prisma.package.findUnique({ where: { id } });
  // Scope to the admin's current center so a package id from another
  // center can't be removed through this one.
  if (!pkg || pkg.centerId !== admin.center.id) {
    return NextResponse.json({ error: 'Package not found at this center' }, { status: 404 });
  }

  const [, activeHolders] = await prisma.$transaction([
    prisma.package.update({
      where: { id },
      data: { isActive: false, archivedAt: pkg.archivedAt ?? new Date() },
    }),
    prisma.userPackage.count({
      where: {
        packageId: id,
        status: 'ACTIVE',
        OR: [{ expiryDate: null }, { expiryDate: { gt: new Date() } }],
      },
    }),
  ]);

  return NextResponse.json({ removed: true, activeHolders });
}
