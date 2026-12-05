/**
 * Server-only: read a center's map pin out of its Google Maps link,
 * following Google's short-link redirects when the link itself carries no
 * coordinates. Only imported by API routes — never from a client component.
 *
 * Expect the short-link path to come up empty more often than not: a
 * maps.app.goo.gl share link usually redirects to
 * `https://www.google.com/maps/place/<name>/data=!4m2!3m1!1s0x…:0x…`, a
 * place id with no coordinates — Google's JS adds them only after the page
 * runs. Callers must handle `ok: false` by asking the admin to copy the
 * pin's coordinates by hand.
 *
 * SSRF guard: every URL we fetch — the first one and every redirect hop —
 * must be https on an allowlisted Google Maps host with no port or
 * credentials. Redirects are followed manually (never by fetch itself) and
 * response bodies are never read. Only short-link hosts are actually
 * fetched: a google.com/maps page answers 200 with a JS app, so once a
 * redirect lands there its Location is parsed and the walk ends (checked
 * live 2026-12-05 — fetching it only added a second request).
 */

import { parseMapUrlCoordinates, type LatLng } from '@/lib/geo';

export const GOOGLE_MAPS_HOSTS: ReadonlySet<string> = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'maps.google.com',
  'google.com',
  'www.google.com',
  'maps.google.co.in',
  'www.google.co.in',
]);

/** Hosts that only redirect — the ones worth fetching at all. */
const SHORT_LINK_HOSTS: ReadonlySet<string> = new Set(['maps.app.goo.gl', 'goo.gl']);

export const MAX_REDIRECT_HOPS = 5;
export const RESOLVE_TIMEOUT_MS = 5000;

export type MapUrlResolution =
  | ({ ok: true; via: 'link' | 'redirect' } & LatLng)
  | {
      ok: false;
      /** invalid: not a URL · unsupported_host: not an allowlisted https Google Maps
       *  link · no_coordinates: link (and its redirects) carry no pin ·
       *  unreachable: the short link could not be followed (network/timeout). */
      reason: 'invalid' | 'unsupported_host' | 'no_coordinates' | 'unreachable';
    };

/** Parsed URL when it is https on an allowlisted Google Maps host, else null. */
export function allowlistedGoogleMapsUrl(raw: string | URL, base?: URL): URL | null {
  let url: URL;
  try {
    url = typeof raw === 'string' ? new URL(raw, base) : raw;
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password || url.port) return null;
  if (!GOOGLE_MAPS_HOSTS.has(url.hostname.toLowerCase())) return null;
  return url;
}

export async function resolveMapUrlCoordinates(
  input: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<MapUrlResolution> {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) return { ok: false, reason: 'invalid' };

  // A long link (or pasted "lat, lng") usually carries the pin itself.
  const direct = parseMapUrlCoordinates(text);
  if (direct) return { ok: true, via: 'link', ...direct };

  let start: URL;
  try {
    start = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  let current = allowlistedGoogleMapsUrl(start);
  if (!current) return { ok: false, reason: 'unsupported_host' };
  // A full google.com/maps link without a pin answers 200 with a JS app —
  // only short links redirect to something parseable.
  if (!SHORT_LINK_HOSTS.has(current.hostname.toLowerCase())) {
    return { ok: false, reason: 'no_coordinates' };
  }

  const doFetch = opts.fetchImpl ?? fetch;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? RESOLVE_TIMEOUT_MS);
  try {
    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      const res = await doFetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal,
        cache: 'no-store',
        headers: { accept: 'text/html' },
      });
      // Headers are all we need; drop the body without downloading it.
      try {
        await res.body?.cancel();
      } catch {
        // already consumed / not cancellable — nothing to release
      }
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!location) return { ok: false, reason: 'no_coordinates' };

      const next = allowlistedGoogleMapsUrl(location, current);
      // Off the allowlist (consent pages, anything else): stop, don't follow.
      if (!next) return { ok: false, reason: 'no_coordinates' };
      const coords = parseMapUrlCoordinates(next.toString());
      if (coords) return { ok: true, via: 'redirect', ...coords };
      // Landed on a full Maps page without a pin (a place id) — nothing more
      // to learn without running Google's JS.
      if (!SHORT_LINK_HOSTS.has(next.hostname.toLowerCase())) return { ok: false, reason: 'no_coordinates' };
      current = next;
    }
    return { ok: false, reason: 'no_coordinates' };
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
}
