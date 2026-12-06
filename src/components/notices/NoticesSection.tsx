'use client';

import { useEffect } from 'react';
import { Megaphone } from 'lucide-react';
import { useCenter } from '@/lib/center-context';
import { formatNoticeTime } from '@/lib/notices';
import { refreshNotices, useLiveNotices } from '@/lib/notices-client';
import { NoticeCard } from './NoticeCard';

/**
 * Every live notice for the current center, in full and without close
 * buttons — the Alerts page's "Notices" section. It is where the banner's
 * "N more notices" link lands (#notices), and where a player can re-read
 * a notice they dismissed. Renders nothing when there are none.
 */
export function NoticesSection() {
  const { currentCenter, currentCenterId } = useCenter();
  const notices = useLiveNotices(currentCenterId);

  useEffect(() => {
    if (currentCenterId) refreshNotices(currentCenterId, { force: true });
  }, [currentCenterId]);

  if (!currentCenterId || notices.length === 0) return null;

  const centerLabel = currentCenter?.shortName || currentCenter?.name;

  return (
    <section id="notices" className="mb-6 scroll-mt-20" aria-labelledby="notices-heading">
      <h2
        id="notices-heading"
        className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400"
      >
        <Megaphone className="h-3.5 w-3.5" />
        Notices{centerLabel ? ` · ${centerLabel}` : ''}
      </h2>
      <div className="space-y-2">
        {notices.map((n) => (
          <NoticeCard
            key={n.id}
            notice={n}
            footer={n.endsAt ? `Until ${formatNoticeTime(n.endsAt)}` : undefined}
          />
        ))}
      </div>
    </section>
  );
}
