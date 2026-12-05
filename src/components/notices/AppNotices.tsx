'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { ChevronRight } from 'lucide-react';
import { useCenter } from '@/lib/center-context';
import { useCurrentUser } from '@/lib/current-user';
import { isNoticeDismissible, noticeDismissKey } from '@/lib/notices';
import {
  dismissNotice,
  NOTICES_REFRESH_MS,
  refreshNotices,
  useDismissedNotices,
  useLiveNotices,
} from '@/lib/notices-client';
import { NoticeCard } from './NoticeCard';

/**
 * In-app notices banner — mounted once in the root layout, under the
 * navbar, so every user page shows the current center's live notices
 * (Admin → Notices). Urgent ones lead and can't be dismissed; the rest
 * close with an X, remembered per device until the admin edits them.
 *
 * At most MAX_BANNERS show at once; the rest are a tap away on the Alerts
 * page, which lists every live notice in full.
 *
 * Signed-out visitors, the landing/login pages, and the admin/staff
 * layouts never see it — same routes the MultiCenterBanner skips — and
 * neither does /notifications, which lists the notices itself.
 */

const MAX_BANNERS = 2;

const HIDDEN_PREFIXES = ['/admin', '/staff', '/operator'];
const HIDDEN_EXACT = [
  '/',
  '/login',
  '/otp',
  '/centers',
  '/verify-mobile',
  '/maintenance',
  '/privacy-policy',
  '/notifications',
];

export function isNoticesBannerRoute(pathname: string): boolean {
  if (HIDDEN_EXACT.includes(pathname)) return false;
  return !HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

export function AppNotices() {
  const pathname = usePathname() ?? '/';
  const { user, loading: userLoading } = useCurrentUser();
  const { currentCenterId } = useCenter();
  const signedIn = !userLoading && !!user;
  const centerId = signedIn ? currentCenterId : null;

  const notices = useLiveNotices(centerId);
  const dismissed = useDismissedNotices();

  // Fetch on mount / center change, then keep fresh while the app is open:
  // when it comes back to the foreground and on a slow interval.
  useEffect(() => {
    if (!centerId) return;
    refreshNotices(centerId, { force: true });
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshNotices(centerId);
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(onVisible, NOTICES_REFRESH_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [centerId]);

  if (!centerId || !isNoticesBannerRoute(pathname)) return null;

  const visible = notices.filter(
    (n) => !isNoticeDismissible(n.tone) || !dismissed.has(noticeDismissKey(n)),
  );
  if (visible.length === 0) return null;

  const shown = visible.slice(0, MAX_BANNERS);
  const more = visible.length - shown.length;

  return (
    <section className="relative z-30 max-w-5xl mx-auto px-4 pt-3 space-y-2" aria-label="Notices">
      {shown.map((n) => (
        <NoticeCard
          key={n.id}
          notice={n}
          collapsible
          announce
          onDismiss={isNoticeDismissible(n.tone) ? () => dismissNotice(n) : undefined}
        />
      ))}
      {more > 0 && (
        <Link
          href="/notifications#notices"
          className="flex items-center justify-end gap-0.5 text-[11px] font-semibold text-slate-400 hover:text-white"
        >
          {more} more {more === 1 ? 'notice' : 'notices'}
          <ChevronRight className="h-3 w-3" />
        </Link>
      )}
    </section>
  );
}
