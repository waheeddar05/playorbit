'use client';

/**
 * The player's own location, for "how far is each center?" in the center
 * pickers (navbar CenterSelector, /centers).
 *
 * - Never prompts by itself. With `auto` on (the default) it checks the
 *   Permissions API and, only if location is already *granted*, takes a fix
 *   silently; otherwise it waits for `request()`, which must come from a tap.
 * - One shared store per page: the in-flight request and the last fix live
 *   at module level, so every consumer sees the same state and a second
 *   caller joins the first request instead of starting another. The fix is
 *   also kept in sessionStorage for 30 minutes. Both matter because
 *   CenterProvider remounts the whole tree on every center switch (its
 *   `generation` key) and a reload starts the module over — distances must
 *   not vanish the moment the player picks a center.
 * - The position never leaves the device: distances are computed in the
 *   browser and nothing here talks to our API.
 * - Exposed through useSyncExternalStore, so there's no setState in an
 *   effect, and the server snapshot is "idle" — SSR renders no distances.
 */

import { useEffect, useSyncExternalStore } from 'react';
import type { LatLng } from '@/lib/geo';

export type UserLocationStatus =
  | 'idle' // not asked yet (or permission still "prompt")
  | 'locating'
  | 'ready'
  | 'denied' // permission blocked or the prompt was dismissed
  | 'unavailable' // no fix (timeout, no signal, OS location off)
  | 'unsupported'; // no navigator.geolocation (old browser / insecure context)

export interface UserCoords extends LatLng {
  /** Accuracy radius in metres, when the browser reports it. */
  accuracy: number | null;
  /** When the fix was taken (epoch ms). */
  at: number;
}

export interface UserLocation {
  coords: UserCoords | null;
  status: UserLocationStatus;
  /** Ask the browser for a fix (may show the permission prompt). Call from a tap. */
  request: () => Promise<void>;
}

interface Snapshot {
  coords: UserCoords | null;
  status: UserLocationStatus;
}

export const USER_LOCATION_STORAGE_KEY = 'po_user_location_v1';
/** How long a fix is reused (memory and sessionStorage) before a silent refresh. */
export const USER_LOCATION_MAX_AGE_MS = 30 * 60 * 1000;

const POSITION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false, // city-block accuracy is plenty for "3.2 km"
  timeout: 10_000,
  maximumAge: 5 * 60 * 1000,
};

const SERVER_SNAPSHOT: Snapshot = { coords: null, status: 'idle' };

let snapshot: Snapshot = SERVER_SNAPSHOT;
let initialised = false;
let inFlight: Promise<void> | null = null;
let permission: Promise<PermissionStatus | null> | null = null;
const listeners = new Set<() => void>();

function hasGeolocation(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.geolocation;
}

function isFresh(coords: UserCoords | null): coords is UserCoords {
  if (!coords) return false;
  const age = Date.now() - coords.at;
  return age >= 0 && age <= USER_LOCATION_MAX_AGE_MS;
}

