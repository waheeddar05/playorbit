/**
 * Geo helpers shared by the user app and the server.
 *
 * Pure functions only: no `next/headers`, no Prisma, no network. Client
 * components (CenterSelector, /centers, the admin center form) import this
 * directly. The server-only half (following Google Maps short links) lives
 * in `geo-server.ts`.
 */

export interface LatLng {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_KM = 6371;

/** Great-circle (Haversine) distance between two points, in km. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

/**
 * Human distance label for a chip:
 *   < 1 km  → metres, rounded to the nearest 10 ("850 m"; never "0 m")
 *   < 10 km → one decimal ("3.2 km")
 *   ≥ 10 km → whole km ("12 km", "1,173 km")
 * A value that rounds up across a boundary takes the next format, so
 * 0.996 km reads "1.0 km", not "1000 m", and 9.96 km reads "10 km".
 */
export function formatDistance(km: number): string {
  if (!Number.isFinite(km)) return '';
  const d = Math.max(0, km);
  if (d < 1) {
    const metres = Math.max(10, Math.round((d * 1000) / 10) * 10);
    if (metres < 1000) return `${metres} m`;
  }
  const tenths = Math.round(d * 10) / 10;
  if (tenths < 10) return `${tenths.toFixed(1)} km`;
  return `${Math.round(d).toLocaleString('en-IN')} km`;
}

/** "18.5605403, 73.9610753" — what the admin Map pin field shows. */
export function formatLatLng({ latitude, longitude }: LatLng): string {
  const fmt = (n: number) => n.toFixed(7).replace(/\.?0+$/, '');
  return `${fmt(latitude)}, ${fmt(longitude)}`;
}

/** True when a row (e.g. a Center) carries a usable pin. */
export function hasCoordinates<T extends { latitude: number | null; longitude: number | null }>(
  p: T,
): p is T & LatLng {
  return isValidLatLng(p.latitude, p.longitude);
}

/**
 * Distance from `from` to every place that has a pin, plus the nearest one.
 * Places without a pin are simply absent from `km`. `nearestId` is only set
 * when at least two places could be measured — calling the only pinned
 * center "Nearest" would claim more than we know.
 */
export function distancesFrom(
  from: LatLng | null,
  places: ReadonlyArray<{ id: string; latitude: number | null; longitude: number | null }>,
): { km: Map<string, number>; nearestId: string | null } {
  const km = new Map<string, number>();
  if (!from) return { km, nearestId: null };
  let nearestId: string | null = null;
  let best = Infinity;
  for (const p of places) {
    if (!hasCoordinates(p)) continue;
    const d = distanceKm(from.latitude, from.longitude, p.latitude, p.longitude);
    km.set(p.id, d);
    if (d < best) {
      best = d;
      nearestId = p.id;
    }
  }
  return { km, nearestId: km.size >= 2 ? nearestId : null };
}

// ─── Reading a pin out of whatever the admin pasted ──────────────────────

const NUM = String.raw`[-+]?\d{1,3}(?:\.\d+)?`;

/** "18.5605, 73.9611" / "18.5605,73.9611" / "18.5605° N, 73.9611° E" / "(18.56, 73.96)". */
const DECIMAL_PAIR = new RegExp(
  String.raw`^\(?\s*(${NUM})\s*°?\s*([NSns])?\s*[,;\s]\s*(${NUM})\s*°?\s*([EWew])?\s*\)?$`,
);

/** Google's pin title: 18°33'37.9"N 73°57'39.9"E (also with ′ ″ and a comma). */
const DMS_PAIR = new RegExp(
  String.raw`^(\d{1,2})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)(?:["″]|'')?\s*([NSns])\s*,?\s*` +
    String.raw`(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)(?:["″]|'')?\s*([EWew])$`,
);

/** `q=18.56,73.96`, `query=18.56, 73.96`, `q=loc:18.56,73.96`, `q=18.56,73.96(TopPlay)`. */
const PARAM_PAIR = new RegExp(String.raw`^\s*(?:loc:\s*)?(${NUM})\s*,\s*(${NUM})(?:\s|\(|$)`);

function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    // (0, 0) is in the Atlantic — always a placeholder, never a center.
    !(lat === 0 && lng === 0)
  );
}

function toLatLng(lat: number, lng: number): LatLng | null {
  return isValidLatLng(lat, lng) ? { latitude: lat, longitude: lng } : null;
}

function signed(value: string, hemisphere: string | undefined, negative: string): number {
  const n = Number(value);
  if (!hemisphere) return n;
  return hemisphere.toUpperCase() === negative ? -Math.abs(n) : Math.abs(n);
}

