/**
 * @vitest-environment node
 *
 * resolveMapUrlCoordinates — reads a center's pin from its map link,
 * following Google short links by hand under an https + Google-host
 * allowlist. fetch is always injected: nothing here touches the network.
 */
import { describe, it, expect, vi } from 'vitest';
import { MAX_REDIRECT_HOPS, allowlistedGoogleMapsUrl, resolveMapUrlCoordinates } from '../geo-server';

const TOP_PLAY_PLACE =
  'https://www.google.com/maps/place/TopPlay/@18.5605403,73.9610753,17z/data=!3m1!4b1!4m6!3m5' +
  '!1s0x3bc2c1d2f0d5a9f1:0x6f0d2a7c3b1e9a55!8m2!3d18.5605403!4d73.9610753!16s%2Fg%2F11y3k9q2xw';
// What maps.app.goo.gl really answers server-side: a place id, no coordinates.
const PLACE_ID_ONLY =
  'https://www.google.com/maps/place/AK+Sports/data=!4m2!3m1!1s0x3bc2c3f0a1b2c3d4:0x9a8b7c6d5e4f3a2b?utm_source=mstt_1';

function redirect(location: string, status = 302) {
  const cancel = vi.fn(async () => {});
  return { status, headers: new Headers({ location }), body: { cancel } } as unknown as Response;
}
function ok200() {
  return { status: 200, headers: new Headers(), body: { cancel: vi.fn(async () => {}) } } as unknown as Response;
}
/** fetch stub answering each URL in turn; records what was fetched. */
function fetchSequence(...responses: Response[]) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    void input;
    void init;
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    return next;
  });
  return fn as unknown as typeof fetch & typeof fn;
}

