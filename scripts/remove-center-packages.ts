/**
 * Remove every catalog package at one center — the bulk form of the
 * admin Packages → Remove button (DELETE /api/admin/packages/[id]).
 *
 *   npx tsx scripts/remove-center-packages.ts --center abca           # dry run
 *   npx tsx scripts/remove-center-packages.ts --center abca --apply   # write
 *
 * "Remove" never deletes a row: it sets isActive = false (off sale) and
 * stamps archivedAt (hidden from the admin catalog, can't be
 * re-activated). UserPackage / PackageBooking history and reports keep
 * pointing at the package. Custom packages assigned to one user
 * (isCustom) are left alone.
 *
 * The dry run lists each package with its purchase count and how many
 * customers still hold an active, unexpired copy — those customers can't
 * redeem it after removal, so check that number before --apply.
 */

import { prisma } from '../src/lib/prisma';

async function main() {
  const args = process.argv.slice(2);
  const centerFlag = args.indexOf('--center');
  const centerKey = centerFlag >= 0 ? args[centerFlag + 1] : undefined;
  const apply = args.includes('--apply');
  if (!centerKey || centerKey.startsWith('--')) {
    console.error('Usage: npx tsx scripts/remove-center-packages.ts --center <slug|id> [--apply]');
    process.exit(1);
  }

  const center = await prisma.center.findFirst({
    where: { OR: [{ slug: centerKey }, { id: centerKey }] },
    select: { id: true, slug: true, name: true },
  });
  if (!center) {
    console.error(`No center with slug or id "${centerKey}"`);
    process.exit(1);
  }

  const now = new Date();
  const packages = await prisma.package.findMany({
    where: { centerId: center.id, isCustom: false, archivedAt: null },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      name: true,
      isActive: true,
      _count: { select: { userPackages: true } },
      userPackages: {
        where: {
          status: 'ACTIVE',
          OR: [{ expiryDate: null }, { expiryDate: { gt: now } }],
        },
        select: { totalSessions: true, usedSessions: true },
      },
    },
  });

  console.log(`${center.name} (${center.slug}): ${packages.length} catalog package(s)\n`);
  let holders = 0;
  for (const p of packages) {
    const active = p.userPackages.filter((u) => u.totalSessions - u.usedSessions > 0).length;
    holders += active;
    console.log(
      `${p.isActive ? 'active  ' : 'inactive'}  ${p.name}  ·  ${p._count.userPackages} purchased  ·  ${active} holder(s) with sessions left  ·  ${p.id}`,
    );
  }
  console.log(`\nCustomers still holding sessions across these packages: ${holders}`);

  if (!apply) {
    console.log('\nDry run — nothing changed. Re-run with --apply to remove them.');
    return;
  }

  const result = await prisma.package.updateMany({
    where: { id: { in: packages.map((p) => p.id) }, archivedAt: null },
    data: { isActive: false, archivedAt: now },
  });
  console.log(`\nRemoved ${result.count} package(s) at ${center.name}.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
