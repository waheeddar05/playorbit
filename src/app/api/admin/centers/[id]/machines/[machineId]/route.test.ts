import { describe, it, expect, vi, beforeEach } from 'vitest';

const findUnique = vi.fn();
const update = vi.fn();

vi.mock('@/lib/prisma', () => ({
  prisma: {
    machine: {
      findUnique: (a: unknown) => findUnique(a),
      update: (a: unknown) => update(a),
    },
    resource: { findUnique: vi.fn() },
  },
}));

vi.mock('@/lib/adminAuth', () => ({
  requireCenterAdminForCenter: vi.fn(async () => ({ user: { id: 'a1' }, isSuperAdmin: false })),
}));

import { DELETE, PATCH } from './route';

const ctx = { params: Promise.resolve({ id: 'ctr_abca', machineId: 'm_yantra' }) };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const del = (qs = '') => ({ url: `https://x.test/api/admin/centers/ctr_abca/machines/m_yantra${qs}` }) as any;

beforeEach(() => {
  vi.clearAllMocks();
  update.mockImplementation(async ({ data }: { data: object }) => ({ id: 'm_yantra', archivedAt: null, ...data }));
});

describe('DELETE machine', () => {
  it('deactivates only by default (the Deactivate button / cached bundles)', async () => {
    findUnique.mockResolvedValue({ id: 'm_yantra', centerId: 'ctr_abca', archivedAt: null });
    const res = await DELETE(del(), ctx);
    expect(update.mock.calls[0][0].data).toEqual({ isActive: false });
    expect(await res.json()).toMatchObject({ isActive: false, removed: false });
  });

  it('removes from the center with ?remove=true (inactive + archivedAt, row kept)', async () => {
    findUnique.mockResolvedValue({ id: 'm_yantra', centerId: 'ctr_abca', archivedAt: null });
    const res = await DELETE(del('?remove=true'), ctx);
    const { data } = update.mock.calls[0][0];
    expect(data.isActive).toBe(false);
    expect(data.archivedAt).toBeInstanceOf(Date);
    expect(await res.json()).toMatchObject({ removed: true });
  });

  it("404s a machine from another center", async () => {
    findUnique.mockResolvedValue({ id: 'm_yantra', centerId: 'ctr_toplay', archivedAt: null });
    const res = await DELETE(del('?remove=true'), ctx);
    expect(res.status).toBe(404);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('PATCH machine', () => {
  it('will not re-activate a removed machine', async () => {
    findUnique.mockResolvedValue({ id: 'm_yantra', centerId: 'ctr_abca', archivedAt: new Date() });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await PATCH({ json: async () => ({ isActive: true }) } as any, ctx);
    expect(res.status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });
});