describe('resolveMapUrlCoordinates — no network needed', () => {
  it('reads a long link (or a pasted "lat, lng") without fetching', async () => {
    const fetchImpl = fetchSequence();
    expect(await resolveMapUrlCoordinates(TOP_PLAY_PLACE, { fetchImpl })).toEqual({
      ok: true,
      via: 'link',
      latitude: 18.5605403,
      longitude: 73.9610753,
    });
    expect(await resolveMapUrlCoordinates('18.5537341, 73.9685663', { fetchImpl })).toMatchObject({
      ok: true,
      latitude: 18.5537341,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("doesn't fetch a full google.com/maps link that simply has no pin", async () => {
    const fetchImpl = fetchSequence();
    expect(await resolveMapUrlCoordinates(PLACE_ID_ONLY, { fetchImpl })).toEqual({
      ok: false,
      reason: 'no_coordinates',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects empty and malformed input', async () => {
    const fetchImpl = fetchSequence();
    expect(await resolveMapUrlCoordinates('   ', { fetchImpl })).toEqual({ ok: false, reason: 'invalid' });
    expect(await resolveMapUrlCoordinates('not a link at all', { fetchImpl })).toEqual({ ok: false, reason: 'invalid' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('resolveMapUrlCoordinates — SSRF guard', () => {
  it.each([
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost/maps',
    'https://127.0.0.1/x',
    'http://maps.app.goo.gl/CVhgvTMmH3G5X1qB7', // plain http
    'https://maps.app.goo.gl:8443/CVhgvTMmH3G5X1qB7', // odd port
    'https://user:pw@maps.app.goo.gl/CVhgvTMmH3G5X1qB7', // credentials
    'https://maps.app.goo.gl.evil.example/CVhgvTMmH3G5X1qB7', // look-alike host
    'https://evil.example/?next=https://maps.app.goo.gl/x',
    'ftp://maps.app.goo.gl/x',
  ])('never fetches %s', async (url) => {
    const fetchImpl = fetchSequence();
    expect(await resolveMapUrlCoordinates(url, { fetchImpl })).toEqual({ ok: false, reason: 'unsupported_host' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('allowlists only https Google Maps hosts', () => {
    expect(allowlistedGoogleMapsUrl('https://maps.app.goo.gl/abc')?.hostname).toBe('maps.app.goo.gl');
    expect(allowlistedGoogleMapsUrl('https://www.google.co.in/maps/place/x')).not.toBeNull();
    expect(allowlistedGoogleMapsUrl('https://MAPS.GOOGLE.COM/?q=1,2')).not.toBeNull();
    expect(allowlistedGoogleMapsUrl('https://docs.google.com/x')).toBeNull();
    expect(allowlistedGoogleMapsUrl('http://www.google.com/maps')).toBeNull();
  });

  it('stops — without fetching — when a hop redirects off the allowlist', async () => {
    const fetchImpl = fetchSequence(redirect('https://evil.example/maps/place/X/@18.5,73.9,17z'));
    expect(await resolveMapUrlCoordinates('https://maps.app.goo.gl/abc', { fetchImpl })).toEqual({
      ok: false,
      reason: 'no_coordinates',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('stops when a hop downgrades to http', async () => {
    const fetchImpl = fetchSequence(redirect('http://www.google.com/maps/place/X/data=!3d18.5!4d73.9'));
    expect(await resolveMapUrlCoordinates('https://maps.app.goo.gl/abc', { fetchImpl })).toMatchObject({ ok: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('resolveMapUrlCoordinates — following short links', () => {
  it('follows a short link by hand and reads the pin from the redirect', async () => {
    const hop = redirect(TOP_PLAY_PLACE);
    const fetchImpl = fetchSequence(hop);
    expect(await resolveMapUrlCoordinates('https://maps.app.goo.gl/CVhgvTMmH3G5X1qB7', { fetchImpl })).toEqual({
      ok: true,
      via: 'redirect',
      latitude: 18.5605403,
      longitude: 73.9610753,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://maps.app.goo.gl/CVhgvTMmH3G5X1qB7');
    expect(init).toMatchObject({ redirect: 'manual', method: 'GET' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    // Headers only — the body is released unread.
    expect((hop.body as unknown as { cancel: ReturnType<typeof vi.fn> }).cancel).toHaveBeenCalled();
  });

  it('follows several hops, resolving relative Locations', async () => {
    const fetchImpl = fetchSequence(
      redirect('https://maps.app.goo.gl/CVhgvTMmH3G5X1qB7', 301),
      redirect('/maps/place/TopPlay/data=!3m1!4b1!4m6!3m5!8m2!3d18.5605403!4d73.9610753'),
    );
    const result = await resolveMapUrlCoordinates('goo.gl/maps/abc123', { fetchImpl });
    expect(result).toMatchObject({ ok: true, latitude: 18.5605403, longitude: 73.9610753 });
    expect(fetchImpl.mock.calls.map(([u]) => u)).toEqual([
      'https://goo.gl/maps/abc123',
      'https://maps.app.goo.gl/CVhgvTMmH3G5X1qB7',
    ]);
  });

  it("reports no_coordinates when Google only gives a place id (today's usual answer)", async () => {
    const fetchImpl = fetchSequence(redirect(PLACE_ID_ONLY), ok200());
    expect(await resolveMapUrlCoordinates('https://maps.app.goo.gl/67EwUWSnvWxUY39F6', { fetchImpl })).toEqual({
      ok: false,
      reason: 'no_coordinates',
    });
    // The google.com page it lands on is parsed, not fetched: it's a JS app.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('answers no_coordinates when the short link itself does not redirect', async () => {
    const fetchImpl = fetchSequence(ok200());
    expect(await resolveMapUrlCoordinates('https://maps.app.goo.gl/gone', { fetchImpl })).toEqual({
      ok: false,
      reason: 'no_coordinates',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it(`gives up after ${MAX_REDIRECT_HOPS} hops`, async () => {
    const loop = Array.from({ length: MAX_REDIRECT_HOPS + 3 }, (_, i) => redirect(`https://maps.app.goo.gl/hop${i}`));
    const fetchImpl = fetchSequence(...loop);
    expect(await resolveMapUrlCoordinates('https://maps.app.goo.gl/start', { fetchImpl })).toEqual({
      ok: false,
      reason: 'no_coordinates',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(MAX_REDIRECT_HOPS);
  });

  it('reports unreachable on a network error', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await resolveMapUrlCoordinates('https://maps.app.goo.gl/abc', { fetchImpl })).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });

  it('aborts a slow hop at the overall timeout', async () => {
    const fetchImpl = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
        }),
    ) as unknown as typeof fetch;
    const started = Date.now();
    expect(await resolveMapUrlCoordinates('https://maps.app.goo.gl/slow', { fetchImpl, timeoutMs: 30 })).toEqual({
      ok: false,
      reason: 'unreachable',
    });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
