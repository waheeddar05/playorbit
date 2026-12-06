/**
 * @vitest-environment node
 *
 * POST /api/payments/create-order charges only the current center's own
 * Razorpay account. A center without keys refuses (no platform fallback,
 * nothing charged), and a package is only sold by its own center.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const centerFindUnique = vi.fn();
const packageFindUnique = vi.fn();
const paymentCreate = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: {
    center: { findUnique: (a: unknown) => centerFindUnique(a) },
    package: { findUnique: (a: unknown) => packageFindUnique(a) },
    payment: { create: (a: unknown) => paymentCreate(a) },
  },
}));
vi.mock('@/lib/auth', () => ({ getAuthenticatedUser: async () => ({ id: 'usr_1', name: 'Player' }) }));
const resolveCurrentCenter = vi.fn();
vi.mock('@/lib/centers', () => ({ resolveCurrentCenter: (...a: unknown[]) => resolveCurrentCenter(...a) }));
vi.mock('@/lib/policy', () => ({ isPolicyEnabled: async () => true }));

const sdkConstructed = vi.fn();
const ordersCreate = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    orders = { create: (a: unknown) => ordersCreate(a) };
    constructor(opts: unknown) {
      sdkConstructed(opts);
    }
  },
}));

import type { NextRequest } from 'next/server';
import { POST } from '../create-order/route';

const ABCA = { id: 'ctr_abca', name: 'ABCA, Kharadi', themeColor: null };
const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest;
const packageBody = { type: 'PACKAGE_PURCHASE', amount: 2000, packageId: 'pkg_1' };

beforeEach(() => {
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_env');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'env_key_secret');
  vi.stubEnv('NEXT_PUBLIC_RAZORPAY_KEY_ID', 'rzp_live_env');
  for (const m of [centerFindUnique, packageFindUnique, paymentCreate, resolveCurrentCenter, sdkConstructed, ordersCreate]) m.mockReset();
  resolveCurrentCenter.mockResolvedValue(ABCA);
  ordersCreate.mockResolvedValue({ id: 'order_1', amount: 200000, currency: 'INR' });
  paymentCreate.mockResolvedValue({ id: 'pmt_1' });
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /api/payments/create-order', () => {
  it('refuses a center without its own keys instead of using the platform env keys', async () => {
    centerFindUnique.mockResolvedValue({
      id: 'ctr_abca', name: 'ABCA, Kharadi',
      razorpayKeyId: null, razorpayKeySecret: null, razorpayWebhookSecret: 'whsec',
    });
    packageFindUnique.mockResolvedValue({ id: 'pkg_1', centerId: 'ctr_abca', isActive: true, price: 2000 });

    const res = await POST(req(packageBody));

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'RAZORPAY_NOT_CONFIGURED' });
    expect(sdkConstructed).not.toHaveBeenCalled();
    expect(ordersCreate).not.toHaveBeenCalled();
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it("refuses to charge this center for another center's package", async () => {
    centerFindUnique.mockResolvedValue({
      id: 'ctr_abca', name: 'ABCA, Kharadi',
      razorpayKeyId: 'rzp_live_abca', razorpayKeySecret: 'abca_secret', razorpayWebhookSecret: null,
    });
    packageFindUnique.mockResolvedValue({ id: 'pkg_1', centerId: 'ctr_topplay', isActive: true, price: 2000 });

    const res = await POST(req(packageBody));

    expect(res.status).toBe(409);
    expect(ordersCreate).not.toHaveBeenCalled();
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it('refuses when the page was built for another center (switched in another tab)', async () => {
    centerFindUnique.mockResolvedValue({
      id: 'ctr_abca', name: 'ABCA, Kharadi',
      razorpayKeyId: 'rzp_live_abca', razorpayKeySecret: 'abca_secret', razorpayWebhookSecret: null,
    });

    const res = await POST(req({ ...packageBody, centerId: 'ctr_topplay' }));

    expect(res.status).toBe(409);
    expect(ordersCreate).not.toHaveBeenCalled();
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it('never stores client metadata on the payment, so it cannot plant a package, wallet or booking payload', async () => {
    centerFindUnique.mockResolvedValue({
      id: 'ctr_abca', name: 'ABCA, Kharadi',
      razorpayKeyId: 'rzp_live_abca', razorpayKeySecret: 'abca_secret', razorpayWebhookSecret: null,
    });
    packageFindUnique.mockResolvedValue({ id: 'pkg_1', centerId: 'ctr_abca', isActive: true, price: 2000 });

    const res = await POST(
      req({
        ...packageBody,
        centerId: 'ctr_abca',
        metadata: {
          packageId: 'pkg_expensive_elsewhere',
          walletDeduction: '5000',
          bookingPayload: '[{"forged":true}]',
          recovery: 'forged',
          note: 'kept in the Razorpay notes only',
        },
      }),
    );

    expect(res.status).toBe(200);
    const stored = paymentCreate.mock.calls[0][0].data.metadata;
    expect(stored).toMatchObject({ packageId: 'pkg_1', walletDeduction: 0 });
    expect(stored).not.toHaveProperty('bookingPayload');
    expect(stored).not.toHaveProperty('recovery');
    expect(stored).not.toHaveProperty('note');
    expect(ordersCreate.mock.calls[0][0].notes).toMatchObject({
      packageId: 'pkg_1',
      centerId: 'ctr_abca',
      note: 'kept in the Razorpay notes only',
    });
  });

  it("creates the order on the center's own account and returns its key id", async () => {
    centerFindUnique.mockResolvedValue({
      id: 'ctr_abca', name: 'ABCA, Kharadi',
      razorpayKeyId: 'rzp_live_abca_own', razorpayKeySecret: 'abca_own_secret', razorpayWebhookSecret: null,
    });
    packageFindUnique.mockResolvedValue({ id: 'pkg_1', centerId: 'ctr_abca', isActive: true, price: 2000 });

    const res = await POST(req(packageBody));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ orderId: 'order_1', keyId: 'rzp_live_abca_own', paymentId: 'pmt_1' });
    expect(sdkConstructed).toHaveBeenCalledWith({ key_id: 'rzp_live_abca_own', key_secret: 'abca_own_secret' });
    expect(paymentCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ centerId: 'ctr_abca', razorpayOrderId: 'order_1' }) }),
    );
  });
});