function readStored(): UserCoords | null {
  try {
    const raw = window.sessionStorage.getItem(USER_LOCATION_STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<UserCoords>;
    const coords: UserCoords = {
      latitude: Number(v.latitude),
      longitude: Number(v.longitude),
      accuracy: typeof v.accuracy === 'number' ? v.accuracy : null,
      at: Number(v.at),
    };
    if (
      !Number.isFinite(coords.latitude) ||
      !Number.isFinite(coords.longitude) ||
      Math.abs(coords.latitude) > 90 ||
      Math.abs(coords.longitude) > 180
    ) {
      return null;
    }
    return isFresh(coords) ? coords : null;
  } catch {
    return null; // storage disabled / malformed — just ask again
  }
}

function writeStored(coords: UserCoords): void {
  try {
    window.sessionStorage.setItem(USER_LOCATION_STORAGE_KEY, JSON.stringify(coords));
  } catch {
    // Private mode / quota — the in-memory copy still covers this page.
  }
}

/** First client read: pick up a recent fix from this tab, detect support. */
function ensureInitialised(): void {
  if (initialised || typeof window === 'undefined') return;
  initialised = true;
  const stored = readStored();
  if (stored) snapshot = { coords: stored, status: 'ready' };
  else if (!hasGeolocation()) snapshot = { coords: null, status: 'unsupported' };
}

function setSnapshot(next: Snapshot): void {
  snapshot = next;
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): Snapshot {
  ensureInitialised();
  return snapshot;
}

function getServerSnapshot(): Snapshot {
  return SERVER_SNAPSHOT;
}

function locate(): Promise<void> {
  if (inFlight) return inFlight;
  let resolve!: () => void;
  const request = new Promise<void>((r) => {
    resolve = r;
  });
  // Registered before asking, so a callback that fires synchronously still
  // clears it (and a second caller in the meantime joins this request).
  inFlight = request;
  let settled = false;
  const done = (next: Snapshot) => {
    if (settled) return;
    settled = true;
    if (inFlight === request) inFlight = null;
    setSnapshot(next);
    resolve();
  };
  setSnapshot({ coords: snapshot.coords, status: 'locating' });
  try {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: UserCoords = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
          at: Date.now(),
        };
        writeStored(coords);
        done({ coords, status: 'ready' });
      },
      (err) => {
        // 1 = PERMISSION_DENIED (also a dismissed prompt); 2/3 = no fix / timeout.
        // An earlier fix stays on screen — it is still this player's position.
        done({ coords: snapshot.coords, status: err?.code === 1 ? 'denied' : 'unavailable' });
      },
      POSITION_OPTIONS,
    );
  } catch {
    done({ coords: snapshot.coords, status: 'unavailable' });
  }
  return request;
}

function queryPermission(): Promise<PermissionStatus | null> {
  if (!permission) {
    permission = (async () => {
      try {
        const status = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
        if (!status) return null;
        // Location switched on/off in site settings while the page is open.
        status.addEventListener?.('change', () => {
          if (status.state === 'granted') void locateSilentlyIfPermitted();
          else if (status.state === 'denied' && !snapshot.coords) setSnapshot({ coords: null, status: 'denied' });
          else if (status.state === 'prompt' && snapshot.status === 'denied') {
            setSnapshot({ coords: snapshot.coords, status: snapshot.coords ? 'ready' : 'idle' });
          }
        });
        return status;
      } catch {
        return null; // Safari < 16 and friends can't query geolocation — wait for a tap
      }
    })();
  }
  return permission;
}

/**
 * Take a fix without ever showing a prompt: only when the browser says
 * location is already granted, and only if we have no fresh fix or request
 * running. When it is already denied, say so up front so the UI can show
 * "Location is off" instead of a button that would fail instantly.
 */
export async function locateSilentlyIfPermitted(): Promise<void> {
  if (typeof window === 'undefined') return;
  ensureInitialised();
  if (!hasGeolocation()) return;
  if (inFlight || isFresh(snapshot.coords)) return;
  const status = await queryPermission();
  if (!status) return;
  if (status.state === 'granted') {
    if (!inFlight && !isFresh(snapshot.coords)) await locate();
  } else if (status.state === 'denied' && !snapshot.coords && snapshot.status !== 'denied') {
    setSnapshot({ coords: null, status: 'denied' });
  }
}

/** Ask for a fix — may show the browser's permission prompt, so call it from a tap. */
export function requestUserLocation(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  ensureInitialised();
  if (!hasGeolocation()) {
    if (snapshot.status !== 'unsupported') setSnapshot({ coords: snapshot.coords, status: 'unsupported' });
    return Promise.resolve();
  }
  return locate();
}

/**
 * @param options.auto  Run the silent granted-permission check when this is
 *   (or becomes) true. Defaults to true. The navbar selector passes its
 *   open state so location is only touched while the player is choosing.
 */
export function useUserLocation(options: { auto?: boolean } = {}): UserLocation {
  const auto = options.auto ?? true;
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  useEffect(() => {
    if (auto) void locateSilentlyIfPermitted();
  }, [auto]);
  return { coords: state.coords, status: state.status, request: requestUserLocation };
}
