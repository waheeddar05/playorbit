'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Building2, Check, ChevronDown, Loader2 } from 'lucide-react';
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
  user: { id: string; role: string; isSuperAdmin: boolean } | null;
  /** Centers this user can open the admin panel at. */
  centers: CenterOption[];
  currentCenterId: string | null;
  /** The center the server resolved, which may be outside `centers`. */
  currentCenter?: CenterOption | null;
};

/**
 * Center switcher for the admin sidebar / mobile header.
 *
 * - Shows the center the panel is actually on (the `selectedCenterId`
 *   cookie's center), even when the user can't run it. It never shows
 *   another center in its place: it used to fall back to the first center
 *   in the list, so an admin who opened the panel on a center they don't
 *   manage read "TopPlay" while every request went to the other center.
 *   Such a center is flagged "No admin access" and the list offers the
 *   user's own centers.
 * - Lists the centers the user can open the panel at: ADMIN or MODERATOR
 *   memberships, every active center for super admins.
 * - Selecting a center goes through the center context's `switchTo()`,
 *   which sets the `selectedCenterId` cookie and remounts the app — this
 *   component included, hence the module-level payload cache below so
 *   the sidebar doesn't flash "Loading…" after every switch.
 *
 * `compact` shrinks the trigger to a single-line pill suitable for the
 * mobile header where vertical space is at a premium.
 */
/** Last /api/centers/me?audience=admin payload. The admin center list
 *  doesn't depend on which center is selected, so a remount after a
 *  switch can render from it immediately and refresh in the background. */
let cachedPayload: Payload | null = null;

export function CenterSwitcher({ compact = false }: { compact?: boolean } = {}) {
  const { currentCenterId, currentCenter: contextCenter, switchTo } = useCenter();
  const [data, setData] = useState<Payload | null>(cachedPayload);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    // audience=admin → returns only the centers this user can open the panel
    // at. Super admins still see every active center.
    fetch('/api/centers/me?audience=admin')
      .then((r) => r.json())
      .then((d) => {
        // An error payload ({ error }) has no list. Keep what we had (or the
        // loading state) instead of rendering a payload with no `centers`.
        if (!Array.isArray(d?.centers)) return;
        cachedPayload = d;
        if (active) setData(d);
      })
      .catch(() => {});
    return () => { active = false; };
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

  if (!data) {
    if (compact) return null;
    return (
      <div className="px-3 py-2 rounded-xl bg-white/[0.02] border border-white/[0.06] text-xs text-slate-500 flex items-center gap-2">
        <Loader2 className="w-3 h-3 animate-spin" /> Loading…
      </div>
    );
  }

  // The context is authoritative for the selection; the payload's own
  // currentCenterId is stale after a switch until the refetch lands.
  const selectedId = currentCenterId ?? data.currentCenterId;
  const listed = data.centers.find((c) => c.id === selectedId) ?? null;
  // Name the selected center even when it isn't in the list: the user-side
  // context knows every active center, and the payload carries the
  // resolved one (a super admin's inactive center is in neither list).
  const current: Pick<CenterOption, 'name' | 'shortName' | 'isActive'> | null =
    listed ??
    (contextCenter?.id === selectedId ? contextCenter : null) ??
    (data.currentCenter?.id === selectedId ? data.currentCenter : null);
  const isSuperAdmin = data.user?.isSuperAdmin === true;
  // Super admins run every center, inactive ones included.
  const noAccess = selectedId != null && listed == null && !isSuperAdmin;
  const inactive = current?.isActive === false;
  const label = current?.shortName || current?.name || 'Select center';

  // Hide when there's nothing to switch to: no centers to run (store-only
  // admins, staff), or exactly one and the user is already on it. A user on
  // a center outside their list keeps the switcher, so they can get back.
  if (data.centers.length === 0 || (listed != null && data.centers.length <= 1)) {
    return null;
  }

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

  const tone = noAccess
    ? 'bg-amber-500/[0.08] border-amber-500/40 hover:bg-amber-500/[0.12]'
    : compact
      ? 'bg-white/[0.04] border-white/[0.08] hover:bg-white/[0.08]'
      : 'bg-white/[0.04] border-white/[0.06] hover:bg-white/[0.06] hover:border-white/[0.10]';
  const icon = noAccess ? (
    <AlertTriangle className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-amber-400 flex-shrink-0`} aria-hidden="true" />
  ) : (
    <Building2 className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-accent flex-shrink-0`} aria-hidden="true" />
  );

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        disabled={busy}
        aria-expanded={open}
        title={noAccess ? `You don’t manage ${current?.name ?? 'this center'}` : inactive ? `${current?.name} is inactive` : undefined}
        className={
          compact
            ? `flex items-center gap-1.5 px-2 py-1 rounded-lg border ${tone} transition-all text-left cursor-pointer disabled:opacity-60 max-w-[10rem]`
            : `w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border ${tone} transition-all text-left cursor-pointer disabled:opacity-60`
        }
      >
        {compact ? (
          <>
            {icon}
            <span className={`text-[11px] font-semibold truncate ${noAccess ? 'text-amber-200' : 'text-white'}`}>
              {label}
            </span>
            {noAccess && <span className="sr-only">No admin access</span>}
            {inactive && <span className="sr-only">Inactive</span>}
            {busy ? (
              <Loader2 className="w-3 h-3 text-slate-400 animate-spin flex-shrink-0" />
            ) : (
              <ChevronDown className={`w-3 h-3 text-slate-400 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
            )}
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 min-w-0">
              {icon}
              <div className="min-w-0">
                <div className={`text-[9px] uppercase tracking-wider leading-none ${noAccess ? 'text-amber-400' : 'text-slate-500'}`}>
                  {noAccess ? 'No admin access' : inactive ? 'Center · Inactive' : 'Center'}
                </div>
                <div className="text-xs font-semibold text-white truncate leading-tight mt-0.5">
                  {label}
                </div>
              </div>
            </div>
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin flex-shrink-0" />
            ) : (
              <ChevronDown className={`w-3.5 h-3.5 text-slate-400 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
            )}
          </>
        )}
      </button>

      {open && (
        // The compact trigger sits at the left of the phone header, so the
        // menu opens from its left edge. Anchored right, it ran ~40px off
        // the left of the screen.
        <div
          className={`absolute mt-1 rounded-xl bg-[#0b1726] border border-white/[0.10] shadow-2xl z-50 overflow-hidden ${
            compact ? 'left-0 min-w-[14rem]' : 'left-0 right-0'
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
          <div className="max-h-60 overflow-y-auto py-1">
            {data.centers.map((c) => {
              const active = c.id === selectedId;
              return (
                <button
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
                      {c.slug} · {c.bookingModel === 'RESOURCE_BASED' ? 'resource-based' : 'machine/pitch'}
                    </div>
                  </div>
                  {active && <Check className="w-3.5 h-3.5 text-accent flex-shrink-0" />}
                </button>
              );
            })}
          </div>
          {data.user?.isSuperAdmin && (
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
