'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Building2, Check, ChevronDown, Loader2, PowerOff } from 'lucide-react';
import { useCenter } from '@/lib/center-context';

type CenterOption = {
  id: string;
  slug: string;
  name: string;
  shortName: string | null;
  isActive?: boolean;
  bookingModel: 'MACHINE_PITCH' | 'RESOURCE_BASED';
};

type Payload = {
  user: {
    id: string;
    role: string;
    isSuperAdmin: boolean;
    /** Centers where the user holds an ADMIN membership, active or not. */
    adminCenterIds?: string[];
    /** Centers where the user holds a MODERATOR membership, active or not. */
    moderatorCenterIds?: string[];
  } | null;
  /** Active centers this user can open the admin panel at. */
  centers: CenterOption[];
  currentCenterId: string | null;
  /** The center the server resolved, which may be outside `centers`. */
  currentCenter?: CenterOption | null;
};

/**
 * Center switcher for the admin sidebar / mobile header.
 *
 * - Shows the center the panel is actually on: the one the server resolves
 *   (the `selectedCenterId` cookie, else the user's first membership, else
 *   the default center), even when the user can't run it. It never shows
 *   another center in its place. It used to fall back to the first center
 *   in the list, so an admin who opened the panel on a center they don't
 *   manage read "TopPlay" while every request went to the other center.
 *   Such a center is shown amber, "Not your center", and the list offers
 *   the user's own centers.
 * - Lists the active centers the user can open the panel at: ADMIN or
 *   MODERATOR memberships, every active center for super admins. Access is
 *   judged by those memberships, so an inactive center the user runs reads
 *   "Inactive", not "Not your center". On the phone pill that is a
 *   power-off icon (the word would crowd the header) and the open menu says
 *   so. A center the user only moderates is captioned "Moderator".
 * - Selecting a center goes through the center context's `switchTo()`,
 *   which sets the `selectedCenterId` cookie and remounts the app. This
 *   component remounts too, hence the module-level payload cache below, so
 *   the sidebar doesn't flash "Loading…" after every switch.
 * - A failed load is retried (the endpoint answers 503 on a database cold
 *   start). If it keeps failing, the trigger still names the center, from
 *   the center context, but can't switch until a reload.
 *
 * `compact` shrinks the trigger to a single-line pill suitable for the
 * mobile header where vertical space is at a premium.
 */
/** Last good /api/centers/me?audience=admin payload. The admin center list
 *  doesn't depend on which center is selected, so a remount after a
 *  switch can render from it immediately and refresh in the background. */
let cachedPayload: Payload | null = null;

/** Wait before each retry of a failed load. Exported so tests can shorten it. */
export const RETRY_DELAYS_MS: number[] = [1500, 4000];

/** The admin list, or null for an error payload or a network failure. */
async function loadAdminCenters(): Promise<Payload | null> {
  try {
    const res = await fetch('/api/centers/me?audience=admin');
    const d = await res.json();
    return Array.isArray(d?.centers) ? (d as Payload) : null;
  } catch {
    return null;
  }
}

