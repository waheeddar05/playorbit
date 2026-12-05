import { describe, it, expect, vi } from 'vitest';

// centers.ts is server code (next/headers + Prisma); stub both so the
// re-export can be checked without a database.
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import {
  distanceKm,
  distancesFrom,
  formatDistance,
  formatLatLng,
  hasCoordinates,
  parseMapUrlCoordinates,
} from '../geo';

// Production pins, read off each center's own Google Maps link (2026-12-05).
const TOP_PLAY = { latitude: 18.5605403, longitude: 73.9610753 };
const ABCA = { latitude: 18.5537341, longitude: 73.9685663 };
const AK_SPORTS = { latitude: 18.590685, longitude: 73.9562742 };

// What TopPlay's short link turns into once Google's JS has run. The
// viewport (@…) is deliberately a little off the pin here: the pin wins.
const TOP_PLAY_PLACE_URL =
  'https://www.google.com/maps/place/TopPlay/@18.5612,73.9587,16z/data=!3m1!4b1!4m6!3m5' +
  '!1s0x3bc2c1d2f0d5a9f1:0x6f0d2a7c3b1e9a55!8m2!3d18.5605403!4d73.9610753!16s%2Fg%2F11y3k9q2xw?entry=ttu';

// ABCA's mapUrl shape: a directions link whose viewport is centred on the
// middle of Pune — kilometres from the academy. The destination is the
// trailing !1d<lng>!2d<lat> pair.
const ABCA_DIRECTIONS_URL =
  'https://www.google.com/maps/dir/18.5204303,73.8567437/ABCA+Cricket+Academy,+Kharadi,+Pune,+Maharashtra/' +
  '@18.5632243,73.8575244,12z/data=!3m1!4b1!4m9!4m8!1m1!4e1!1m5!1m1' +
  '!1s0x3bc2c1a5f3e0b8b7:0x6c1d6d8c0e9f1a2b!2m2!1d73.9685663!2d18.5537341?entry=ttu&g_ep=EgoyMDI0MTIwMi4wIKXMDSoASAFQAw%3D%3D';

describe('distanceKm', () => {
  it('measures TopPlay ↔ ABCA (both in Kharadi) at about 1.1 km', () => {
    const d = distanceKm(TOP_PLAY.latitude, TOP_PLAY.longitude, ABCA.latitude, ABCA.longitude);
    expect(d).toBeGreaterThan(1.0);
    expect(d).toBeLessThan(1.2);
    expect(formatDistance(d)).toBe('1.1 km');
  });

  it('is symmetric and zero for the same point', () => {
    const there = distanceKm(ABCA.latitude, ABCA.longitude, AK_SPORTS.latitude, AK_SPORTS.longitude);
    const back = distanceKm(AK_SPORTS.latitude, AK_SPORTS.longitude, ABCA.latitude, ABCA.longitude);
    expect(there).toBeCloseTo(back, 10);
    expect(distanceKm(18.5, 73.9, 18.5, 73.9)).toBe(0);
  });

  it('gets city-scale distances right (Pune → Mumbai ≈ 120 km)', () => {
    const d = distanceKm(18.5204, 73.8567, 19.076, 72.8777);
    expect(d).toBeGreaterThan(115);
    expect(d).toBeLessThan(125);
  });

  it('is the same function the server-side centers module exports', async () => {
    const centers = await import('../centers');
    expect(centers.distanceKm).toBe(distanceKm);
  });
});

describe('formatDistance', () => {
  it.each([
    [0.85, '850 m'],
    [0.854, '850 m'],
    [0.855, '860 m'],
    [0.0666, '70 m'],
    [0.004, '10 m'], // never "0 m"
    [0, '10 m'],
    [0.994, '990 m'],
    [0.996, '1.0 km'], // rounds up to 1000 m → switches to km
    [1, '1.0 km'],
    [3.24, '3.2 km'],
    [3.25, '3.3 km'],
    [9.94, '9.9 km'],
    [9.96, '10 km'], // rounds up to 10.0 → whole km
    [10, '10 km'],
    [12.4, '12 km'],
    [12.5, '13 km'],
    [1173.4, '1,173 km'],
  ])('%s km → %s', (km, label) => {
    expect(formatDistance(km)).toBe(label);
  });

  it('returns an empty label for a non-number instead of "NaN km"', () => {
    expect(formatDistance(Number.NaN)).toBe('');
    expect(formatDistance(Infinity)).toBe('');
  });
});

