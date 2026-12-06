/**
 * @vitest-environment node
 *
 * POST /api/webhooks/razorpay trusts an event only when the secret of the
 * center that owns the payment verifies it. There is no platform fallback
 * secret, and events PlayOrbit has nothing to do with are acknowledged with
 * 200 so Razorpay doesn't retry them and disable the webhook.
 */
import crypto from 'crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const paymentFindFirst = vi.fn();
const centerFindUnique = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: {
    payment: { findFirst: (args: unknown) => paymentFindFirst(args) },
    center: { findUnique: (args: unknown) => centerFindUnique(args) },
  },
}));

const claimCaptureAndBooking = vi.fn();
const claimBookingLease = vi.fn();
vi.mock('@/lib/payment-claim', () => ({
  claimCaptureAndBooking: (a: unknown) => claimCaptureAndBooking(a),
  claimBookingLease: (a: unknown) => claimBookingLease(a),
  releaseBookingLease: vi.fn(),
  waitForFulfilment: vi.fn(),
  newLeaseHolder: () => 'webhook:test',
}));
vi.mock('@/app/api/slots/book-resource/route', () => ({
  executeResourceBooking: vi.fn(),
  ResourceBookingBodySchema: { safeParse: vi.fn() },
}));
vi.mock('@/lib/package-purchase', () => ({ completePackagePurchase: vi.fn() }));
vi.mock('@/lib/policy', () => ({ isPolicyEnabled: vi.fn() }));
vi.mock('razorpay', () => ({ default: class {} }));

import type { NextRequest } from 'next/server';
import { POST } from '../route';

const CENTER_SECRET = 'center_webhook_secret';
const ENV_SECRET = 'env_webhook_secret';

function event(orderId: string | null, type = 'payment.captured') {
  return JSON.stringify({
    entity: 'event',
    event: type,
    payload: { payment: { entity: { id: 'pay_rzp_1', ...(orderId ? { order_id: orderId } : {}) } } },
  });
}

function request(body: string, secret: string) {
  const signature = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return {
    text: async () => body,
    headers: new Headers({ 'x-razorpay-signature': signature }),
  } as unknown as NextRequest;
}

const paymentRow = {
  id: 'pmt_1',
  centerId: 'ctr_abca',
  userId: 'usr_1',
  status: 'CREATED',
  paymentType: 'SLOT_BOOKING',
  bookingIds: [],
};

beforeEach(() => {
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', ENV_SECRET);
  paymentFindFirst.mockReset();
  centerFindUnique.mockReset();
  claimCaptureAndBooking.mockReset();
  claimBookingLease.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /api/webhooks/razorpay', () => {
  it('acknowledges an event with no order and does nothing', async () => {
    const res = await POST(request(event(null), 'anything'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ignored', reason: 'no_order' });
    expect(paymentFindFirst).not.toHaveBeenCalled();
  });

  it("acknowledges an order PlayOrbit didn't create and does nothing", async () => {
    paymentFindFirst.mockResolvedValue(null);

    const res = await POST(request(event('order_unknown'), 'anything'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'no_record' });
    expect(centerFindUnique).not.toHaveBeenCalled();
  });

  it('refuses to fall back to the env secret when the center has none', async () => {
    paymentFindFirst.mockResolvedValue(paymentRow);
    centerFindUnique.mockResolvedValue({ razorpayWebhookSecret: null });

    const res = await POST(request(event('order_1'), ENV_SECRET));

    expect(res.status).toBe(500);
    expect(claimCaptureAndBooking).not.toHaveBeenCalled();
    expect(claimBookingLease).not.toHaveBeenCalled();
  });

  it("rejects an event signed with the env secret instead of the center's", async () => {
    paymentFindFirst.mockResolvedValue(paymentRow);
    centerFindUnique.mockResolvedValue({ razorpayWebhookSecret: CENTER_SECRET });

    const res = await POST(request(event('order_1'), ENV_SECRET));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid signature' });
    expect(claimCaptureAndBooking).not.toHaveBeenCalled();
  });

  it("verifies with the owning center's secret", async () => {
    paymentFindFirst.mockResolvedValue(paymentRow);
    centerFindUnique.mockResolvedValue({ razorpayWebhookSecret: CENTER_SECRET });

    const res = await POST(request(event('order_1', 'payment.failed'), CENTER_SECRET));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ignored', event: 'payment.failed' });
    expect(centerFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ctr_abca' } }),
    );
  });

  it('acts on a verified capture (claims the payment)', async () => {
    paymentFindFirst.mockResolvedValue(paymentRow);
    centerFindUnique.mockResolvedValue({ razorpayWebhookSecret: CENTER_SECRET });
    claimCaptureAndBooking.mockResolvedValue({ outcome: 'lost' });

    const res = await POST(request(event('order_1'), CENTER_SECRET));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'claim_lost_to_verify' });
    expect(claimCaptureAndBooking).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: 'pmt_1', razorpayPaymentId: 'pay_rzp_1' }),
    );
  });
});
