/**
 * @vitest-environment node
 *
 * POST /api/payments/verify for a center that has no Razorpay keys (cleared
 * mid-checkout). With no fallback account there is nothing to verify
 * against, and it isn't a bad signature: the payment must stay as it is so
 * recovery can finish it once keys are back, instead of being marked FAILED.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const paymentFindUnique = vi.fn();
const paymentUpdate = vi.fn();
const centerFindUnique = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: {
    payment: {
      findUnique: (a: unknown) => paymentFindUnique(a),
      update: (a: unknown) => paymentUpdate(a),
    },
    center: { findUnique: (a: unknown) => centerFindUnique(a) },
  },
}));
vi.mock('@/lib/auth', () => ({ getAuthenticatedUser: async () => ({ id: 'usr_1', email: null, name: 'P' }) }));
const claimCaptureAndBooking = vi.fn();
vi.mock('@/lib/payment-claim', () => ({
  claimCaptureAndBooking: (a: unknown) => claimCaptureAndBooking(a),
  releaseBookingLease: vi.fn(),
  newLeaseHolder: () => 'verify:test',
}));
vi.mock('@/app/api/slots/book-resource/route', () => ({
  executeResourceBooking: vi.fn(),
  ResourceBookingBodySchema: { safeParse: vi.fn() },
  ResourceBookingServiceError: class extends Error {},
}));
vi.mock('@/lib/resource-booking', () => ({ BookingResourceError: class extends Error {} }));
vi.mock('@/lib/package-purchase', () => ({ completePackagePurchase: vi.fn() }));
vi.mock('@/lib/payment-recovery', () => ({ markCaptureNeedsRecovery: vi.fn() }));
vi.mock('@/lib/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/policy', () => ({ isPolicyEnabled: vi.fn() }));
vi.mock('razorpay', () => ({ default: class {} }));

import type { NextRequest } from 'next/server';
import { POST } from '../verify/route';

const body = {
  razorpay_order_id: 'order_1',
  razorpay_payment_id: 'pay_rzp_1',
  razorpay_signature: 'sig',
  paymentId: 'pmt_1',
};
const req = () => ({ json: async () => body }) as unknown as NextRequest;

beforeEach(() => {
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_env');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'env_key_secret');
  for (const m of [paymentFindUnique, paymentUpdate, centerFindUnique, claimCaptureAndBooking]) m.mockReset();
  paymentFindUnique.mockResolvedValue({
    id: 'pmt_1', userId: 'usr_1', centerId: 'ctr_x', razorpayOrderId: 'order_1',
    status: 'CREATED', paymentType: 'SLOT_BOOKING', amount: 400, bookingIds: [],
  });
  centerFindUnique.mockResolvedValue({
    id: 'ctr_x', name: 'Center X',
    razorpayKeyId: null, razorpayKeySecret: null, razorpayWebhookSecret: null,
  });
});

describe('POST /api/payments/verify, center without keys', () => {
  it('answers 503 and leaves the payment untouched for recovery', async () => {
    const res = await POST(req());

    expect(res.status).toBe(503);
    expect(paymentUpdate).not.toHaveBeenCalled();
    expect(claimCaptureAndBooking).not.toHaveBeenCalled();
  });
});
