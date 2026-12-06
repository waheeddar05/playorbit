/**
 * @vitest-environment node
 *
 * POST /api/packages/purchase takes no online payment, so where the
 * package's center requires one it may only finish a purchase the wallet
 * pays in full. It used to grant any paid package for free.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const packageFindUnique = vi.fn();
const userPackageCreate = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: {
    package: { findUnique: (a: unknown) => packageFindUnique(a) },
    userPackage: { create: (a: unknown) => userPackageCreate(a), delete: vi.fn() },
  },
}));
vi.mock('@/lib/auth', () => ({ getAuthenticatedUser: async () => ({ id: 'usr_1' }) }));
const debitWallet = vi.fn();
vi.mock('@/lib/wallet', () => ({
  debitWallet: (...a: unknown[]) => debitWallet(...a),
  isWalletEnabled: async () => true,
  getWalletBalance: async () => 10_000,
}));
const isPolicyEnabled = vi.fn();
vi.mock('@/lib/policy', () => ({ isPolicyEnabled: (...a: unknown[]) => isPolicyEnabled(...a) }));
vi.mock('razorpay', () => ({ default: class {} }));

import type { NextRequest } from 'next/server';
import { POST } from '../route';

const req = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest;
const PKG = { id: 'pkg_1', centerId: 'ctr_topplay', isActive: true, price: 2000, totalSessions: 4, name: 'Gold' };

beforeEach(() => {
  for (const m of [packageFindUnique, userPackageCreate, debitWallet, isPolicyEnabled]) m.mockReset();
  packageFindUnique.mockResolvedValue(PKG);
  userPackageCreate.mockResolvedValue({ id: 'up_1', package: PKG });
});

const paymentRequired = (on: boolean) =>
  isPolicyEnabled.mockImplementation(async (key: string) =>
    on && (key === 'PAYMENT_GATEWAY_ENABLED' || key === 'PACKAGE_PAYMENT_REQUIRED'),
  );

describe('POST /api/packages/purchase', () => {
  it('refuses a free purchase where the center requires online payment', async () => {
    paymentRequired(true);

    const res = await POST(req({ packageId: 'pkg_1' }));

    expect(res.status).toBe(402);
    expect(userPackageCreate).not.toHaveBeenCalled();
    expect(isPolicyEnabled).toHaveBeenCalledWith('PACKAGE_PAYMENT_REQUIRED', 'ctr_topplay');
  });

  it('refuses a partial wallet payment there', async () => {
    paymentRequired(true);

    const res = await POST(req({ packageId: 'pkg_1', paymentMethod: 'WALLET', walletDeduction: 1 }));

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'PRICE_MISMATCH' });
    expect(userPackageCreate).not.toHaveBeenCalled();
    expect(debitWallet).not.toHaveBeenCalled();
  });

  it('lets the wallet pay the whole price there, debiting exactly the price', async () => {
    paymentRequired(true);

    const res = await POST(req({ packageId: 'pkg_1', paymentMethod: 'WALLET', walletDeduction: 2000.004 }));

    expect(res.status).toBe(201);
    expect(debitWallet).toHaveBeenCalledWith('usr_1', 'ctr_topplay', 2000, 'DEBIT_BOOKING', 'Package purchase: Gold', 'up_1');
  });

  it('refuses a wallet amount other than the price there (stale price)', async () => {
    paymentRequired(true);

    const res = await POST(req({ packageId: 'pkg_1', paymentMethod: 'WALLET', walletDeduction: 2500 }));

    expect(res.status).toBe(409);
    expect(userPackageCreate).not.toHaveBeenCalled();
    expect(debitWallet).not.toHaveBeenCalled();
  });

  it('still grants offline purchases where the center takes no online payment', async () => {
    paymentRequired(false);

    const res = await POST(req({ packageId: 'pkg_1' }));

    expect(res.status).toBe(201);
    expect(userPackageCreate).toHaveBeenCalled();
  });

  it('grants nothing when the payment settings cannot be read', async () => {
    isPolicyEnabled.mockRejectedValue(new Error('db down'));

    const res = await POST(req({ packageId: 'pkg_1' }));

    expect(res.status).toBe(500);
    expect(userPackageCreate).not.toHaveBeenCalled();
  });
});
