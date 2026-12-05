'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertOctagon, AlertTriangle, ArrowRight, ExternalLink, Megaphone, X } from 'lucide-react';
import {
  DEFAULT_NOTICE_LINK_LABEL,
  isInternalNoticeLink,
  isSafeNoticeLink,
  normalizeTone,
  type NoticeTone,
} from '@/lib/notices';

/**
 * One in-app notice. Used by the banner under the navbar (`AppNotices`),
 * the Notices list on the Alerts page, and the admin editor's live
 * preview — so what an admin previews is exactly what players get.
 */

const TONE_STYLES: Record<
  NoticeTone,
  { wrap: string; badge: string; title: string; Icon: typeof Megaphone; label: string }
> = {
  INFO: {
    wrap: 'border-sky-400/25 bg-sky-500/[0.08]',
    badge: 'bg-sky-400/15 text-sky-300',
    title: 'text-white',
    Icon: Megaphone,
    label: 'Notice',
  },
  IMPORTANT: {
    wrap: 'border-amber-400/35 bg-amber-500/[0.10]',
    badge: 'bg-amber-400/15 text-amber-300',
    title: 'text-amber-50',
    Icon: AlertTriangle,
    label: 'Important',
  },
  URGENT: {
    wrap: 'border-red-400/45 bg-red-500/[0.12]',
    badge: 'bg-red-400/20 text-red-300',
    title: 'text-red-50',
    Icon: AlertOctagon,
    label: 'Urgent',
  },
};

/** Messages longer than this start collapsed in the banner. */
const COLLAPSE_AT_CHARS = 160;

export interface NoticeCardData {
  title: string;
  message: string;
  tone: string;
  linkUrl?: string | null;
  linkLabel?: string | null;
}

export function NoticeCard({
  notice,
  onDismiss,
  collapsible = false,
  footer,
  announce = false,
}: {
  notice: NoticeCardData;
  /** Shows the close button when given. */
  onDismiss?: () => void;
  /** Clamp long messages to three lines with a "More" toggle (banner use). */
  collapsible?: boolean;
  /** Small print under the message (e.g. "Until 25 Dec, 9:00 PM"). */
  footer?: React.ReactNode;
  /**
   * Have screen readers read an Urgent notice out when it appears. Only the
   * live banner sets it: in the admin list and the editor preview an alert
   * role would re-read every Urgent card on load and on every keystroke.
   */
  announce?: boolean;
}) {
  const tone = normalizeTone(notice.tone);
  const style = TONE_STYLES[tone];
  const Icon = style.Icon;
  const [expanded, setExpanded] = useState(false);
  const message = notice.message.trim();
  const long = collapsible && (message.length > COLLAPSE_AT_CHARS || message.split('\n').length > 3);
  const link = notice.linkUrl && isSafeNoticeLink(notice.linkUrl) ? notice.linkUrl : null;
  const linkLabel = notice.linkLabel?.trim() || DEFAULT_NOTICE_LINK_LABEL;

  return (
    <article
      aria-label={`${style.label}: ${notice.title}`}
      role={announce && tone === 'URGENT' ? 'alert' : undefined}
      className={`relative rounded-xl border px-3 py-2.5 sm:px-4 sm:py-3 ${style.wrap}`}
    >
      <div className="flex gap-2.5 sm:gap-3">
        <div
          className={`mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg ${style.badge}`}
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </div>
        <div className={`min-w-0 flex-1 ${onDismiss ? 'pr-6' : ''}`}>
          {/* Not a heading: the card sits above each page's own h1 in the
              banner and under the Alerts page's section heading. */}
          <p className={`text-[13px] sm:text-sm font-bold leading-snug break-words ${style.title}`}>
            {notice.title}
          </p>
          <p
            className={`mt-0.5 whitespace-pre-line break-words text-xs leading-relaxed text-slate-300 ${
              long && !expanded ? 'line-clamp-3' : ''
            }`}
          >
            {message}
          </p>
          {(long || link) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
              {long && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
                  aria-expanded={expanded}
                >
                  {expanded ? 'Show less' : 'Read more'}
                </button>
              )}
              {link &&
                (isInternalNoticeLink(link) ? (
                  <Link
                    href={link}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:text-accent-light"
                  >
                    {linkLabel}
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                ) : (
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:text-accent-light"
                  >
                    {linkLabel}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ))}
            </div>
          )}
          {footer && <div className="mt-1.5 text-[10px] text-slate-500">{footer}</div>}
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss notice: ${notice.title}`}
          className="absolute right-1.5 top-1.5 rounded-md p-1.5 text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-white cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </article>
  );
}
