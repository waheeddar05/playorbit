'use client';

/**
 * Client store for in-app notices: the notices per center and the
 * player's dismissals, both mirrored to localStorage.
 *
 * Why a store and not component state:
 * - The banner (`AppNotices`) and the Alerts page read the same list; one
 *   fetch serves both.
 * - Cached notices render the moment the center is known on the next app
 *   open, instead of popping in after the fetch and shoving the page down.
 * - `useSyncExternalStore` keeps the components free of setState-in-effect
 *   (the repo's react-hooks lint rules forbid it), and its server snapshot
 *   keeps SSR and hydration empty, so nothing mismatches.
 *
 * The API sends the live notices plus those starting within 24 hours, and
 * the store keeps only what is live right now (`isNoticeLive`). The live
 * list is re-derived whenever a start or end time has passed since it was
 * last worked out — checked on every read, when the app comes back to the
 * foreground, and by a timer set for the next one — so a notice appears
 * and disappears on time while the app stays open, even if the phone slept
 * through the moment.
 */

import { useSyncExternalStore } from 'react';
import { isNoticeLive, noticeDismissKey, type PublicNotice } from '@/lib/notices';

const CACHE_KEY = 'po_notices_cache_v1';
const DISMISSED_KEY = 'po_notices_dismissed_v1';
/** Dismissals kept; oldest dropped first. Notices are few and short-lived. */
const MAX_DISMISSED = 100;
/** Don't refetch more often than this (focus / interval refreshes). */
export const NOTICES_REFRESH_MS = 5 * 60 * 1000;
/** setTimeout's ceiling (~24.8 days); later boundaries re-arm on wake. */
const MAX_TIMER_MS = 2 ** 31 - 1;

const EMPTY: PublicNotice[] = [];
const EMPTY_SET: ReadonlySet<string> = new Set();

// ─── Shape check ─────────────────────────────────────────────────────

/**
 * Cached or fetched data is checked entry by entry before anything renders
 * it. A malformed entry (an old shape left in storage, a bad response)
 * would otherwise throw inside the banner on every page load, before the
 * refetch that could replace it ever ran.
 */
function isNoticeShape(n: unknown): n is PublicNotice {
  if (!n || typeof n !== 'object') return false;
  const o = n as Record<string, unknown>;
  const strOrNull = (v: unknown) => v == null || typeof v === 'string';
  return (
    typeof o.id === 'string' &&
    typeof o.title === 'string' &&
    typeof o.message === 'string' &&
    typeof o.tone === 'string' &&
    typeof o.updatedAt === 'string' &&
    strOrNull(o.startsAt) &&
    strOrNull(o.endsAt) &&
    strOrNull(o.linkUrl) &&
    strOrNull(o.linkLabel)
  );
}

function cleanList(list: unknown): PublicNotice[] {
  return Array.isArray(list) ? list.filter(isNoticeShape) : EMPTY;
}

// ─── Subscriptions ───────────────────────────────────────────────────

const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function onStorage(e: StorageEvent) {
  // Another tab wrote — drop our copy so the next read reloads it.
  if (e.key === CACHE_KEY) {
    byCenter = null;
    scheduleBoundaryTick();
    emit();
  } else if (e.key === DISMISSED_KEY) {
    emit();
  }
}

/** Back in the foreground: timers may not have run while asleep. */
function onVisible() {
  if (document.visibilityState !== 'visible') return;
  scheduleBoundaryTick();
  emit(); // reads re-derive the live list if a start/end passed meanwhile
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  if (listeners.size === 1) {
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    scheduleBoundaryTick();
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0) {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
      clearBoundaryTick();
    }
  };
}

// ─── Notices per center ──────────────────────────────────────────────

let byCenter: Record<string, PublicNotice[]> | null = null;
const liveMemo = new Map<string, { source: PublicNotice[]; nextChangeAt: number; live: PublicNotice[] }>();
const lastFetchAt = new Map<string, number>();
const inFlight = new Map<string, Promise<void>>();
let boundaryTimer: ReturnType<typeof setTimeout> | null = null;

function readCache(): Record<string, PublicNotice[]> {
  if (byCenter) return byCenter;
  let parsed: unknown = null;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const next: Record<string, PublicNotice[]> = {};
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [centerId, list] of Object.entries(parsed as Record<string, unknown>)) {
      next[centerId] = cleanList(list);
    }
  }
  byCenter = next;
  return byCenter;
}

function writeCache(centerId: string, notices: PublicNotice[]) {
  byCenter = { ...readCache(), [centerId]: notices };
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(byCenter));
  } catch {
    // Storage full / disabled — the in-memory copy still serves this tab.
  }
  scheduleBoundaryTick();
  emit();
}

/** The first start or end time after `now` among these notices (Infinity if none). */
function nextBoundaryAfter(list: readonly PublicNotice[], now: number): number {
  let next = Infinity;
  for (const n of list) {
    for (const t of [n.startsAt, n.endsAt]) {
      const ms = t ? Date.parse(t) : NaN;
      if (ms > now && ms < next) next = ms;
    }
  }
  return next;
}

