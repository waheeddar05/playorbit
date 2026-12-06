import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { resolveCurrentCenter } from '@/lib/centers';
import {
  createRazorpayOrder,
  getCenterRazorpayCredentials,
  isPaymentEnabled,
  isSlotPaymentRequired,
  isPackagePaymentRequired,
  RazorpayNotConfiguredError,
} from '@/lib/razorpay';
import { getWalletBalance, isWalletEnabled } from '@/lib/wallet';

const NOT_CONFIGURED = (centerName: string) =>
  NextResponse.json(
    {
      error: `Online payment isn't set up for ${centerName} yet. Nothing was charged. Please contact the center.`,
      code: 'RAZORPAY_NOT_CONFIGURED',
    },
    { status: 503 },
  );

// POST /api/payments/create-order
export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Payments are center-scoped — bind the order to the user's current
    // center. The payment-gateway toggle is also center-scoped, so we
    // need the center before checking whether payments are enabled.
    const center = await resolveCurrentCenter(req, user);
    if (!center) {
      return NextResponse.json({ error: 'No center selected' }, { status: 400 });
    }

    const enabled = await isPaymentEnabled(center.id);
    if (!enabled) {
      return NextResponse.json({ error: 'Payment gateway is not enabled' }, { status: 400 });
    }

    // This center's own Razorpay account; there is no platform fallback, so
    // a center without keys refuses instead of charging into another
    // account. Resolved up front so the keyId returned to the client
    // matches the account that creates the order.
    const creds = await getCenterRazorpayCredentials(center.id);
    if (!creds) {
      console.error(`[CreateOrder] center=${center.id} has payments on but no Razorpay keys`);
      return NOT_CONFIGURED(center.name);
    }

    const body = await req.json();
    const { type, amount, packageId, slots, metadata, walletDeduction, bookingPayload, centerId } = body as {
      type: 'SLOT_BOOKING' | 'PACKAGE_PURCHASE';
      amount: number;
      packageId?: string;
      slots?: Array<{ date: string; startTime: string; endTime: string }>;
      metadata?: Record<string, string>;
      walletDeduction?: number;
      bookingPayload?: Record<string, unknown>[];
      /** The center the page was showing; differs from the cookie after a switch in another tab. */
      centerId?: string | null;
    };

    // The order is charged to the cookie's center. If the page was built for
    // a different center (switched in another tab, or the center was turned
    // off since), charging here would send the money to the wrong account.
    if (centerId && centerId !== center.id) {
      return NextResponse.json(
        { error: 'Your center changed since this page loaded. Reload the page and try again.' },
        { status: 409 },
      );
    }

    if (!type || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Invalid payment type or amount' }, { status: 400 });
    }
    if (
      walletDeduction !== undefined &&
      walletDeduction !== null &&
      (typeof walletDeduction !== 'number' || !Number.isFinite(walletDeduction) || walletDeduction < 0)
    ) {
      return NextResponse.json({ error: 'Invalid wallet amount' }, { status: 400 });
    }
    const walletPart = walletDeduction || 0;

    // Validate based on type
    if (type === 'PACKAGE_PURCHASE') {
      const required = await isPackagePaymentRequired(center.id);
      if (!required) {
        return NextResponse.json({ error: 'Payment not required for packages' }, { status: 400 });
      }
      if (!packageId) {
        return NextResponse.json({ error: 'packageId is required for package purchase' }, { status: 400 });
      }
      // Verify package exists and price matches (amount may be less than pkg.price if wallet is used)
      const pkg = await prisma.package.findUnique({ where: { id: packageId } });
      if (!pkg || !pkg.isActive) {
        return NextResponse.json({ error: 'Package not found or inactive' }, { status: 404 });
      }
      // The order is charged to the current center's account, so the
      // package must be that center's: never charge one center for another
      // center's package (e.g. a stale tab after switching centers).
      if (pkg.centerId !== center.id) {
        return NextResponse.json(
          { error: 'This package belongs to a different center. Switch to that center and try again.' },
          { status: 409 },
        );
      }
      // The online amount plus the wallet part must be exactly the package
      // price. Completion grants the package for whatever was paid, so
      // without this a tampered request could buy any package for ₹1.
      if (Math.round((amount + walletPart) * 100) !== Math.round(pkg.price * 100)) {
        return NextResponse.json(
          { error: "This package's price has changed. Reload the page and try again.", code: 'PRICE_MISMATCH' },
          { status: 409 },
        );
      }
      // The wallet part is collected when the payment completes. Check it
      // exists now, so nobody pays online for a package their wallet can't
      // finish.
      if (walletPart > 0) {
        const [walletOn, balance] = await Promise.all([
          isWalletEnabled(center.id),
          getWalletBalance(user.id, center.id),
        ]);
        if (!walletOn || balance < walletPart) {
          return NextResponse.json(
            { error: "Your wallet balance doesn't cover that part any more. Reload the page and try again." },
            { status: 409 },
          );
        }
      }
    }

    if (type === 'SLOT_BOOKING') {
      const required = await isSlotPaymentRequired(center.id);
      if (!required) {
        return NextResponse.json({ error: 'Payment not required for slot bookings' }, { status: 400 });
      }
      if (!slots || slots.length === 0) {
        return NextResponse.json({ error: 'Slot details required for booking payment' }, { status: 400 });
      }
    }

    console.log(`[CreateOrder user=${user.id} name=${user.name || 'N/A'}] type=${type} amount=₹${amount} slots=${slots?.length || 0} bookingPayload=${bookingPayload ? 'yes' : 'no'}`);

    // Generate receipt ID
    const receipt = `rcpt_${type === 'PACKAGE_PURCHASE' ? 'pkg' : 'slot'}_${Date.now()}`;

    // Create Razorpay order against the center's Razorpay account.
    const { order: razorpayOrder, keyId } = await createRazorpayOrder({
      centerId: center.id,
      amount,
      receipt,
      // Client metadata first, so it can never override what was checked.
      notes: {
        ...(metadata || {}),
        userId: user.id,
        type,
        ...(packageId ? { packageId } : {}),
      },
    });

    // Create Payment record in DB
    const payment = await prisma.payment.create({
      data: {
        centerId: center.id,
        userId: user.id,
        amount,
        currency: 'INR',
        status: 'CREATED',
        paymentType: type,
        razorpayOrderId: razorpayOrder.id,
        bookingIds: [],
        userPackageId: null,
        // Client metadata is never stored here. Completion and recovery read
        // packageId, walletDeduction, bookingPayload and recovery from this
        // field, so it holds only values the server set or checked.
        metadata: {
          receipt,
          packageId: packageId || null,
          slots: slots || null,
          walletDeduction: walletPart,
          ...(bookingPayload ? { bookingPayload: bookingPayload as unknown as Prisma.InputJsonValue } : {}),
        } as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({
      orderId: razorpayOrder.id,
      paymentId: payment.id,
      amount: razorpayOrder.amount, // in paise
      currency: razorpayOrder.currency,
      keyId,
      // Center identity for the Razorpay Checkout modal. Without this the
      // client falls back to a hardcoded merchant name, so a Toplay (or any
      // non-ABCA) booking would display "ABCA Cricket Academy" even though
      // the order is created against the center's own Razorpay account —
      // which reads as "it's using the wrong/env account".
      centerName: center.name,
      centerThemeColor: center.themeColor,
    });
  } catch (error) {
    if (error instanceof RazorpayNotConfiguredError) {
      console.error(`[CreateOrder] ${error.message}`);
      return NextResponse.json(
        { error: `${error.message} Nothing was charged.`, code: 'RAZORPAY_NOT_CONFIGURED' },
        { status: 503 },
      );
    }
    console.error('Create order error:', error);
    const message = error instanceof Error ? error.message : 'Failed to create payment order';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
