/**
 * In-app notices — messages an admin posts for players ("Closed on
 * 25 Dec", "New Yantra machine is live", "Rain: outdoor nets shut today").
 *
 * Shown as a banner under the navbar on every user page (`AppNotices`)
 * and listed on the Alerts page (`/notifications`). Admins manage them on
 * Admin → Notices (`/admin/notices`).
 *
 * This module is pure and client-safe: the rules every layer shares — the
 * tones, the live window, input validation, IST <-> ISO conversion for the
 * admin form — so the banner, the admin list and the API can never
 * disagree about whether a notice is showing. Prisma access lives in the
 * API routes.
 *
 * Scope: `centerId` set = that center only; `centerId` null = every center
 * (super admin only). A notice is LIVE while `isActive` and now falls in
 * [startsAt, endsAt) — either bound may be open.
 */

import { z } from 'zod';

// ─── Tones ───────────────────────────────────────────────────────────

export const NOTICE_TONES = ['INFO', 'IMPORTANT', 'URGENT'] as const;
export type NoticeTone = (typeof NOTICE_TONES)[number];

export const NOTICE_TONE_LABELS: Record<NoticeTone, string> = {
  INFO: 'Info',
  IMPORTANT: 'Important',
  URGENT: 'Urgent',
};

/** One-line explanation shown next to each tone in the admin form. */
export const NOTICE_TONE_HINTS: Record<NoticeTone, string> = {
  INFO: 'News and updates. Players can dismiss it.',
  IMPORTANT: 'Something players should act on. Players can dismiss it.',
  URGENT: 'Closures and changes today. Stays on screen until it ends.',
};

/** Urgent notices can't be dismissed — set an end time instead. */
export function isNoticeDismissible(tone: string): boolean {
  return tone !== 'URGENT';
}

export function normalizeTone(tone: string | null | undefined): NoticeTone {
  return (NOTICE_TONES as readonly string[]).includes(tone ?? '') ? (tone as NoticeTone) : 'INFO';
}

const TONE_RANK: Record<NoticeTone, number> = { URGENT: 0, IMPORTANT: 1, INFO: 2 };

// ─── Shapes ──────────────────────────────────────────────────────────

/** What the user-facing API returns and the banner renders. */
export interface PublicNotice {
  id: string;
  title: string;
  message: string;
  tone: NoticeTone;
  linkUrl: string | null;
  linkLabel: string | null;
  startsAt: string | null;
  endsAt: string | null;
  updatedAt: string;
  /** True when the notice is shown at every center. */
  allCenters: boolean;
}