describe('formatLatLng', () => {
  it('prints up to 7 decimals without trailing zeros', () => {
    expect(formatLatLng(TOP_PLAY)).toBe('18.5605403, 73.9610753');
    expect(formatLatLng({ latitude: 18.5, longitude: 73.96 })).toBe('18.5, 73.96');
    expect(formatLatLng({ latitude: -33.8688197123, longitude: 151.2092955 })).toBe('-33.8688197, 151.2092955');
  });

  it('round-trips through the parser', () => {
    expect(parseMapUrlCoordinates(formatLatLng(AK_SPORTS))).toEqual(AK_SPORTS);
  });
});

describe('hasCoordinates / distancesFrom', () => {
  const centers = [
    { id: 'top', ...TOP_PLAY },
    { id: 'abca', ...ABCA },
    { id: 'ak', ...AK_SPORTS },
    { id: 'nopin', latitude: null, longitude: null },
  ];

  it('knows which rows carry a usable pin', () => {
    expect(hasCoordinates(centers[0])).toBe(true);
    expect(hasCoordinates(centers[3])).toBe(false);
    expect(hasCoordinates({ latitude: 18.5, longitude: null })).toBe(false);
    expect(hasCoordinates({ latitude: 0, longitude: 0 })).toBe(false);
  });

  it('measures every pinned place and picks the nearest', () => {
    const { km, nearestId } = distancesFrom({ latitude: 18.5793, longitude: 73.9089 }, centers);
    expect([...km.keys()]).toEqual(['top', 'abca', 'ak']);
    expect(formatDistance(km.get('top')!)).toBe('5.9 km');
    expect(formatDistance(km.get('abca')!)).toBe('6.9 km');
    expect(formatDistance(km.get('ak')!)).toBe('5.2 km');
    expect(nearestId).toBe('ak');
  });

  it('names no "nearest" with fewer than two measurable places, or no location', () => {
    expect(distancesFrom({ latitude: 18.55, longitude: 73.95 }, [centers[0], centers[3]]).nearestId).toBeNull();
    const none = distancesFrom(null, centers);
    expect(none.km.size).toBe(0);
    expect(none.nearestId).toBeNull();
  });
});

