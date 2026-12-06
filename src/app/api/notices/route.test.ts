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

/**
 * The route asks four questions, in this order: live Urgent, live
 * Important, live everything else, and starting within 24 hours.
 */
function answer({
  urgent = [],
  important = [],
  other = [],
  upcoming = [],
}: Partial<Record<'urgent' | 'important' | 'other' | 'upcoming', ReturnType<typeof row>[]>>) {
  findManyMock
    .mockResolvedValueOnce(urgent)
    .mockResolvedValueOnce(important)
    .mockResolvedValueOnce(other)
    .mockResolvedValueOnce(upcoming);
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveCenterMock.mockResolvedValue({ id: 'ctr_top' });
});

describe('GET /api/notices', () => {
  it("reads the center's own and all-centers live notices tone by tone", async () => {
    answer({});

    await GET(req);

    expect(findManyMock).toHaveBeenCalledTimes(4);
    const tones = findManyMock.mock.calls.slice(0, 3).map(([args]) => args.where.AND[1].tone);
    expect(tones).toEqual(['URGENT', 'IMPORTANT', { notIn: ['URGENT', 'IMPORTANT'] }]);

    const live = findManyMock.mock.calls[0][0].where.AND[0];
    expect(live.isActive).toBe(true);
    expect(live.OR).toEqual([{ centerId: 'ctr_top' }, { centerId: null }]);
    // [startsAt, endsAt) around "now"
    const [startClause, endClause] = live.AND;
    expect(startClause.OR[0]).toEqual({ startsAt: null });
    expect(startClause.OR[1].startsAt.lte).toBeInstanceOf(Date);
    expect(endClause.OR[0]).toEqual({ endsAt: null });
    expect(endClause.OR[1].endsAt.gt).toBeInstanceOf(Date);
  });

  it('also sends notices starting within the next 24 hours', async () => {
    answer({});

    await GET(req);

    const upcoming = findManyMock.mock.calls[3][0];
    expect(upcoming.where.isActive).toBe(true);
    expect(upcoming.where.OR).toEqual([{ centerId: 'ctr_top' }, { centerId: null }]);
    const { gt, lte } = upcoming.where.startsAt;
    expect(lte.getTime() - gt.getTime()).toBe(24 * 60 * 60 * 1000);
    expect(upcoming.orderBy).toEqual({ startsAt: 'asc' });
  });

  it('returns them Urgent-first, tagged with the center and never cached', async () => {
    answer({ urgent: [row({ id: 'urgent', tone: 'URGENT', centerId: null })], other: [row({ id: 'info' })] });

    const res = await GET(req);
    const body = await res.json();

    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(body.centerId).toBe('ctr_top');
    expect(body.notices.map((n: { id: string }) => n.id)).toEqual(['urgent', 'info']);
    expect(body.notices[0].allCenters).toBe(true);
    expect(body.notices[0]).not.toHaveProperty('centerId');
  });

  it("never lets a pile of newer Info notices push out an older Urgent one", async () => {
    const infos = Array.from({ length: 12 }, (_, i) =>
      row({ id: `info_${i}`, createdAt: new Date(Date.UTC(2026, 11, 5, 10, i)) }),
    );
    answer({
      urgent: [row({ id: 'old_urgent', tone: 'URGENT', createdAt: new Date('2026-11-01T00:00:00Z') })],
      other: infos,
    });

    const body = await (await GET(req)).json();

    expect(body.notices).toHaveLength(10);
    expect(body.notices[0].id).toBe('old_urgent');
  });

  it('puts the starting-soon ones after the live ones', async () => {
    answer({
      other: [row({ id: 'live' })],
      upcoming: [row({ id: 'soon', startsAt: new Date(Date.now() + 60 * 60 * 1000) })],
    });

    const body = await (await GET(req)).json();

    expect(body.notices.map((n: { id: string }) => n.id)).toEqual(['live', 'soon']);
  });

  it('answers an empty list when no center resolves', async () => {
    resolveCenterMock.mockResolvedValue(null);

    const body = await (await GET(req)).json();

    expect(body).toEqual({ centerId: null, notices: [] });
    expect(findManyMock).not.toHaveBeenCalled();
  });
});
