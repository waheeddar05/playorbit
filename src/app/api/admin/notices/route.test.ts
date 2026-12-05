import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mocks ──────────────────────────────────────────────────────────
// Drive the handlers with a hand-built admin context and assert what is
// read and written, without a DB or a session.

const findManyMock = vi.fn();
const createMock = vi.fn();
const findUniqueMock = vi.fn();
const updateMock = vi.fn();
const deleteMock = vi.fn();

vi.mock('@/lib/prisma', () => ({
  prisma: {
    notice: {
      findMany: (args: unknown) => findManyMock(args),
      create: (args: unknown) => createMock(args),
      findUnique: (args: unknown) => findUniqueMock(args),
      update: (args: unknown) => updateMock(args),
      delete: (args: unknown) => deleteMock(args),
    },
  },
}));

const requireCenterAdminMock = vi.fn();
vi.mock('@/lib/adminAuth', () => ({
  requireCenterAdmin: (req: unknown) => requireCenterAdminMock(req),
}));

import { GET, POST } from './route';
import { PATCH, DELETE } from './[id]/route';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const reqWith = (body?: unknown) => ({ json: async () => body }) as any;
const params = (id: string) => ({ params: Promise.resolve({ id }) });

function adminAt(centerId: string, { superAdmin = false, moderator = false } = {}) {
  return {
    user: { id: 'admin_1', isSuperAdmin: superAdmin },
    center: { id: centerId, name: 'TopPlay, Kharadi' },
    isModerator: moderator,
  };
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ntc_1',
    centerId: 'ctr_top',
    title: 'Closed on 25 Dec',
    message: 'Merry Christmas',
    tone: 'IMPORTANT',
    linkUrl: null,
    linkLabel: null,
    startsAt: null,
    endsAt: null,
    isActive: true,
    createdAt: new Date('2026-12-05T10:00:00.000Z'),
    updatedAt: new Date('2026-12-05T10:00:00.000Z'),
    createdBy: { id: 'admin_1', name: 'Rahul' },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  requireCenterAdminMock.mockResolvedValue(adminAt('ctr_top'));
  createMock.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row({ ...data }));
  updateMock.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => row({ ...data }));
});

