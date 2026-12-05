import { describe, it, expect, vi, beforeEach } from 'vitest';

const findManyMock = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: { notice: { findMany: (args: unknown) => findManyMock(args) } },
}));

vi.mock('@/lib/auth', () => ({
  getAuthenticatedUser: vi.fn(async () => ({ id: 'user_1' })),
}));

const resolveCenterMock = vi.fn();
vi.mock('@/lib/centers', () => ({
  resolveCurrentCenter: (...args: unknown[]) => resolveCenterMock(...args),
}));

import { GET } from './route';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const req = {} as any;

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ntc_1',
    centerId: 'ctr_top',
    title: 'Notice',
    message: 'Hello',
    tone: 'INFO',
    linkUrl: null,
    linkLabel: null,
    startsAt: null,
    endsAt: null,
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveCenterMock.mockResolvedValue({ id: 'ctr_top' });
});

describe('GET /api/notices', () => {
  it("asks for the center's own and all-centers notices inside their window", async () => {
    findManyMock.mockResolvedValue([]);

    await GET(req);

    const where = findManyMock.mock.calls[0][0].where;
    expect(where.isActive).toBe(true);
    expect(where.OR).toEqual([{ centerId: 'ctr_top' }, { centerId: null }]);
    // [startsAt, endsAt) around "now"
    const [startClause, endClause] = where.AND;
    expect(startClause.OR[0]).toEqual({ startsAt: null });
    expect(startClause.OR[1].startsAt.lte).toBeInstanceOf(Date);
    expect(endClause.OR[0]).toEqual({ endsAt: null });
    expect(endClause.OR[1].endsAt.gt).toBeInstanceOf(Date);
  });

  it('returns them Urgent-first, tagged with the center and never cached', async () => {
    findManyMock.mockResolvedValue([
      row({ id: 'info' }),
      row({ id: 'urgent', tone: 'URGENT', centerId: null }),
    ]);

    const res = await GET(req);
    const body = await res.json();

    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(body.centerId).toBe('ctr_top');
    expect(body.notices.map((n: { id: string }) => n.id)).toEqual(['urgent', 'info']);
    expect(body.notices[0].allCenters).toBe(true);
    expect(body.notices[0]).not.toHaveProperty('centerId');
  });

  it('answers an empty list when no center resolves', async () => {
    resolveCenterMock.mockResolvedValue(null);

    const body = await (await GET(req)).json();

    expect(body).toEqual({ centerId: null, notices: [] });
    expect(findManyMock).not.toHaveBeenCalled();
  });
});
