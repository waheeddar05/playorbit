import { NextRequest, NextResponse } from 'next/server';
import Razorpay from 'razorpay';
import { prisma } from '@/lib/prisma';
import { requireSuperAdmin } from '@/lib/adminAuth';

/**
 * POST /api/admin/centers/[id]/adopt-platform-razorpay   (super admin, TEMPORARY)
 *
 * One-off step before the env Razorpay fallback is removed. ABCA has no
 * keys of its own: it takes payments on the platform env keys
 * (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET), which are its merchant account.
 * This copies that pair onto a center row with no keys, after Razorpay
 * accepts it, so the secret never leaves the server.
 *
 * Body `{ expectKeyId }` must equal the env key id, so the route cannot
 * hand an unexpected account to a center. Delete this route together with
 * the fallback.
 */
type Params = { id: string };

export async function POST(req: NextRequest, ctx: { params: Promise<Params> }) {
  const session = await requireSuperAdmin(req);
  if (!session) return NextResponse.json({ error: 'Super admin required' }, { status: 403 });
  const { id } = await ctx.params;

  let body: { expectKeyId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    return NextResponse.json({ error: 'No platform Razorpay keys in env' }, { status: 400 });
  }
  if (typeof body.expectKeyId !== 'string' || body.expectKeyId !== keyId) {
    return NextResponse.json({ error: 'expectKeyId does not match the platform key' }, { status: 409 });
  }

  const center = await prisma.center.findUnique({
    where: { id },
    select: { id: true, slug: true, razorpayKeyId: true, razorpayKeySecret: true },
  });
  if (!center) return NextResponse.json({ error: 'Center not found' }, { status: 404 });
  if (center.razorpayKeyId || center.razorpayKeySecret) {
    return NextResponse.json({ error: 'Center already has its own Razorpay keys' }, { status: 409 });
  }

  // Prove the pair works before writing it anywhere (read-only call).
  try {
    await new Razorpay({ key_id: keyId, key_secret: keySecret }).orders.all({ count: 1 });
  } catch (err) {
    const e = err as { error?: { description?: string } } | null;
    return NextResponse.json(
      { error: `Razorpay rejected the platform keys: ${e?.error?.description ?? 'unknown error'}` },
      { status: 502 },
    );
  }

  const updated = await prisma.center.update({
    where: { id },
    data: { razorpayKeyId: keyId, razorpayKeySecret: keySecret },
    select: { id: true, slug: true, razorpayKeyId: true, razorpayKeySecret: true, razorpayWebhookSecret: true },
  });
  console.log(`[AdoptPlatformRazorpay] center=${updated.slug} keyId=${updated.razorpayKeyId} by=${session.id}`);

  return NextResponse.json({
    centerId: updated.id,
    slug: updated.slug,
    razorpayKeyId: updated.razorpayKeyId,
    keySecretSaved: updated.razorpayKeySecret === keySecret,
    webhookSecretSet: !!updated.razorpayWebhookSecret,
    verifiedWithRazorpay: true,
  });
}
