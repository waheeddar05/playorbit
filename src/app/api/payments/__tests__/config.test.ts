/**
 * @vitest-environment node
 *
 * GET /api/payments/config hands the checkout only the current center's own
 * Razorpay key id. A center without keys gets '' even when platform env keys
 * exist, so the client can never open a checkout on another account.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

// Set before any module loads: the old route captured the env key at import.
vi.hoisted(() => {
  process.env.RAZORPAY_KEY_ID = 'rzp_live_env';
  process.env.RAZORPAY_KEY_SECRET = 'env_key_secret';
  process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_live_env';
});

const centerFindUnique = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: {
    center: { findUnique: (a: unknown) => centerFindUnique(a) },
    cashPaymentUser: { findUnique: async () => null },
  },
}));
vi.mock('@/lib/auth', () => ({ getAuthenticatedUser: async () => ({ id: 'usr_1' }) }));
vi.mock('@/lib/centers', () => ({ resolveCurrentCenter: async () => ({ id: 'ctr_x', name: 'Center X' }) }));
vi.mock('@/lib/policy', () => ({
  isPolicyEnabled: async (key: string, _c: unknown, dflt = false) =>
    key === 'PAYMENT_GATEWAY_ENABLED' ? true : dflt,
  getPolicyValue: async () => null,
}));
vi.mock('razorpay', () => ({ default: class {} }));

import type { NextRequest } from 'next/server';
import { GET } from '../config/route';

const req = {} as NextRequest;

beforeEach(() => centerFindUnique.mockReset());
afterAll(() => {
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
  delete process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
});

describe('GET /api/payments/config', () => {
  it("returns no key for a center without keys, even with platform env keys set", async () => {
    centerFindUnique.mockResolvedValue({
      id: 'ctr_x', name: 'Center X', razorpayKeyId: null, razorpayKeySecret: null, razorpayWebhookSecret: null,
    });

    const data = await (await GET(req)).json();

    expect(data.paymentEnabled).toBe(true);
    expect(data.razorpayKeyId).toBe('');
  });

  it("returns the center's own key id", async () => {
    centerFindUnique.mockResolvedValue({
      id: 'ctr_x', name: 'Center X', razorpayKeyId: 'rzp_live_own', razorpayKeySecret: 's', razorpayWebhookSecret: null,
    });

    const data = await (await GET(req)).json();

    expect(data.razorpayKeyId).toBe('rzp_live_own');
  });
});
