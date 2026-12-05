/**
 * @vitest-environment node
 *
 * POST /api/admin/centers/[id]/map-coordinates — the "Get from map link"
 * button. Global fetch is stubbed throughout: a test that reached Google
 * would be a bug in the SSRF guard.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const requireCenterAdminForCenter = vi.fn();
vi.mock('@/lib/adminAuth', () => ({
  requireCenterAdminForCenter: (req: unknown, id: string) => requireCenterAdminForCenter(req, id),
}));

import { POST } from './route';

const ctx = { params: Promise.resolve({ id: 'ctr_abca' }) };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const req = (body: unknown) => ({ json: async () => body }) as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const badJson = { json: async () => { throw new SyntaxError('Unexpected token'); } } as any;

const ABCA_DIRECTIONS =
  'https://www.google.com/maps/dir/18.5204303,73.8567437/ABCA+Cricket+Academy,+Kharadi/' +
  '@18.5632243,73.8575244,12z/data=!3m1!4b1!4m9!4m8!1m1!4e1!1m5!1m1' +
  '!1s0x3bc2c1a5f3e0b8b7:0x6c1d6d8c0e9f1a2b!2m2!1d73.9685663!2d18.5537341?entry=ttu';

const redirectTo = (location: string) =>
  ({ status: 302, headers: new Headers({ location }), body: null }) as unknown as Response;
const notRedirect = () => ({ status: 200, headers: new Headers(), body: null }) as unknown as Response;

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  requireCenterAdminForCenter.mockReset();
  requireCenterAdminForCenter.mockResolvedValue({ user: { id: 'adm_1' }, isSuperAdmin: false });
  fetchMock = vi.fn(async () => {
    throw new Error('unexpected network call');
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/admin/centers/[id]/map-coordinates', () => {
  it('is for admins of this center (or super admins) only', async () => {
    requireCenterAdminForCenter.mockResolvedValue(null);
    const res = await POST(req({ mapUrl: 'https://maps.app.goo.gl/CVhgvTMmH3G5X1qB7' }), ctx);
    expect(res.status).toBe(403);
    expect(requireCenterAdminForCenter).toHaveBeenCalledWith(expect.anything(), 'ctr_abca');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('400s without a link', async () => {
    expect((await POST(req({}), ctx)).status).toBe(400);
    expect((await POST(req({ mapUrl: '   ' }), ctx)).status).toBe(400);
    expect((await POST(req({ mapUrl: 42 }), ctx)).status).toBe(400);
    expect((await POST(badJson, ctx)).status).toBe(400);
  });

  it("reads ABCA's directions link as the destination pin, with no network call", async () => {
    const res = await POST(req({ mapUrl: ABCA_DIRECTIONS }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ latitude: 18.5537341, longitude: 73.9685663 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('follows a short link manually and returns the pin from the redirect', async () => {
    fetchMock.mockResolvedValueOnce(
      redirectTo(
        'https://www.google.com/maps/place/TopPlay/@18.5605403,73.9610753,17z/data=!4m6!3m5!8m2!3d18.5605403!4d73.9610753',
      ),
    );
    const res = await POST(req({ mapUrl: 'https://maps.app.goo.gl/CVhgvTMmH3G5X1qB7' }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ latitude: 18.5605403, longitude: 73.9610753 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  it('422s with copy-the-pin instructions when the short link hides the pin', async () => {
    // What maps.app.goo.gl really answers (checked live 2026-12-05): a place id.
    fetchMock.mockResolvedValueOnce(
      redirectTo('https://www.google.com/maps/place/AK+Sports/data=!4m2!3m1!1s0x3bc2c3f0a1b2c3d4:0x9a8b7c6d5e4f3a2b'),
    );
    const res = await POST(req({ mapUrl: 'https://maps.app.goo.gl/67EwUWSnvWxUY39F6' }), ctx);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.reason).toBe('no_coordinates');
    expect(body.error).toMatch(/long-press/);
    expect(body.error).toMatch(/right-click/);
    expect(body.error).toMatch(/Map pin/);
  });

  it('422s — without any request — for a link that is not on a Google Maps host', async () => {
    for (const mapUrl of [
      'https://169.254.169.254/latest/meta-data/iam/',
      'http://maps.app.goo.gl/CVhgvTMmH3G5X1qB7',
      'https://internal.playorbit.in/admin',
    ]) {
      const res = await POST(req({ mapUrl }), ctx);
      expect(res.status, mapUrl).toBe(422);
      expect((await res.json()).reason).toBe('unsupported_host');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not follow a redirect off the allowlist', async () => {
    fetchMock.mockResolvedValueOnce(redirectTo('https://10.0.0.7/maps/place/X/@18.5,73.9,17z'));
    const res = await POST(req({ mapUrl: 'https://maps.app.goo.gl/abc' }), ctx);
    expect(res.status).toBe(422);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://maps.app.goo.gl/abc');
  });

  it('422s when the short link does not redirect at all', async () => {
    fetchMock.mockResolvedValueOnce(notRedirect());
    const res = await POST(req({ mapUrl: 'https://maps.app.goo.gl/gone' }), ctx);
    expect(res.status).toBe(422);
    expect((await res.json()).reason).toBe('no_coordinates');
  });

  it('422s (not 500s) when Google cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    const res = await POST(req({ mapUrl: 'https://maps.app.goo.gl/abc' }), ctx);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.reason).toBe('unreachable');
    expect(body.error).toMatch(/long-press/);
  });
});
