import { describe, it, expect, vi, beforeEach } from 'vitest';

const findUnique = vi.fn();
const update = vi.fn();
const count = vi.fn();
const requireCenterAdmin = vi.fn();

vi.mock('@/lib/prisma', () => ({
  prisma: {
    package: {
      findUnique: (a: unknown) => findUnique(a),
      update: (a: unknown) => update(a),
    },
    userPackage: { count: (a: unknown) => count(a) },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  },
}));

vi.mock('@/lib/adminAuth', () => ({
  requireCenterAdmin: (...a: unknown[]) => requireCenterAdmin(...a),
}));

import { DELETE } from './route';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const req = {} as any;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  requireCenterAdmin.mockResolvedValue({ user: { id: 'a1' }, center: { id: 'ctr_abca' }, isModerator: false });
  update.mockImplementation(async ({ data }: { data: object }) => ({ id: 'pkg_1', ...data }));
  count.mockResolvedValue(0);
});

describe('DELETE /api/admin/packages/[id]', () => {
  it('takes the package off sale and stamps archivedAt instead of deleting it', async () => {
    findUnique.mockResolvedValue({ id: 'pkg_1', centerId: 'ctr_abca', archivedAt: null });
    count.mockResolvedValue(2);
    const res = await DELETE(req, ctx('pkg_1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ removed: true, activeHolders: 2 });
    const { data } = update.mock.calls[0][0];
    expect(data.isActive).toBe(false);
    expect(data.archivedAt).toBeInstanceOf(Date);
  });

  it("refuses a package from another center", async () => {
    findUnique.mockResolvedValue({ id: 'pkg_1', centerId: 'ctr_toplay', archivedAt: null });
    const res = await DELETE(req, ctx('pkg_1'));
    expect(res.status).toBe(404);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses moderators', async () => {
    requireCenterAdmin.mockResolvedValue({ user: { id: 'm1' }, center: { id: 'ctr_abca' }, isModerator: true });
    const res = await DELETE(req, ctx('pkg_1'));
    expect(res.status).toBe(403);
  });

  it('keeps the original removal time on a repeat call', async () => {
    const first = new Date('2026-12-01T00:00:00.000Z');
    findUnique.mockResolvedValue({ id: 'pkg_1', centerId: 'ctr_abca', archivedAt: first });
    await DELETE(req, ctx('pkg_1'));
    expect(update.mock.calls[0][0].data.archivedAt).toBe(first);
  });
});
