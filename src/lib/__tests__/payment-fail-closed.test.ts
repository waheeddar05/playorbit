/**
 * Payment checks fail closed: a lookup error must never read as "payment
 * not required", and cash skips online payment only for people allowed to
 * pay cash.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const isPolicyEnabled = vi.fn();
const cashGrant = vi.fn();
vi.mock('@/lib/policy', () => ({ isPolicyEnabled: (...a: unknown[]) => isPolicyEnabled(...a) }));
vi.mock('@/lib/prisma', () => ({
  prisma: { cashPaymentUser: { findUnique: (a: unknown) => cashGrant(a) } },
}));
vi.mock('razorpay', () => ({ default: class {} }));

import { isPaymentEnabled, isSlotPaymentRequired, isPackagePaymentRequired } from '../razorpay';
import { canPayCash } from '../cash-payment';

beforeEach(() => {
  isPolicyEnabled.mockReset();
  cashGrant.mockReset();
});

describe('payment flags', () => {
  it('propagate a failed lookup instead of answering "not required"', async () => {
    isPolicyEnabled.mockRejectedValue(new Error('db down'));

    await expect(isPaymentEnabled('ctr_x')).rejects.toThrow('db down');
    await expect(isSlotPaymentRequired('ctr_x')).rejects.toThrow('db down');
    await expect(isPackagePaymentRequired('ctr_x')).rejects.toThrow('db down');
  });

  it('read the center policy', async () => {
    isPolicyEnabled.mockResolvedValue(true);

    expect(await isSlotPaymentRequired('ctr_x')).toBe(true);
    expect(isPolicyEnabled).toHaveBeenCalledWith('SLOT_PAYMENT_REQUIRED', 'ctr_x');
  });
});

describe('canPayCash', () => {
  it('allows cash when the center allows it', async () => {
    isPolicyEnabled.mockResolvedValue(true);

    expect(await canPayCash('ctr_x', 'usr_1')).toBe(true);
    expect(isPolicyEnabled).toHaveBeenCalledWith('CASH_PAYMENT_ENABLED', 'ctr_x');
  });

  it('allows cash for a user granted it at that center', async () => {
    isPolicyEnabled.mockResolvedValue(false);
    cashGrant.mockResolvedValue({ id: 'cpu_1' });

    expect(await canPayCash('ctr_x', 'usr_1')).toBe(true);
    expect(cashGrant).toHaveBeenCalledWith(
      expect.objectContaining({ where: { centerId_userId: { centerId: 'ctr_x', userId: 'usr_1' } } }),
    );
  });

  it('refuses cash otherwise', async () => {
    isPolicyEnabled.mockResolvedValue(false);
    cashGrant.mockResolvedValue(null);

    expect(await canPayCash('ctr_x', 'usr_1')).toBe(false);
  });
});