describe('parseMapUrlCoordinates', () => {
  it("reads the place pin (!3d…!4d…), not the viewport, from a /maps/place/ link", () => {
    expect(parseMapUrlCoordinates(TOP_PLAY_PLACE_URL)).toEqual(TOP_PLAY);
  });

  it("reads ABCA's directions link as its destination, not the @ viewport", () => {
    const pin = parseMapUrlCoordinates(ABCA_DIRECTIONS_URL);
    expect(pin).toEqual({ latitude: 18.5537341, longitude: 73.9685663 });
    expect(pin).not.toEqual({ latitude: 18.5632243, longitude: 73.8575244 });
  });

  it('takes the LAST !1d!2d pair — earlier ones are the origin', () => {
    const url =
      'https://www.google.com/maps/dir/Home/AK+Sports/@18.56,73.9,13z/data=!4m14!4m13' +
      '!1m5!1m1!1s0x1:0x2!2m2!1d73.8567437!2d18.5204303' +
      '!1m5!1m1!1s0x3:0x4!2m2!1d73.9562742!2d18.590685!3e0';
    expect(parseMapUrlCoordinates(url)).toEqual(AK_SPORTS);
  });

  it('returns null for short share links — they carry no coordinates', () => {
    expect(parseMapUrlCoordinates('https://maps.app.goo.gl/CVhgvTMmH3G5X1qB7')).toBeNull();
    expect(parseMapUrlCoordinates('https://maps.app.goo.gl/67EwUWSnvWxUY39F6')).toBeNull();
    expect(parseMapUrlCoordinates('https://maps.app.goo.gl/iy8f6nRLmkZAqztF9?g_st=awb')).toBeNull();
    // …nor does the place-id URL they redirect to server-side.
    expect(
      parseMapUrlCoordinates(
        'https://www.google.com/maps/place/AK+Sports/data=!4m2!3m1!1s0x3bc2c3f0a1b2c3d4:0x9a8b7c6d5e4f3a2b?utm_source=mstt_1',
      ),
    ).toBeNull();
  });

  it.each([
    ['18.5605403, 73.9610753', TOP_PLAY],
    ['18.5605403,73.9610753', TOP_PLAY],
    ['  18.5605403 73.9610753  ', TOP_PLAY],
    ['(18.5605403, 73.9610753)', TOP_PLAY],
    ['18.5605403° N, 73.9610753° E', TOP_PLAY],
    ['33.8688° S, 151.2093° E', { latitude: -33.8688, longitude: 151.2093 }],
    ['-33.8688, 151.2093', { latitude: -33.8688, longitude: 151.2093 }],
  ])('accepts a bare pair: %s', (text, expected) => {
    expect(parseMapUrlCoordinates(text)).toEqual(expected);
  });

  it("accepts Google's degrees-minutes-seconds pin title", () => {
    const pin = parseMapUrlCoordinates(`18°33'37.9"N 73°57'39.9"E`);
    expect(pin!.latitude).toBeCloseTo(18.5605278, 6);
    expect(pin!.longitude).toBeCloseTo(73.9610833, 6);
  });

  it('reads lat,lng query params, preferring the destination and never saddr', () => {
    expect(parseMapUrlCoordinates('https://maps.google.com/?q=18.5605403,73.9610753')).toEqual(TOP_PLAY);
    expect(
      parseMapUrlCoordinates('https://www.google.com/maps/search/?api=1&query=18.5537341%2C73.9685663'),
    ).toEqual(ABCA);
    expect(
      parseMapUrlCoordinates(
        'https://www.google.com/maps/dir/?api=1&origin=18.5204303,73.8567437&destination=18.590685,73.9562742',
      ),
    ).toEqual(AK_SPORTS);
    expect(
      parseMapUrlCoordinates('https://maps.google.com/maps?saddr=18.5204303,73.8567437&daddr=18.5537341,73.9685663'),
    ).toEqual(ABCA);
    expect(parseMapUrlCoordinates('https://maps.google.com/?q=loc:18.5605403,73.9610753')).toEqual(TOP_PLAY);
    expect(parseMapUrlCoordinates('https://maps.google.com/?ll=18.5605403,73.9610753&z=17')).toEqual(TOP_PLAY);
    expect(parseMapUrlCoordinates('https://maps.google.com/?q=TopPlay+Kharadi')).toBeNull();
  });

  it('reads coordinates searched for, dropped as a pin, or set as the destination', () => {
    expect(
      parseMapUrlCoordinates('https://www.google.com/maps/search/18.5605403,+73.9610753/@18.56,73.96,17z'),
    ).toEqual(TOP_PLAY);
    expect(
      parseMapUrlCoordinates('https://www.google.com/maps/dir/18.5204303,73.8567437/18.5537341,73.9685663/@18.54,73.9,13z'),
    ).toEqual(ABCA);
    // Only the final stop counts: a named destination doesn't fall back to the origin.
    expect(
      parseMapUrlCoordinates('https://www.google.com/maps/dir/18.5204303,73.8567437/ABCA+Kharadi/@18.54,73.9,13z'),
    ).toBeNull();
  });

  it('trusts @lat,lng only on /maps/place/ links', () => {
    expect(parseMapUrlCoordinates('https://www.google.com/maps/place/ABCA/@18.5537341,73.9685663,17z')).toEqual(ABCA);
    expect(parseMapUrlCoordinates('https://www.google.com/maps/@18.5632243,73.8575244,12z')).toBeNull();
  });

  it('accepts a link pasted without https://', () => {
    expect(parseMapUrlCoordinates('maps.google.com/?q=18.5605403,73.9610753')).toEqual(TOP_PLAY);
  });

  it('range-checks every result', () => {
    expect(parseMapUrlCoordinates('95, 73.96')).toBeNull();
    expect(parseMapUrlCoordinates('18.56, 200')).toBeNull();
    expect(parseMapUrlCoordinates('0, 0')).toBeNull();
    expect(parseMapUrlCoordinates('https://www.google.com/maps/place/X/data=!3d118.5!4d73.9')).toBeNull();
    expect(parseMapUrlCoordinates('https://maps.google.com/?q=95.1,73.9')).toBeNull();
    expect(parseMapUrlCoordinates(`18°75'00"N 73°57'39.9"E`)).toBeNull();
  });

  it('ignores an embed-style altitude pair instead of mistaking it for a pin', () => {
    // /maps/embed?pb=!1m3!1d<altitude>!2d<lng>!3d<lat>… — !1d is not a longitude here.
    expect(
      parseMapUrlCoordinates('https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3782.4!2d73.958!3d18.560!2m3!1f0'),
    ).toBeNull();
  });

  it('returns null for empty or unrelated input', () => {
    for (const v of ['', '   ', 'hello', 'Kharadi, Pune', 'https://example.com/page', null, undefined]) {
      expect(parseMapUrlCoordinates(v as string)).toBeNull();
    }
  });
});
