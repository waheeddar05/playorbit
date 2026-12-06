/**
 * @vitest-environment node
 *
 * A Razorpay refund goes back through the account that captured the money
 * (Payment.centerId), never through whichever center the booking row names.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Booking } from '@prisma/client';

const initiateRefund = vi.fn();
vi.mock('@/lib/razorpay', () => ({
  initiateRefund: (a: unknown) => initiateRefund(a),
  RazorpayApiError: class extends Error {},
}));

const PAYMENT = {
  id: 'pmt_1',
  centerId: 'ctr_paid',
  razorpayPaymentId: 'pay_rzp_1',
  amount: 800,
  bookingIds: ['bk_1'],
  refundAmount: 0,
  status: 'CAPTURED',
  refunds: [] as unknown[],
};
const tx = { refund: { create: vi.fn(async () => ({ id: 'ref_1' })) }, payment: { update: vi.fn() } };
vi.mock('@/lib/prisma', () => ({
  prisma: {
    refund: { findMany: async () => [], create: vi.fn(async () => ({ id: 'ref_1' })) },
    payment: { findFirst: async () => PAYMENT, update: vi.fn() },
    booking: {
      update: vi.fn(),
      findUnique: async () => ({
        ...BOOKING,
        user: { id: 'usr_1', name: 'P', mobileNumber: null },
        packageBooking: null,
        refunds: [],
      }),
    },
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}));
vi.mock('@/lib/wallet', () => ({
  creditWallet: vi.fn(),
  getDefaultRefundMethod: async () => 'RAZORPAY',
  isWalletEnabled: async () => true,
}));
vi.mock('@/lib/notifications', () => ({ notifyWalletCredit: vi.fn(), notify: vi.fn(async () => undefined) }));
vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: async () => ({ id: 'adm_1', role: 'ADMIN', isSuperAdmin: true }),
  hasMembershipRole: () => true,
}));

const BOOKING = {
  id: 'bk_1',
  userId: 'usr_1',
  centerId: 'ctr_booking',
  price: 800,
  date: new Date('2026-12-10T00:00:00Z'),
  paymentMethod: 'ONLINE',
  paymentStatus: 'PAID',
} as unknown as Booking;

import type { NextRequest } from 'next/server';
import { processCancellationRefund } from '../booking-cancellation';
import { POST as adminRefund } from '@/app/api/admin/refund/route';

beforeEach(() => {
  initiateRefund.mockReset();
  initiateRefund.mockResolvedValue({ id: 'rfnd_1' });
});

describe('Razorpay refunds use the account that captured the payment', () => {
  it('on cancellation', async () => {
    await processCancellationRefund({
      booking: BOOKING,
      initiatedByUserId: 'adm_1',
      initiatedByName: 'Admin',
      requestedRefundMethod: 'RAZORPAY',
    });

    expect(initiateRefund).toHaveBeenCalledWith(
      expect.objectContaining({ centerId: 'ctr_paid', paymentId: 'pay_rzp_1', amount: 800 }),
    );
  });

  it('on an admin refund', async () => {
    const res = await adminRefund({
      json: async () => ({ bookingId: 'bk_1', refundAmount: 300, refundMethod: 'razorpay', reason: 'Rain' }),
    } as unknown as NextRequest);

    expect(res.status).toBe(200);
    expect(initiateRefund).toHaveBeenCalledWith(
      expect.objectContaining({ centerId: 'ctr_paid', paymentId: 'pay_rzp_1', amount: 300 }),
    );
  });
});