function parseBareCoordinates(text: string): LatLng | null {
  const t = text.trim();
  const dec = t.match(DECIMAL_PAIR);
  if (dec) return toLatLng(signed(dec[1], dec[2], 'S'), signed(dec[3], dec[4], 'W'));

  const dms = t.match(DMS_PAIR);
  if (dms) {
    const [, latD, latM, latS, latH, lngD, lngM, lngS, lngH] = dms;
    if (Number(latM) >= 60 || Number(latS) >= 60 || Number(lngM) >= 60 || Number(lngS) >= 60) return null;
    const lat = Number(latD) + Number(latM) / 60 + Number(latS) / 3600;
    const lng = Number(lngD) + Number(lngM) / 60 + Number(lngS) / 3600;
    return toLatLng(
      Number((latH.toUpperCase() === 'S' ? -lat : lat).toFixed(7)),
      Number((lngH.toUpperCase() === 'W' ? -lng : lng).toFixed(7)),
    );
  }
  return null;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Last match of a two-number pattern that is a valid coordinate. */
function lastValidPair(text: string, pattern: RegExp, order: 'latFirst' | 'lngFirst'): LatLng | null {
  let found: LatLng | null = null;
  for (const m of text.matchAll(pattern)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const c = order === 'latFirst' ? toLatLng(a, b) : toLatLng(b, a);
    if (c) found = c;
  }
  return found;
}

function toUrl(text: string): URL | null {
  const withScheme = /^https?:\/\//i.test(text)
    ? text
    : /^[a-z0-9.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(text)
      ? `https://${text}`
      : null;
  if (!withScheme) return null;
  try {
    return new URL(withScheme);
  } catch {
    return null;
  }
}

/**
 * Pull the pin's coordinates out of a pasted map link or coordinate string,
 * without any network access. Returns null when the text carries no pin —
 * notably for short share links (maps.app.goo.gl/…), which hide it.
 *
 * Accepted, in priority order:
 *   1. a bare pair — "18.5605, 73.9611" (what Google Maps copies when you
 *      long-press / right-click a pin), "18.5605° N, 73.9611° E", or the
 *      pin title 18°33'37.9"N 73°57'39.9"E
 *   2. `!3d<lat>!4d<lng>` — the place pin in a /maps/place/ link
 *   3. the LAST `!1d<lng>!2d<lat>` — the destination of a directions link
 *      (longitude first; earlier pairs are the origin / waypoints)
 *   4. `destination` / `daddr` / `q` / `query` / `ll` params holding
 *      "lat,lng" (never `saddr`, the traveller's own start point)
 *   5. coordinates as the searched / placed / destination path segment
 *      (/maps/search/18.56,+73.96, /maps/dir/…/18.55,73.96)
 *   6. `@lat,lng` — only on /maps/place/ links. Everywhere else it is just
 *      the viewport centre, which can be kilometres from the pin (ABCA's
 *      directions link is centred on the middle of Pune).
 * Every result is range-checked.
 */
export function parseMapUrlCoordinates(input: string | null | undefined): LatLng | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text || text.length > 4096) return null;

  const bare = parseBareCoordinates(text);
  if (bare) return bare;

  const decoded = safeDecode(text);
  const pin = lastValidPair(decoded, new RegExp(String.raw`!3d(${NUM})!4d(${NUM})`, 'g'), 'latFirst');
  if (pin) return pin;
  const destination = lastValidPair(decoded, new RegExp(String.raw`!1d(${NUM})!2d(${NUM})`, 'g'), 'lngFirst');
  if (destination) return destination;

  const url = toUrl(text);
  if (!url) return null;

  for (const key of ['destination', 'daddr', 'q', 'query', 'll']) {
    const value = url.searchParams.get(key);
    const m = value?.match(PARAM_PAIR);
    const c = m ? toLatLng(Number(m[1]), Number(m[2])) : null;
    if (c) return c;
  }

  const path = safeDecode(url.pathname);
  const segments = path.split('/').filter(Boolean);
  const mapsAt = segments.indexOf('maps');
  const kind = mapsAt >= 0 ? segments[mapsAt + 1] : undefined;
  const places = segments
    .slice(mapsAt + 2)
    .filter((s) => !s.startsWith('@') && !s.startsWith('data='));
  if (kind === 'search' || kind === 'place') {
    const c = places[0] ? parseBareCoordinates(places[0].replace(/\+/g, ' ')) : null;
    if (c) return c;
  } else if (kind === 'dir') {
    // Only the final stop is the center; earlier ones are the traveller.
    const last = places[places.length - 1];
    const c = last ? parseBareCoordinates(last.replace(/\+/g, ' ')) : null;
    if (c) return c;
  }

  if (kind === 'place') {
    const at = path.match(new RegExp(String.raw`/@(${NUM}),(${NUM})(?:[,/]|$)`));
    const c = at ? toLatLng(Number(at[1]), Number(at[2])) : null;
    if (c) return c;
  }
  return null;
}