export function CenterSwitcher({ compact = false }: { compact?: boolean } = {}) {
  const { currentCenterId, currentCenter: contextCenter, switchTo } = useCenter();
  const [data, setData] = useState<Payload | null>(cachedPayload);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      void loadAdminCenters().then((d) => {
        if (d) {
          cachedPayload = d;
          if (active) setData(d);
          return;
        }
        if (!active) return;
        // An error payload ({ error }) has no list. Keep what we have and try
        // again; after the last retry, stop and say so.
        const delay = RETRY_DELAYS_MS[n];
        if (delay === undefined) {
          setFailed(true);
          return;
        }
        timer = setTimeout(() => attempt(n + 1), delay);
      });
    };
    attempt(0);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Close on outside click
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!ref.current) return;
      if (!ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  // The context is authoritative for the selection; the payload's own
  // currentCenterId is stale after a switch until the refetch lands.
  const selectedId = currentCenterId ?? data?.currentCenterId ?? null;
  const centers = data?.centers ?? [];
  const listed = centers.find((c) => c.id === selectedId) ?? null;
  // Name the selected center even when it isn't in the list: the user-side
  // context knows every active center, and the payload carries the
  // resolved one (an inactive center is in neither list). Both are checked
  // against the selection, because a payload fetched before a switch still
  // names the old center.
  const current: Pick<CenterOption, 'name' | 'shortName' | 'isActive'> | null =
    listed ??
    (contextCenter?.id === selectedId ? contextCenter : null) ??
    (data?.currentCenter?.id === selectedId ? data.currentCenter : null);
  const label = current?.shortName || current?.name || null;
  const inactive = current?.isActive === false;

  const isSuperAdmin = data?.user?.isSuperAdmin === true;
  const adminIds = data?.user?.adminCenterIds ?? [];
  const moderatorIds = data?.user?.moderatorCenterIds ?? [];
  const moderatesOnly = (id: string) => !isSuperAdmin && !adminIds.includes(id) && moderatorIds.includes(id);
  // Super admins run every center, inactive ones included.
  const noAccess =
    data != null &&
    selectedId != null &&
    !isSuperAdmin &&
    listed == null &&
    !adminIds.includes(selectedId) &&
    !moderatorIds.includes(selectedId);
  const moderating = data != null && selectedId != null && moderatesOnly(selectedId);

  if (!data) {
    // Still loading. Once every retry has failed, name the center from the
    // app's own context instead, so the panel is never on an unnamed center.
    if (!failed || !label) {
      if (compact) return null;
      return (
        <div className="px-3 py-2 rounded-xl bg-white/[0.02] border border-white/[0.06] text-xs text-slate-500 flex items-center gap-2">
          {failed ? (
            'Couldn’t load centers'
          ) : (
            <>
              <Loader2 className="w-3 h-3 animate-spin" /> Loading…
            </>
          )}
        </div>
      );
    }
  } else if (centers.length === 0 || (listed != null && centers.length <= 1)) {
    // Nothing to switch to: no centers to run (store-only admins, staff), or
    // exactly one and the user is on it. A user on a center outside their
    // list keeps the switcher, so they can get back.
    return null;
  }

  // Loaded nothing after every retry: name only, no list to switch to.
  const unavailable = data == null;

  const select = async (centerId: string) => {
    if (centerId === selectedId) {
      setOpen(false);
      return;
    }
    setBusy(true);
    // On success the app remounts, taking this instance with it.
    const ok = await switchTo(centerId);
    if (!ok) {
      alert('Failed to switch center');
      setBusy(false);
    }
  };

  const caption = noAccess
    ? 'Not your center'
    : inactive
      ? 'Center · Inactive'
      : moderating
        ? 'Center · Moderator'
        : 'Center';
  const hint = unavailable
    ? 'Couldn’t load your centers. Reload to switch.'
    : noAccess
      ? `You don’t manage ${current?.name ?? 'this center'}`
      : inactive
        ? `${current?.name} is inactive`
        : undefined;
  const tone = noAccess
    ? 'bg-amber-500/[0.08] border-amber-500/40 hover:bg-amber-500/[0.12]'
    : compact
      ? 'bg-white/[0.04] border-white/[0.08] hover:bg-white/[0.08]'
      : 'bg-white/[0.04] border-white/[0.06] hover:bg-white/[0.06] hover:border-white/[0.10]';
  const iconSize = compact ? 'w-3 h-3' : 'w-3.5 h-3.5';
  const icon = noAccess ? (
    <AlertTriangle className={`${iconSize} text-amber-400 flex-shrink-0`} aria-hidden="true" />
  ) : inactive ? (
    <PowerOff className={`${iconSize} text-slate-400 flex-shrink-0`} aria-hidden="true" />
  ) : (
    <Building2 className={`${iconSize} text-accent flex-shrink-0`} aria-hidden="true" />
  );
  const status = busy ? (
    <Loader2 className={`${iconSize} text-slate-400 animate-spin flex-shrink-0`} />
  ) : unavailable ? null : (
    <ChevronDown className={`${iconSize} text-slate-400 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
  );

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={busy || unavailable}
        aria-expanded={open}
        title={hint}
        className={
          compact
            ? `flex items-center gap-1.5 px-2 py-1 rounded-lg border ${tone} transition-all text-left cursor-pointer disabled:opacity-60 disabled:cursor-default max-w-[10rem]`
            : `w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border ${tone} transition-all text-left cursor-pointer disabled:opacity-60 disabled:cursor-default`
        }
      >
        {compact ? (
          <>
            {icon}
            <span
              className={`text-[11px] font-semibold truncate ${
                noAccess ? 'text-amber-200' : inactive ? 'text-slate-300' : 'text-white'
              }`}
            >
              {label ?? 'Select center'}
            </span>
            {inactive && <span className="sr-only">Inactive</span>}
            {noAccess && <span className="sr-only">Not your center</span>}
            {moderating && <span className="sr-only">Moderator</span>}
            {status}
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 min-w-0">
              {icon}
              <div className="min-w-0">
                <div className={`text-[9px] uppercase tracking-wider leading-none ${noAccess ? 'text-amber-400' : 'text-slate-500'}`}>
                  {caption}
                </div>
                <div className="text-xs font-semibold text-white truncate leading-tight mt-0.5">
                  {label ?? 'Select center'}
                </div>
              </div>
            </div>
            {status}
          </>
        )}
      </button>

      {open && data && (
        // The compact trigger sits at the left of the phone header, so the
        // menu opens from its left edge at a fixed width (long names
        // truncate). Anchored right, it ran ~40px off the left of the screen.
        <div
          className={`absolute mt-1 rounded-xl bg-[#0b1726] border border-white/[0.10] shadow-2xl z-50 overflow-hidden ${
            compact ? 'left-0 w-56' : 'left-0 right-0'
          }`}
        >
          {noAccess && (
            <div className="px-3 py-2 border-b border-white/[0.06] bg-amber-500/[0.06]">
              <p className="text-[11px] font-semibold text-amber-300 leading-snug">
                You don’t manage {current?.name ?? 'this center'}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">Switch to one of your centers:</p>
            </div>
          )}
          {!noAccess && inactive && (
            <div className="px-3 py-2 border-b border-white/[0.06] bg-white/[0.03]">
              <p className="text-[11px] font-semibold text-slate-300 leading-snug">
                {current?.name} is inactive
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">Players can’t see it or book it.</p>
            </div>
          )}
          <div className="max-h-60 overflow-y-auto py-1">
            {data.centers.map((c) => {
              const active = c.id === selectedId;
              return (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => select(c.id)}
                  aria-current={active ? 'true' : undefined}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    active ? 'bg-accent/10' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className={`text-xs font-medium truncate ${active ? 'text-accent' : 'text-white'}`}>
                      {c.name}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {c.slug}
                      {moderatesOnly(c.id) && ' · moderator'}
                      {' · '}
                      {c.bookingModel === 'RESOURCE_BASED' ? 'resource-based' : 'machine/pitch'}
                    </div>
                  </div>
                  {active && <Check className="w-3.5 h-3.5 text-accent flex-shrink-0" />}
                </button>
              );
            })}
          </div>
          {isSuperAdmin && (
            <Link
              href="/admin/centers"
              className="block px-3 py-2 text-[11px] text-slate-400 hover:text-white hover:bg-white/[0.04] border-t border-white/[0.06]"
            >
              Manage centers →
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
