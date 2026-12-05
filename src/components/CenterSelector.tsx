'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MapPin, ChevronDown, Check, Navigation, LocateOff, Loader2 } from 'lucide-react';
import { useCenter } from '@/lib/center-context';
import { distancesFrom, formatDistance, hasCoordinates } from '@/lib/geo';
import { useUserLocation } from '@/lib/use-user-location';

/** Keep the dropdown at least this far inside the screen edge. */
const VIEWPORT_MARGIN_PX = 8;

/**
 * Compact center selector for the user-facing Navbar.
 *
 * - Hidden when there's only one active center (no UX value).
 * - Shows current center's short name as a pill; click → dropdown.
 * - Dropdown lists every active center; selecting one calls switchTo()
 *   which sets the cookie and reloads the page.
 * - Distance: once the player's location is known, each center with a map
 *   pin shows how far it is ("3.2 km") and the closest is marked Nearest.
 *   The list keeps the admin's display order. Location is never asked for
 *   on its own: opening the dropdown only takes a fix silently when the
 *   browser already allows it; otherwise a "Show distance from me" row
 *   asks on tap (useUserLocation). The row is hidden when no center has a
 *   pin or the browser has no geolocation.
 * - "See all centers" link at the bottom routes to /centers for the
 *   richer view (addresses, contacts, sorted by distance).
 * - The dropdown hangs from the pill's right edge, but flips to its left
 *   edge when that would run off-screen — on a phone, an admin's navbar
 *   (profile, admin, support, logout) pushes the pill to the left.
 */
