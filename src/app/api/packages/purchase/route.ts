import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { debitWallet, isWalletEnabled, getWalletBalance } from '@/lib/wallet';
import { isPaymentEnabled, isPackagePaymentRequired } from '@/lib/razorpay';

// POST /api/packages/purchase - Purchase a package
export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const { packageId, paymentMethod, walletDeduction } = body;

    console.log('Package purchase request body:', body);

    if (!packageId) {
      return NextResponse.json({ error: 'packageId is required' }, { status: 400 });
    }

    const pkg = await prisma.package.findUnique({ where: { id: packageId } });
    if (!pkg) {
      console.log('Package not found:', packageId);
      return NextResponse.json({ error: 'Package not found' }, { status: 404 });
    }
    if (!pkg.isActive) {
      console.log('Package not active:', packageId);
      return NextResponse.json({ error: 'Package is not available' }, { status: 400 });
    }

    // This route takes no online payment. Where the package's own center
    // requires one, it may only finish a purchase the wallet pays in full;
    // everything else goes through create-order and Razorpay. Without this
    // check, any signed-in user could take a paid package for free, and so
    // could the packages page when its payment settings failed to load.
    const [gatewayOn, packagePaymentRequired] = await Promise.all([
      isPaymentEnabled(pkg.centerId),
      isPackagePaymentRequired(pkg.centerId),
    ]);
    const onlinePaymentRequired = gatewayOn && packagePaymentRequired;
    if (onlinePaymentRequired) {
      const walletOnly = paymentMethod === 'WALLET' && typeof walletDeduction === 'number';
      if (!walletOnly) {
        return NextResponse.json(
          { error: 'This package has to be paid for online. Nothing was charged.', code: 'PAYMENT_REQUIRED' },
          { status: 402 },
        );
      }
      // The page sends the price it showed; a different amount means the
      // price changed since (or a tampered request).
      if (Math.round(walletDeduction * 100) !== Math.round(pkg.price * 100)) {
        return NextResponse.json(
          { error: "This package's price has changed. Reload the page and try again.", code: 'PRICE_MISMATCH' },
          { status: 409 },
        );
      }
    }
    // Where online payment is required the wallet pays exactly the price.
    const walletAmount: number = onlinePaymentRequired ? pkg.price : walletDeduction;

    // Users may buy the same package any number of times — each purchase is
    // a separate UserPackage with its own validity and session balance.
    const now = new Date();

    console.log(`Creating UserPackage for user ${user.id}, package ${pkg.id}`);
    const userPackage = await prisma.userPackage.create({
      data: {
        userId: user.id,
        packageId: pkg.id,
        totalSessions: pkg.totalSessions,
        usedSessions: 0,
        status: 'ACTIVE',
        amountPaid: pkg.price,
        createdAt: now,
      },
      include: { package: true },
    });
    console.log('UserPackage created:', userPackage.id);

    // Handle wallet payment if requested. Wallets are center-scoped, so
    // we use the package's own center (Package.centerId) — purchasing a
    // Toplay package debits a Toplay wallet, ABCA package debits ABCA.
    if (paymentMethod === 'WALLET' && walletAmount && walletAmount > 0) {
      console.log(`Processing wallet deduction: ${walletAmount} for center ${pkg.centerId}`);
      try {
        const walletEnabled = await isWalletEnabled(pkg.centerId);
        if (!walletEnabled) {
          console.log('Wallet not enabled for center:', pkg.centerId);
          // Rollback
          await prisma.userPackage.delete({ where: { id: userPackage.id } });
          return NextResponse.json({ error: 'Wallet is not enabled' }, { status: 400 });
        }

        const balance = await getWalletBalance(user.id, pkg.centerId);
        if (balance < walletAmount) {
          console.log(`Insufficient wallet balance. Balance: ${balance}, Required: ${walletAmount}`);
          // Rollback
          await prisma.userPackage.delete({ where: { id: userPackage.id } });
          return NextResponse.json({ error: 'Insufficient wallet balance' }, { status: 400 });
        }

        await debitWallet(
          user.id,
          pkg.centerId,
          walletAmount,
          'DEBIT_BOOKING',
          `Package purchase: ${pkg.name}`,
          userPackage.id,
        );
        console.log('Wallet deduction successful');
      } catch (err) {
        console.error('Wallet payment flow failed:', err);
        // Attempt rollback if package still exists
        try {
          await prisma.userPackage.delete({ where: { id: userPackage.id } });
          console.log('Successfully rolled back UserPackage creation after wallet flow failure');
        } catch (rollbackErr) {
          // It might already be deleted in one of the blocks above
          console.log('Note: UserPackage rollback during catch may have already been handled');
        }
        const msg = err instanceof Error ? err.message : 'Wallet payment failed';
        return NextResponse.json({ error: msg }, { status: 400 });
      }
    }

    return NextResponse.json(userPackage, { status: 201 });
    } catch (err) {
    console.error('Outer package purchase error:', err);
    let errorMessage = 'Internal server error';
    const status = 500;

    if (err instanceof Error) {
      errorMessage = err.message;
      // If it's a Prisma error, we might want to be more specific or hide details
      if (err.message.includes('Prisma')) {
        console.error('Prisma specific error:', err);
      }
    }

    return NextResponse.json({ error: errorMessage }, { status });
  }
}
