/**
 * @vitest-environment node
 *
 * POST /api/slots/book-resource at a center that requires online payment:
 * paymentMethod=CASH skips online payment only for super admins and people
 * the center lets pay cash. Anyone else gets 402 and no booking.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: {} }));
const getAuthenticatedUser = vi.fn();
vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: (...a: unknown[]) => getAuthenticatedUser(...a),
  hasMembershipRole: () => false,
}));
vi.mock('@/lib/centers', () => ({
  resolveCurrentCenter: async () => ({ id: 'ctr_x', name: 'Center X', bookingModel: 'RESOURCE_BASED' }),
}));
vi.mock('@/lib/razorpay', () => ({ isSlotPaymentRequired: async () => true }));
const canPayCash = vi.fn();
vi.mock('@/lib/cash-payment', () => ({ canPayCash: (...a: unknown[]) => canPayCash(...a) }));

import type { NextRequest } from 'next/server';
import { POST } from '../route';

const cashBooking = {
  slots: [{ date: '2026-12-10', startTime: '10:00', endTime: '10:30' }],
  category: 'MACHINE',
  playerName: 'Player',
  paymentMethod: 'CASH',
};
const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest;

beforeEach(() => {
  getAuthenticatedUser.mockReset();
  canPayCash.mockReset();
});

describe('book-resource cash gate', () => {
  it("refuses cash from someone the center doesn't let pay cash", async () => {
    getAuthenticatedUser.mockResolvedValue({ id: 'usr_1', role: 'USER', isSuperAdmin: false });
    canPayCash.mockResolvedValue(false);

    const res = await POST(req(cashBooking));

    expect(res.status).toBe(402);
    expect(canPayCash).toHaveBeenCalledWith('ctr_x', 'usr_1');
  });

  it('lets an allowed player past the payment gate', async () => {
    getAuthenticatedUser.mockResolvedValue({ id: 'usr_1', role: 'USER', isSuperAdmin: false });
    canPayCash.mockResolvedValue(true);

    const res = await POST(req(cashBooking));

    // Past the gate the real booking engine runs against an empty test DB
    // and fails; what matters is that the gate didn't answer 402.
    expect(res.status).not.toBe(402);
  });

  it('lets a super admin pay cash without a grant', async () => {
    getAuthenticatedUser.mockResolvedValue({ id: 'adm_1', role: 'ADMIN', isSuperAdmin: true });

    const res = await POST(req(cashBooking));

    expect(res.status).not.toBe(402);
    expect(canPayCash).not.toHaveBeenCalled();
  });

  it('still refuses an unpaid booking with no payment method', async () => {
    getAuthenticatedUser.mockResolvedValue({ id: 'usr_1', role: 'USER', isSuperAdmin: false });

    const res = await POST(req({ ...cashBooking, paymentMethod: undefined }));

    expect(res.status).toBe(402);
  });
});