export function CenterSelector({ compact = false }: { compact?: boolean }) {
  const { centers, currentCenter, switchTo, loading } = useCenter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Only touch location while the player is actually choosing.
  const { coords, status, request } = useUserLocation({ auto: open });
  const { km, nearestId } = distancesFrom(coords, centers);
  const anyPinned = centers.some((c) => hasCoordinates(c));
  const showLocateRow = !coords && anyPinned && status !== 'unsupported';

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!ref.current) return;
      if (!ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  // Measured before paint, so a flipped panel never flashes off-screen.
  // Inline style, not state: React never sets `style` on the panel, and it
  // unmounts on close, so the next open starts right-aligned again.
  // Re-measured when distance chips or the location row change its width.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    if (panel.getBoundingClientRect().left < VIEWPORT_MARGIN_PX) {
      panel.style.left = '0';
      panel.style.right = 'auto';
    }
  }, [open, km.size, status]);

  if (loading || centers.length <= 1) return null;

  const label = currentCenter?.shortName || currentCenter?.name || 'Choose center';

  const handleSelect = async (id: string) => {
    if (id === currentCenter?.id) {
      setOpen(false);
      return;
    }
    setBusy(id);
    const ok = await switchTo(id);
    if (!ok) setBusy(null);
    // switchTo() reloads on success, so no further work needed.
  };

  return (
    <div className="relative" ref={ref}>
      {/* The selector decides every slot, price and package the user sees,
          so it reads as a control rather than a caption: an accent-ringed
          pill, a "Center" label over the name, and the location count. */}
      <button
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center rounded-xl font-medium transition-all cursor-pointer border border-accent/50 bg-accent/10 text-white shadow-[0_0_14px_rgba(56,189,248,0.25)] hover:bg-accent/20 hover:border-accent active:scale-95 ${
          open ? 'bg-accent/20 border-accent' : ''
        } ${compact ? 'gap-1.5 pl-2 pr-1.5 py-1' : 'gap-2 px-3 py-1.5'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Current location: ${label}. ${centers.length} locations available — switch center`}
      >
        <MapPin className={`flex-shrink-0 text-accent ${compact ? 'w-4 h-4' : 'w-[18px] h-[18px]'}`} />
        <span className="flex flex-col items-start leading-none min-w-0">
          <span className={`uppercase tracking-wider font-bold text-accent/80 ${compact ? 'text-[8px]' : 'text-[9px]'}`}>
            Center
          </span>
          <span className={`truncate font-semibold text-white mt-0.5 ${compact ? 'text-xs max-w-[6.5rem]' : 'text-sm max-w-[9rem]'}`}>
            {label}
          </span>
        </span>
        {/* Count chip — the always-visible cue that PlayOrbit is multi-location.
            Survives dismissal of the MultiCenterBanner so "there are N centers"
            is never fully hidden while 2+ exist. */}
        <span
          className={`flex items-center justify-center rounded-full bg-accent text-primary font-bold leading-none ${
            compact ? 'text-[9px] min-w-[15px] h-[15px] px-1' : 'text-[10px] min-w-[16px] h-4 px-1'
          }`}
          aria-hidden="true"
        >
          {centers.length}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 text-accent transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          ref={panelRef}
          className={`absolute right-0 top-full mt-1 max-w-[calc(100vw-1rem)] rounded-xl bg-[#0b1726] border border-white/[0.10] shadow-2xl overflow-hidden z-50 ${
            // Room for a distance chip without truncating center names.
            anyPinned ? 'min-w-[16rem]' : 'min-w-[12rem]'
          }`}
        >
          {showLocateRow && (
            <div className="border-b border-white/[0.06]">
              {status === 'locating' ? (
                <div role="status" className="flex items-center gap-1.5 px-3 py-2 text-[11px] text-slate-400">
                  <Loader2 className="w-3 h-3 animate-spin flex-shrink-0" />
                  Locating…
                </div>
              ) : status === 'denied' || status === 'unavailable' ? (
                // Muted, but still a retry: a dismissed prompt can be shown again.
                <button
                  type="button"
                  onClick={() => void request()}
                  className="w-full flex items-center gap-1.5 px-3 py-2 text-left text-[11px] text-slate-500 hover:text-slate-300 hover:bg-white/[0.04] cursor-pointer"
                >
                  <LocateOff className="w-3 h-3 flex-shrink-0" />
                  {status === 'denied'
                    ? 'Location is off — allow it to see distances'
                    : 'Couldn’t get your location — tap to retry'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void request()}
                  className="w-full flex items-center gap-1.5 px-3 py-2 text-left text-[11px] font-medium text-accent hover:bg-white/[0.04] cursor-pointer"
                >
                  <Navigation className="w-3 h-3 flex-shrink-0" />
                  Show distance from me
                </button>
              )}
            </div>
          )}
          <div className="py-1 max-h-72 overflow-y-auto" role="listbox">
            {centers.map((c) => {
              const active = c.id === currentCenter?.id;
              const isBusy = busy === c.id;
              const distance = km.get(c.id);
              const nearest = c.id === nearestId;
              return (
                <button
                  key={c.id}
                  onClick={() => handleSelect(c.id)}
                  disabled={isBusy}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    active ? 'bg-accent/10' : 'hover:bg-white/[0.04]'
                  } ${isBusy ? 'opacity-60' : ''}`}
                  role="option"
                  aria-selected={active}
                >
                  <div className="min-w-0">
                    <div className={`text-xs font-medium truncate ${active ? 'text-accent' : 'text-white'}`}>
                      {c.name}
                    </div>
                    {(c.city || nearest) && (
                      <div className="text-[10px] text-slate-500 truncate">
                        {c.city}
                        {nearest && (
                          <>
                            {c.city ? ' · ' : ''}
                            <span className="text-[9px] uppercase tracking-wider font-bold text-emerald-400">
                              Nearest
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  {(distance !== undefined || active) && (
                    <span className="flex items-center gap-1.5 flex-shrink-0">
                      {distance !== undefined && (
                        <span className="text-[10px] font-semibold tabular-nums whitespace-nowrap text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-md px-1.5 py-0.5">
                          {formatDistance(distance)}
                        </span>
                      )}
                      {active && <Check className="w-3.5 h-3.5 text-accent flex-shrink-0" />}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <Link
            href="/centers"
            onClick={() => setOpen(false)}
            className="block px-3 py-2 text-[11px] text-slate-400 hover:text-white hover:bg-white/[0.04] border-t border-white/[0.06]"
          >
            See all centers →
          </Link>
        </div>
      )}
    </div>
  );
}
