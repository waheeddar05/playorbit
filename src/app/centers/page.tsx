'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Building2, MapPin, Phone, Mail, Check, Loader2, Navigation, ArrowRight } from 'lucide-react';
import { useCenter, type PublicCenter } from '@/lib/center-context';
import { ContactFooter } from '@/components/ContactFooter';
import { distancesFrom, formatDistance, hasCoordinates, type LatLng } from '@/lib/geo';
import { useUserLocation } from '@/lib/use-user-location';

/**
 * /centers — public listing of every active PlayOrbit center.
 *
 * - Anyone can browse it, even unauthenticated visitors.
 * - Distance: each center with a map pin shows how far it is from the
 *   player, the list sorts nearest-first and the closest card is marked
 *   Nearest. When the browser already allows location this happens on its
 *   own; otherwise the "Use my location" button asks (useUserLocation —
 *   the position stays on the device).
 * - Tapping a center calls /api/centers/select and redirects to /slots
 *   (or back to the URL the user came from via `?next=/foo`).
 */

export default function CentersPage() {
  // useSearchParams() forces client-side bailout from prerender — Next.js
  // requires the consumer to be inside a Suspense boundary so SSG can emit
  // a fallback shell.
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      }
    >
      <CentersPageInner />
    </Suspense>
  );
}

function CentersPageInner() {
  const router = useRouter();
  const search = useSearchParams();
  const next = search.get('next') || '/slots';
  const { centers, currentCenterId, switchTo, loading } = useCenter();
  const [switching, setSwitching] = useState<string | null>(null);
  // Never prompts by itself: a fix is taken silently only when location is
  // already allowed; otherwise the button below asks on tap.
  const { coords, status: geoStatus, request: requestLocation } = useUserLocation();
  const anyPinned = centers.some((c) => hasCoordinates(c));

  const sortedCenters = sortCenters(centers, coords);

  const handleSelect = async (centerId: string) => {
    setSwitching(centerId);
    const ok = await switchTo(centerId);
    if (!ok) {
      setSwitching(null);
      return;
    }
    // switchTo() does a full reload. If it returns first (rare), navigate manually.
    router.push(next);
  };

  return (
    <div className="min-h-[calc(100vh-56px)] overflow-x-hidden">
      <div className="fixed inset-0 -z-10 bg-gradient-to-br from-[#0a1628] via-[#0f1d35] to-[#0d1f3c]"></div>

      <main className="max-w-3xl mx-auto px-4 py-6 md:py-10">
        <header className="mb-6">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-accent/10 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-accent" />
            </div>
            <div>
              <h1 className="text-xl md:text-2xl font-bold text-white">Choose your center</h1>
              <p className="text-xs text-slate-400">Slots, pricing and packages are specific to each center.</p>
            </div>
          </div>

          {centers.length >= 2 && anyPinned && (
            <div className="mt-3">
              {coords ? (
                <div className="text-[11px] text-emerald-400 flex items-center gap-1.5">
                  <Navigation className="w-3 h-3" />
                  Sorted by distance from your location
                </div>
              ) : geoStatus === 'unsupported' ? (
                <div className="text-[11px] text-slate-500">
                  Location isn&apos;t available in this browser — pick a center manually.
                </div>
              ) : (
                <button
                  onClick={() => void requestLocation()}
                  disabled={geoStatus === 'locating'}
                  className="text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:bg-white/[0.06] hover:text-white cursor-pointer disabled:opacity-60"
                >
                  {geoStatus === 'locating' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Navigation className="w-3 h-3" />
                  )}
                  {geoStatus === 'locating'
                    ? 'Locating…'
                    : geoStatus === 'denied'
                      ? 'Location is off — allow it to see distances, or pick manually'
                      : geoStatus === 'unavailable'
                        ? 'Couldn’t get your location — try again'
                        : 'Use my location to find nearest'}
                </button>
              )}
            </div>
          )}
        </header>

        {loading ? (
          <div className="flex items-center gap-2 text-slate-400 py-12 justify-center">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading centers…
          </div>
        ) : sortedCenters.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-6 text-center text-sm text-slate-400">
            No active centers right now. Please check back soon.
          </div>
        ) : (
          <ul className="space-y-3">
            {sortedCenters.map(({ center, distance, nearest }) => {
              const isCurrent = center.id === currentCenterId;
              const isSwitching = switching === center.id;
              return (
                <li key={center.id}>
                  <button
                    onClick={() => handleSelect(center.id)}
                    disabled={isSwitching || isCurrent}
                    className={`w-full text-left rounded-2xl border p-4 transition-all ${
                      isCurrent
                        ? 'border-accent/40 bg-accent/[0.06]'
                        : 'border-white/[0.06] bg-white/[0.02] hover:border-accent/30 hover:bg-white/[0.04] cursor-pointer'
                    } ${isSwitching ? 'opacity-70' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-sm md:text-base font-bold text-white truncate">{center.name}</h2>
                          {isCurrent && (
                            <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent/15 text-accent flex items-center gap-1">
                              <Check className="w-3 h-3" /> Current
                            </span>
                          )}
                          {nearest && (
                            <span className="text-[10px] uppercase tracking-wide font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 flex items-center gap-1">
                              <Navigation className="w-3 h-3" /> Nearest
                            </span>
                          )}
                        </div>
                        {center.description && (
                          <p className="text-xs text-slate-400 mt-0.5 line-clamp-2">{center.description}</p>
                        )}
                      </div>
                      {distance !== null && (
                        <span className="text-[10px] font-bold tabular-nums whitespace-nowrap text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-1 rounded-lg flex-shrink-0">
                          {formatDistance(distance)}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-400">
                      {(center.addressLine1 || center.city) && (
                        <span className="flex items-start gap-1.5">
                          <MapPin className="w-3 h-3 mt-0.5 flex-shrink-0" />
                          <span className="truncate">
                            {[center.addressLine1, center.addressLine2, center.city, center.state, center.pincode]
                              .filter(Boolean)
                              .join(', ')}
                          </span>
                        </span>
                      )}
                      {center.contactPhone && (
                        <span className="flex items-center gap-1.5">
                          <Phone className="w-3 h-3 flex-shrink-0" />
                          {center.contactPhone}
                        </span>
                      )}
                      {center.contactEmail && (
                        <span className="flex items-center gap-1.5">
                          <Mail className="w-3 h-3 flex-shrink-0" />
                          {center.contactEmail}
                        </span>
                      )}
                    </div>

                    {!isCurrent && (
                      <div className="mt-3 flex items-center justify-end text-xs text-accent font-semibold">
                        {isSwitching ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                            Switching…
                          </>
                        ) : (
                          <>
                            Select <ArrowRight className="w-3.5 h-3.5 ml-1" />
                          </>
                        )}
                      </div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <ContactFooter />
      </main>
    </div>
  );
}

function sortCenters(
  centers: PublicCenter[],
  coords: LatLng | null,
): Array<{ center: PublicCenter; distance: number | null; nearest: boolean }> {
  const { km, nearestId } = distancesFrom(coords, centers);
  const withDistance = centers.map((c) => ({
    center: c,
    distance: km.get(c.id) ?? null,
    nearest: c.id === nearestId,
  }));
  if (!coords) return withDistance;
  // Sort: known distances ascending, then unknown ones at the end (stable,
  // so those keep the admin's display order).
  withDistance.sort((a, b) => {
    if (a.distance == null && b.distance == null) return 0;
    if (a.distance == null) return 1;
    if (b.distance == null) return -1;
    return a.distance - b.distance;
  });
  return withDistance;
}
