import { describe, it, expect, vi, beforeEach } from 'vitest';

// GET /api/centers/me with the auth, center-resolution and data layers
// stubbed: what the admin switcher is told it can run, and which center it
// is told the request is on.

const centerFindMany = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: { center: { findMany: (args: unknown) => centerFindMany(args) } },
}));

const getUser = vi.fn();
vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => getUser(...args),
}));

const resolveCurrent = vi.fn();
vi.mock('@/lib/centers', () => ({
  CENTER_COOKIE: 'selectedCenterId',
  listUserCenters: vi.fn(async () => []),
  resolveCurrentCenter: (...args: unknown[]) => resolveCurrent(...args),
}));

import { GET } from './route';

// The handler only reads `req.url`; auth and resolution are stubbed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const get = (query = '') => GET({ url: `https://www.playorbit.in/api/centers/me${query}` } as any);

const MIDAS = {
  id: 'ctr_midas',
  slug: 'midas-wagholi',
  name: 'Midas – Wagholi',
  shortName: 'Midas',
  isActive: true,
  bookingModel: 'RESOURCE_BASED',
  description: null,
  addressLine1: 'Awhalwadi Rd, Kalubai Nagar, Wagholi',
  city: 'Pune',
  contactPhone: null,
};

function user(memberships: Array<{ centerId: string; role: string }>, isSuperAdmin = false) {
  return { id: 'u1', role: 'ADMIN', isSuperAdmin, centerMemberships: memberships };
}

beforeEach(() => {
  vi.clearAllMocks();
  centerFindMany.mockResolvedValue([]);
  resolveCurrent.mockResolvedValue(MIDAS);
});

describe('GET /api/centers/me?audience=admin — centers the user can run', () => {
  it('lists ADMIN and MODERATOR centers, not ones where the user is only staff', async () => {
    getUser.mockResolvedValue(user([
      { centerId: 'ctr_topplay', role: 'ADMIN' },
      { centerId: 'ctr_akash', role: 'MODERATOR' },
      { centerId: 'ctr_topplay', role: 'OPERATOR' },
      { centerId: 'ctr_abca', role: 'COACH' },
      { centerId: 'ctr_abca', role: 'SIDEARM_SPECIALIST' },
    ]));
    await get('?audience=admin');
    expect(centerFindMany).toHaveBeenCalledTimes(1);
    expect(centerFindMany.mock.calls[0][0].where).toEqual({
      id: { in: ['ctr_topplay', 'ctr_akash'] },
      isActive: true,
    });
  });

  it('lists a center once when the user is both ADMIN and MODERATOR there', async () => {
    getUser.mockResolvedValue(user([
      { centerId: 'ctr_abca', role: 'ADMIN' },
      { centerId: 'ctr_abca', role: 'MODERATOR' },
    ]));
    await get('?audience=admin');
    expect(centerFindMany.mock.calls[0][0].where.id).toEqual({ in: ['ctr_abca'] });
  });

  it('skips the query for a user who runs no center', async () => {
    getUser.mockResolvedValue(user([{ centerId: 'ctr_topplay', role: 'OPERATOR' }]));
    const body = await (await get('?audience=admin')).json();
    expect(centerFindMany).not.toHaveBeenCalled();
    expect(body.centers).toEqual([]);
  });

  it('gives a super admin every active center', async () => {
    getUser.mockResolvedValue(user([], true));
    await get('?audience=admin');
    expect(centerFindMany.mock.calls[0][0].where).toEqual({ isActive: true });
  });
});

describe('GET /api/centers/me — the center the request is on', () => {
  it('returns it alongside the list, even when it is not in the list', async () => {
    getUser.mockResolvedValue(user([{ centerId: 'ctr_topplay', role: 'ADMIN' }]));
    centerFindMany.mockResolvedValue([{ id: 'ctr_topplay', slug: 'top-play', name: 'TopPlay, Kharadi' }]);
    const body = await (await get('?audience=admin')).json();
    expect(body.currentCenterId).toBe('ctr_midas');
    // Just what a switcher needs to name it; no contact or address fields.
    expect(body.currentCenter).toEqual({
      id: 'ctr_midas',
      slug: 'midas-wagholi',
      name: 'Midas – Wagholi',
      shortName: 'Midas',
      isActive: true,
      bookingModel: 'RESOURCE_BASED',
    });
  });

  it('returns null when no center resolves', async () => {
    getUser.mockResolvedValue(null);
    resolveCurrent.mockResolvedValue(null);
    const body = await (await get()).json();
    expect(body.currentCenterId).toBeNull();
    expect(body.currentCenter).toBeNull();
  });
});
