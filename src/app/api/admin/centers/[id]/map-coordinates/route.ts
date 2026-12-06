import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCenterAdminForCenter } from '@/lib/adminAuth';
import { resolveMapUrlCoordinates, type MapUrlResolution } from '@/lib/geo-server';

/**
 * POST /api/admin/centers/[id]/map-coordinates   body: { mapUrl }
 *
 * Backs the "Get from map link" button on the center's General tab: reads
 * the pin's latitude/longitude out of a Google Maps link so players can see
 * how far the center is when they choose one. Nothing is saved here — the
 * form fills its Map pin field and the admin saves as usual.
 *
 * 200 { latitude, longitude } — found in the link or in a short link's
 *     redirect (followed by geo-server.ts under an https + Google-host
 *     allowlist, never reading bodies).
 * 422 { error, reason } — no pin to be had; `error` tells the admin how to
 *     copy the coordinates from Google Maps by hand. Short share links
 *     (maps.app.goo.gl) usually land here: Google only reveals the pin
 *     after its page's JS runs.
 *
 * Center admins of this center and super admins only.
 */

const BodySchema = z.object({
  mapUrl: z.string().trim().min(1).max(2048),
});

const HOW_TO_COPY =
  'Open the link in Google Maps, long-press the pin (phone) or right-click it (computer), ' +
  'copy the coordinates — they look like 18.5605, 73.9611 — and paste them into Map pin.';

function failureMessage(reason: Extract<MapUrlResolution, { ok: false }>['reason']): string {
  switch (reason) {
    case 'unsupported_host':
      return `Only Google Maps links can be read automatically. ${HOW_TO_COPY}`;
    case 'unreachable':
      return `Couldn't reach Google Maps to read this link. ${HOW_TO_COPY}`;
    case 'invalid':
      return `That doesn't look like a map link. ${HOW_TO_COPY}`;
    default:
      return `This link doesn't include the pin's coordinates (short share links hide them). ${HOW_TO_COPY}`;
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const auth = await requireCenterAdminForCenter(req, id);
  if (!auth) return NextResponse.json({ error: 'Admin required' }, { status: 403 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Add the map link first.' }, { status: 400 });
  }

  const result = await resolveMapUrlCoordinates(parsed.data.mapUrl);
  if (!result.ok) {
    return NextResponse.json(
      { error: failureMessage(result.reason), reason: result.reason },
      { status: 422 },
    );
  }
  return NextResponse.json({ latitude: result.latitude, longitude: result.longitude });
}