describe('access', () => {
  it('turns away moderators and non-admins', async () => {
    requireCenterAdminMock.mockResolvedValueOnce(adminAt('ctr_top', { moderator: true }));
    expect((await GET(reqWith())).status).toBe(403);

    requireCenterAdminMock.mockResolvedValueOnce(null);
    expect((await POST(reqWith({ title: 'x', message: 'y' }))).status).toBe(403);
    expect(createMock).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/notices', () => {
  it("lists the center's notices plus all-centers ones, read-only for a center admin", async () => {
    findManyMock.mockResolvedValue([row(), row({ id: 'ntc_all', centerId: null })]);

    const res = await GET(reqWith());
    const body = await res.json();

    expect(findManyMock.mock.calls[0][0].where).toEqual({ OR: [{ centerId: 'ctr_top' }, { centerId: null }] });
    expect(body.notices.map((n: { id: string; canEdit: boolean }) => [n.id, n.canEdit])).toEqual([
      ['ntc_1', true],
      ['ntc_all', false],
    ]);
    expect(body.notices[0]).toMatchObject({ status: 'LIVE', allCenters: false, createdBy: 'Rahul' });
  });
});

describe('POST /api/admin/notices', () => {
  it('posts to the current center and records the author', async () => {
    const res = await POST(reqWith({ title: ' Closed on 25 Dec ', message: 'Merry Christmas', tone: 'IMPORTANT' }));

    expect(res.status).toBe(201);
    const data = createMock.mock.calls[0][0].data;
    expect(data).toMatchObject({ title: 'Closed on 25 Dec', centerId: 'ctr_top', createdById: 'admin_1', isActive: true });
    expect(data).not.toHaveProperty('scope');
  });

  it('only lets a super admin post to every center', async () => {
    const denied = await POST(reqWith({ title: 'x', message: 'y', scope: 'ALL' }));
    expect(denied.status).toBe(403);
    expect(createMock).not.toHaveBeenCalled();

    requireCenterAdminMock.mockResolvedValueOnce(adminAt('ctr_top', { superAdmin: true }));
    const ok = await POST(reqWith({ title: 'x', message: 'y', scope: 'ALL' }));
    expect(ok.status).toBe(201);
    expect(createMock.mock.calls[0][0].data.centerId).toBeNull();
  });

  it('rejects invalid input with the first problem as the error', async () => {
    const res = await POST(reqWith({ title: 'x', message: 'y', linkUrl: 'javascript:alert(1)' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/link/i);
  });
});

describe('PATCH /api/admin/notices/[id]', () => {
  it("can't reach another center's notice", async () => {
    findUniqueMock.mockResolvedValue({ id: 'ntc_9', centerId: 'ctr_abca', startsAt: null, endsAt: null });

    const res = await PATCH(reqWith({ isActive: false }), params('ntc_9'));

    expect(res.status).toBe(404);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("can't edit an all-centers notice unless super admin", async () => {
    findUniqueMock.mockResolvedValue({ id: 'ntc_all', centerId: null, startsAt: null, endsAt: null });
    expect((await PATCH(reqWith({ isActive: false }), params('ntc_all'))).status).toBe(404);

    requireCenterAdminMock.mockResolvedValueOnce(adminAt('ctr_top', { superAdmin: true }));
    expect((await PATCH(reqWith({ isActive: false }), params('ntc_all'))).status).toBe(200);
  });

  it('writes only the fields that were sent', async () => {
    findUniqueMock.mockResolvedValue({ id: 'ntc_1', centerId: 'ctr_top', startsAt: null, endsAt: new Date('2026-12-25T18:29:00Z') });

    const res = await PATCH(reqWith({ isActive: false }), params('ntc_1'));

    expect(res.status).toBe(200);
    expect(updateMock.mock.calls[0][0].data).toEqual({ isActive: false });
  });

  it('checks the start/end order against the stored row', async () => {
    findUniqueMock.mockResolvedValue({
      id: 'ntc_1',
      centerId: 'ctr_top',
      startsAt: null,
      endsAt: new Date('2026-12-25T18:29:00.000Z'),
    });

    const res = await PATCH(reqWith({ startsAt: '2026-12-26T03:30:00.000Z' }), params('ntc_1'));

    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('stops a center admin from widening a notice to every center', async () => {
    findUniqueMock.mockResolvedValue({ id: 'ntc_1', centerId: 'ctr_top', startsAt: null, endsAt: null });

    const res = await PATCH(reqWith({ scope: 'ALL' }), params('ntc_1'));

    expect(res.status).toBe(403);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('lets a super admin move a notice between this center and all centers', async () => {
    requireCenterAdminMock.mockResolvedValue(adminAt('ctr_top', { superAdmin: true }));
    findUniqueMock.mockResolvedValue({ id: 'ntc_1', centerId: 'ctr_top', startsAt: null, endsAt: null });

    await PATCH(reqWith({ scope: 'ALL' }), params('ntc_1'));
    expect(updateMock.mock.calls[0][0].data).toEqual({ centerId: null });
  });
});

describe('DELETE /api/admin/notices/[id]', () => {
  it("deletes this center's notice", async () => {
    findUniqueMock.mockResolvedValue({ id: 'ntc_1', centerId: 'ctr_top', startsAt: null, endsAt: null });

    const res = await DELETE(reqWith(), params('ntc_1'));

    expect(res.status).toBe(200);
    expect(deleteMock).toHaveBeenCalledWith({ where: { id: 'ntc_1' } });
  });

  it("won't delete another center's notice", async () => {
    findUniqueMock.mockResolvedValue({ id: 'ntc_9', centerId: 'ctr_abca', startsAt: null, endsAt: null });

    const res = await DELETE(reqWith(), params('ntc_9'));

    expect(res.status).toBe(404);
    expect(deleteMock).not.toHaveBeenCalled();
  });
});
