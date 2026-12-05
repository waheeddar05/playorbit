import { describe, it, expect, vi, beforeEach } from 'vitest';

// validatePackageBooking reads the user package through Prisma and the
// center's time slabs through the pricing module; both are stubbed so the
// test pins the timing rule alone.
const findUnique = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: { userPackage: { findUnique: (...a: unknown[]) => findUnique(...a), update: vi.fn() } },
}));

const getTimeSlabConfig = vi.fn();
vi.mock('@/lib/pricing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pricing')>();
  return { ...actual, getTimeSlabConfig: (...a: unknown[]) => getTimeSlabConfig(...a) };
});

import { resolveResourceTimingCharge, dayPackageEveningError, validatePackageBooking } from '../packages';

// Toplay-style slabs: evening from 17:00 IST.
const SLABS = { morning: { start: '07:00', end: '17:00' }, evening: { start: '17:00', end: '22:30' } };
// 2026-12-06 17:00 IST and 10:00 IST.
const EVENING_SLOT = new Date('2026-12-06T11:30:00.000Z');
const DAY_SLOT = new Date('2026-12-06T04:30:00.000Z');

describe('resolveResourceTimingCharge', () => {
  it('lets a DAY package book a day slot for free', () => {
    expect(resolveResourceTimingCharge('DAY', 'morning', {})).toEqual({ allowed: true, extra: 0 });
  });

  it('refuses a DAY package on an evening slot when no evening fee is set', () => {
    const r = resolveResourceTimingCharge('DAY', 'evening', {}, '17:00');
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.error).toContain('5 PM');
  });

  it('treats a zero or missing fee as "not allowed", never as free', () => {
    expect(resolveResourceTimingCharge('DAY', 'evening', { timingUpgrade: 0 }).allowed).toBe(false);
    expect(resolveResourceTimingCharge('DAY', 'evening', null).allowed).toBe(false);
  });

  it('charges the configured evening fee per slot', () => {
    expect(resolveResourceTimingCharge('DAY', 'evening', { timingUpgrade: 150 })).toEqual({ allowed: true, extra: 150 });
  });

  it('never charges EVENING or BOTH packages', () => {
    expect(resolveResourceTimingCharge('EVENING', 'evening', {})).toEqual({ allowed: true, extra: 0 });
    expect(resolveResourceTimingCharge('BOTH', 'evening', {})).toEqual({ allowed: true, extra: 0 });
  });

  it('formats half-hour slab starts', () => {
    expect(dayPackageEveningError('17:30')).toContain('5:30 PM');
  });
});

describe('validatePackageBooking — resource DAY package', () => {
  const basePackage = {
    id: 'up_1',
    userId: 'u_1',
    status: 'ACTIVE',
    expiryDate: new Date('2027-01-01T00:00:00.000Z'),
    totalSessions: 10,
    usedSessions: 0,
    package: {
      centerId: 'ctr_toplay',
      category: 'MACHINE',
      timingType: 'DAY',
      ballType: 'BOTH',
      wicketType: null,
      machineRowId: null,
      extraChargeRules: {},
    },
  };

  beforeEach(() => {
    findUnique.mockReset();
    getTimeSlabConfig.mockReset();
    getTimeSlabConfig.mockResolvedValue(SLABS);
  });

  it('rejects an evening slot when the package has no evening fee', async () => {
    findUnique.mockResolvedValue(basePackage);
    const r = await validatePackageBooking('up_1', 'u_1', 'LEATHER', 'ASTRO', EVENING_SLOT, 1);
    expect(r.valid).toBe(false);
    expect(r.error).toMatch(/Day package/);
  });

  it("reads the package's own center slabs, centerOnly — the same source book-resource uses", async () => {
    findUnique.mockResolvedValue(basePackage);
    await validatePackageBooking('up_1', 'u_1', 'LEATHER', 'ASTRO', DAY_SLOT, 1);
    expect(getTimeSlabConfig).toHaveBeenCalledWith('ctr_toplay', true);
  });

  it('quotes the configured evening fee', async () => {
    findUnique.mockResolvedValue({
      ...basePackage,
      package: { ...basePackage.package, extraChargeRules: { timingUpgrade: 200 } },
    });
    const r = await validatePackageBooking('up_1', 'u_1', 'LEATHER', 'ASTRO', EVENING_SLOT, 2);
    expect(r).toMatchObject({ valid: true, extraCharge: 400, extraChargeType: 'TIMING' });
  });

  it('keeps day slots free', async () => {
    findUnique.mockResolvedValue(basePackage);
    const r = await validatePackageBooking('up_1', 'u_1', 'LEATHER', 'ASTRO', DAY_SLOT, 1);
    expect(r).toMatchObject({ valid: true, extraCharge: 0 });
  });
});