function clearBoundaryTick() {
  if (boundaryTimer) clearTimeout(boundaryTimer);
  boundaryTimer = null;
}

/** Wake at the next start/end time among cached notices and re-read. */
function scheduleBoundaryTick() {
  clearBoundaryTick();
  if (typeof window === 'undefined' || listeners.size === 0) return;
  const now = Date.now();
  let next = Infinity;
  for (const list of Object.values(readCache())) next = Math.min(next, nextBoundaryAfter(list, now));
  if (next === Infinity) return;
  boundaryTimer = setTimeout(() => {
    boundaryTimer = null;
    emit();
    scheduleBoundaryTick();
  }, Math.min(next - now + 250, MAX_TIMER_MS));
}

function liveSnapshot(centerId: string | null): PublicNotice[] {
  if (!centerId) return EMPTY;
  const source = readCache()[centerId];
  if (!source || source.length === 0) return EMPTY;
  const nowMs = Date.now();
  const memo = liveMemo.get(centerId);
  // Same list and no start/end passed since it was worked out: hand back
  // the very same array, as useSyncExternalStore requires.
  if (memo && memo.source === source && nowMs < memo.nextChangeAt) return memo.live;
  const now = new Date(nowMs);
  const live = source.filter((n) =>
    isNoticeLive({ isActive: true, startsAt: n.startsAt, endsAt: n.endsAt }, now),
  );
  const entry = {
    source,
    nextChangeAt: nextBoundaryAfter(source, nowMs),
    live: live.length === source.length ? source : live.length === 0 ? EMPTY : live,
  };
  liveMemo.set(centerId, entry);
  return entry.live;
}

/**
 * Fetch the notices for `centerId` (the server resolves the center from
 * the same cookie). Deduped per center; throttled to one fetch per
 * NOTICES_REFRESH_MS unless `force`.
 */
export function refreshNotices(centerId: string, { force = false } = {}): Promise<void> {
  const pending = inFlight.get(centerId);
  if (pending) return pending;
  const last = lastFetchAt.get(centerId);
  if (!force && last !== undefined && Date.now() - last < NOTICES_REFRESH_MS) {
    return Promise.resolve();
  }
  lastFetchAt.set(centerId, Date.now());

  const run = (async () => {
    try {
      const res = await fetch('/api/notices', { cache: 'no-store' });
      // Signed out, the middleware answers with a redirect to an HTML
      // page rather than JSON — nothing to show then.
      const isJson = res.headers.get('content-type')?.includes('application/json') ?? false;
      if (!res.ok || res.redirected || !isJson) return;
      const data = (await res.json()) as { centerId?: string | null; notices?: unknown };
      // The cookie may have moved on (center switched mid-flight): only
      // store an answer about the center we asked for.
      if (data.centerId !== centerId || !Array.isArray(data.notices)) return;
      writeCache(centerId, cleanList(data.notices));
    } catch {
      // Offline / blip — keep the cached copy and let the next trigger retry.
      lastFetchAt.delete(centerId);
    } finally {
      inFlight.delete(centerId);
    }
  })();
  inFlight.set(centerId, run);
  return run;
}

/** Live notices for a center, from the cache; empty on the server. */
export function useLiveNotices(centerId: string | null): PublicNotice[] {
  return useSyncExternalStore(
    subscribe,
    () => liveSnapshot(centerId),
    () => EMPTY,
  );
}

// ─── Dismissals ──────────────────────────────────────────────────────

let dismissedRaw: string | null | undefined; // undefined = never read
let dismissedSet: ReadonlySet<string> = EMPTY_SET;

function parseDismissed(raw: string | null): ReadonlySet<string> {
  try {
    const list: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

function dismissedSnapshot(): ReadonlySet<string> {
  let raw: string | null;
  try {
    raw = localStorage.getItem(DISMISSED_KEY);
  } catch {
    // Storage disabled — keep whatever this tab dismissed in memory.
    raw = dismissedRaw ?? null;
  }
  if (raw !== dismissedRaw) {
    dismissedRaw = raw;
    dismissedSet = parseDismissed(raw);
  }
  return dismissedSet;
}

export function dismissNotice(notice: Pick<PublicNotice, 'id' | 'updatedAt'>): void {
  const key = noticeDismissKey(notice);
  const next = [...dismissedSnapshot()].filter((k) => k !== key);
  next.push(key);
  const kept = next.slice(-MAX_DISMISSED);
  const raw = JSON.stringify(kept);
  try {
    localStorage.setItem(DISMISSED_KEY, raw);
  } catch {
    // Storage disabled — the in-memory set below still hides it here.
  }
  dismissedRaw = raw;
  dismissedSet = new Set(kept);
  emit();
}

/** Dismissal keys (see `noticeDismissKey`). Empty on the server. */
export function useDismissedNotices(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, dismissedSnapshot, () => EMPTY_SET);
}

/** Test hook: forget every in-memory copy. */
export function __resetNoticesStoreForTests() {
  clearBoundaryTick();
  byCenter = null;
  liveMemo.clear();
  lastFetchAt.clear();
  inFlight.clear();
  dismissedRaw = undefined;
  dismissedSet = EMPTY_SET;
}