/** What the admin API returns per notice (Admin → Notices). */
export interface AdminNotice {
  id: string;
  title: string;
  message: string;
  tone: NoticeTone;
  linkUrl: string | null;
  linkLabel: string | null;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  status: NoticeStatus;
  allCenters: boolean;
  /** False for an all-centers notice viewed by a center admin. */
  canEdit: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Minimal fields the live-window logic needs (works on Dates or ISO strings). */
export interface NoticeWindow {
  isActive: boolean;
  startsAt: Date | string | null;
  endsAt: Date | string | null;
}

export type NoticeStatus = 'LIVE' | 'SCHEDULED' | 'ENDED' | 'OFF';

function toTime(v: Date | string | null): number | null {
  if (v == null) return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

/** Where a notice is in its life. OFF wins: a switched-off notice never shows. */
export function noticeStatus(n: NoticeWindow, now: Date = new Date()): NoticeStatus {
  if (!n.isActive) return 'OFF';
  const t = now.getTime();
  const start = toTime(n.startsAt);
  const end = toTime(n.endsAt);
  if (end != null && end <= t) return 'ENDED';
  if (start != null && start > t) return 'SCHEDULED';
  return 'LIVE';
}

export function isNoticeLive(n: NoticeWindow, now: Date = new Date()): boolean {
  return noticeStatus(n, now) === 'LIVE';
}

/**
 * Display order: Urgent, then Important, then Info; within a tone the most
 * recently started (or created) first, so the newest news leads.
 */
export function sortNotices<
  T extends { tone: string; startsAt: Date | string | null; updatedAt?: Date | string | null; createdAt?: Date | string | null },
>(notices: T[]): T[] {
  const started = (n: T) => toTime(n.startsAt) ?? toTime(n.createdAt ?? null) ?? toTime(n.updatedAt ?? null) ?? 0;
  return [...notices].sort((a, b) => {
    const byTone = TONE_RANK[normalizeTone(a.tone)] - TONE_RANK[normalizeTone(b.tone)];
    if (byTone !== 0) return byTone;
    return started(b) - started(a);
  });
}

/**
 * localStorage key for a dismissal. Includes updatedAt so editing a notice
 * (new wording, new dates) shows it again to players who closed the old one.
 */
export function noticeDismissKey(n: { id: string; updatedAt: string }): string {
  return `${n.id}@${n.updatedAt}`;
}

// ─── Links ───────────────────────────────────────────────────────────

/** Origin used to prove a path link stays on our own site. */
const IN_APP_ORIGIN = 'https://in-app.invalid';

/**
 * Whitespace and control characters. Browsers strip tab / CR / LF from a
 * URL before resolving it, so "/\t/evil.example" would pass a naive "starts
 * with one slash" check and still open evil.example.
 */
function hasControlOrSpace(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

/**
 * A notice link is either an in-app path ("/packages") or an https URL
 * (a WhatsApp group, a form). Anything else — javascript:, data:, plain
 * http, protocol-relative "//host", backslashes, embedded whitespace — is
 * rejected so a notice can't become an injection vector or pass an
 * off-site link off as an in-app one. A path must resolve to our own
 * origin, which is what the browser will actually do with it.
 */
export function isSafeNoticeLink(url: string): boolean {
  if (!url || hasControlOrSpace(url) || url.includes('\\')) return false;
  try {
    if (url.startsWith('/')) return new URL(url, IN_APP_ORIGIN).origin === IN_APP_ORIGIN;
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** A safe link that stays inside the app (rendered with next/link, same tab). */
export function isInternalNoticeLink(url: string): boolean {
  return url.startsWith('/') && isSafeNoticeLink(url);
}

// ─── Validation ──────────────────────────────────────────────────────

export const NOTICE_LIMITS = {
  title: 80,
  message: 600,
  linkLabel: 30,
  linkUrl: 500,
} as const;

// `.optional()` sits OUTSIDE each transform on purpose: a key the client
// left out must stay `undefined` (Prisma then leaves the column alone on
// an edit), while an explicit null or blank string clears it. With the
// transform outside, a missing key came back as null and a one-field edit
// such as switching a notice off wiped its link and dates.

/** Blank / whitespace-only → null, everything else trimmed. */
const blankToNull = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .transform((v) => {
      const t = v?.trim();
      return t ? t : null;
    });

const optionalText = (max: number) => blankToNull(max).optional();

const optionalLink = blankToNull(NOTICE_LIMITS.linkUrl)
  .refine(
    (v) => v == null || isSafeNoticeLink(v),
    'Link must be an in-app path like /packages or an https:// address',
  )
  .optional();

// Strict ISO 8601 with a zone ("2026-12-25T03:30:00.000Z" or "+05:30"),
// which is all the editor ever sends. A loose Date.parse let "1" through
// as 2001-01-01 and read zone-less dates in the server's timezone.
const optionalInstant = z
  .union([z.iso.datetime({ offset: true, error: 'Invalid date' }), z.literal('')])
  .nullable()
  .transform((v) => (v ? new Date(v) : null))
  .optional();

const NoticeFields = z.object({
  title: z.string().trim().min(1, 'Title is required').max(NOTICE_LIMITS.title),
  message: z.string().trim().min(1, 'Message is required').max(NOTICE_LIMITS.message),
  tone: z.enum(NOTICE_TONES).default('INFO'),
  linkUrl: optionalLink,
  linkLabel: optionalText(NOTICE_LIMITS.linkLabel),
  startsAt: optionalInstant,
  endsAt: optionalInstant,
  isActive: z.boolean().default(true),
  /** 'ALL' = every center (super admin only); default this center. */
  scope: z.enum(['CENTER', 'ALL']).default('CENTER'),
});

function checkWindow(
  v: { startsAt?: Date | null; endsAt?: Date | null },
  ctx: z.RefinementCtx,
) {
  if (v.startsAt && v.endsAt && v.endsAt.getTime() <= v.startsAt.getTime()) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End must be after start' });
  }
}

/** Full notice, for create. */
export const NoticeInputSchema = NoticeFields.superRefine(checkWindow);
export type NoticeInput = z.output<typeof NoticeInputSchema>;

/**
 * Partial notice, for edit. Keys left out keep their stored value; the
 * route re-checks the start/end order against the merged row.
 */
export const NoticePatchSchema = z
  .object({
    title: NoticeFields.shape.title.optional(),
    message: NoticeFields.shape.message.optional(),
    tone: z.enum(NOTICE_TONES).optional(),
    linkUrl: optionalLink,
    linkLabel: optionalText(NOTICE_LIMITS.linkLabel),
    startsAt: optionalInstant,
    endsAt: optionalInstant,
    isActive: z.boolean().optional(),
    scope: z.enum(['CENTER', 'ALL']).optional(),
  })
  .superRefine(checkWindow);
export type NoticePatch = z.output<typeof NoticePatchSchema>;

/** Label shown on the link button when the admin gave a link but no label. */
export const DEFAULT_NOTICE_LINK_LABEL = 'Open';

// ─── IST helpers for <input type="datetime-local"> ───────────────────
//
// Every PlayOrbit center runs on IST, and an admin typing "9:00 AM" means
// 9 AM in Pune whatever timezone their laptop is set to. So the admin form
// converts explicitly instead of trusting the browser's local zone.

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** "2026-12-25T09:00" (IST wall clock) → ISO instant, or null when blank/invalid. */
export function istInputToIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const utc = Date.UTC(y, mo - 1, d, h, mi) - IST_OFFSET_MS;
  return Number.isNaN(utc) ? null : new Date(utc).toISOString();
}

/** ISO instant → "2026-12-25T09:00" in IST, for pre-filling the admin form. */
export function isoToIstInput(iso: string | Date | null | undefined): string {
  if (!iso) return '';
  const t = iso instanceof Date ? iso.getTime() : Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const ist = new Date(t + IST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}`;
}

/** "25 Dec, 9:00 AM" in IST — the admin list and the notice footer. */
export function formatNoticeTime(iso: string | Date | null | undefined): string {
  if (!iso) return '';
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/** Serialize a Prisma Notice row for the user-facing API. */
export function toPublicNotice(row: {
  id: string;
  centerId: string | null;
  title: string;
  message: string;
  tone: string;
  linkUrl: string | null;
  linkLabel: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  updatedAt: Date;
}): PublicNotice {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    tone: normalizeTone(row.tone),
    linkUrl: row.linkUrl && isSafeNoticeLink(row.linkUrl) ? row.linkUrl : null,
    linkLabel: row.linkUrl ? row.linkLabel || DEFAULT_NOTICE_LINK_LABEL : null,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    allCenters: row.centerId == null,
  };
}
