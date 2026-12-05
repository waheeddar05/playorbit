'use client';

import { useCallback, useEffect, useState } from 'react';
import { Globe2, Loader2, Megaphone, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AdminCard } from '@/components/admin/AdminCard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { NoticeCard } from '@/components/notices/NoticeCard';
import {
  EMPTY_NOTICE_FORM,
  NoticeEditor,
  toNoticePayload,
  type NoticeFormValue,
} from '@/components/admin/notices/NoticeEditor';
import { useCenter } from '@/lib/center-context';
import { formatNoticeTime, isoToIstInput, sortNotices, type AdminNotice, type NoticeStatus } from '@/lib/notices';
import { refreshNotices } from '@/lib/notices-client';

/**
 * Admin → Notices: post, schedule, switch off and delete the in-app
 * notices players see under the navbar at this center (see
 * `src/lib/notices.ts`). Full admins and super admins only — the API and
 * the middleware both turn moderators away.
 */

const STATUS_CHIP: Record<NoticeStatus, { label: string; className: string }> = {
  LIVE: { label: 'Showing now', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  SCHEDULED: { label: 'Scheduled', className: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  OFF: { label: 'Off', className: 'bg-white/[0.05] text-slate-400 border-white/[0.1]' },
  ENDED: { label: 'Ended', className: 'bg-white/[0.05] text-slate-500 border-white/[0.08]' },
};

function scheduleText(n: AdminNotice): string {
  const from = n.startsAt ? formatNoticeTime(n.startsAt) : null;
  const until = n.endsAt ? formatNoticeTime(n.endsAt) : null;
  if (n.status === 'SCHEDULED') return `Starts ${from}${until ? ` · until ${until}` : ''}`;
  if (n.status === 'ENDED') return `Ended ${until}`;
  if (from && until) return `${from} → ${until}`;
  if (until) return `Until ${until}`;
  if (from) return `Since ${from} · no end date`;
  return 'No end date';
}

function toForm(n: AdminNotice): NoticeFormValue {
  return {
    title: n.title,
    message: n.message,
    tone: n.tone,
    linkUrl: n.linkUrl ?? '',
    linkLabel: n.linkLabel ?? '',
    startsAt: isoToIstInput(n.startsAt),
    endsAt: isoToIstInput(n.endsAt),
    isActive: n.isActive,
    scope: n.allCenters ? 'ALL' : 'CENTER',
  };
}

type Editing = { mode: 'new' } | { mode: 'edit'; notice: AdminNotice } | null;

export default function AdminNoticesPage() {
  const { toast } = useToast();
  const { currentCenter, currentCenterId } = useCenter();
  const [notices, setNotices] = useState<AdminNotice[]>([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [centerName, setCenterName] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AdminNotice | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/notices', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setLoadError(data?.error || 'Could not load notices');
        return;
      }
      setLoadError(null);
      setNotices(data.notices ?? []);
      setIsSuperAdmin(Boolean(data.isSuperAdmin));
      setCenterName(data.center?.name ?? '');
    } catch {
      setLoadError('Could not load notices — check your connection');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Players' banner reads a cached copy; refresh it so this admin sees
  // their change straight away when they go back to the app.
  const afterChange = useCallback(async () => {
    await load();
    if (currentCenterId) refreshNotices(currentCenterId, { force: true });
  }, [load, currentCenterId]);

  const submit = async (value: NoticeFormValue) => {
    if (!editing) return;
    setSaving(true);
    setSaveError(null);
    try {
      const isEdit = editing.mode === 'edit';
      const res = await fetch(isEdit ? `/api/admin/notices/${editing.notice.id}` : '/api/admin/notices', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toNoticePayload(value, { includeScope: isSuperAdmin })),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setSaveError(data?.error || 'Could not save the notice');
        return;
      }
      setEditing(null);
      toast({ type: 'success', title: isEdit ? 'Notice updated' : 'Notice posted' });
      await afterChange();
    } catch {
      setSaveError('Could not save the notice — check your connection');
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (n: AdminNotice) => {
    setBusyId(n.id);
    try {
      const res = await fetch(`/api/admin/notices/${n.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !n.isActive }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast({ type: 'error', title: data?.error || 'Could not update the notice' });
        return;
      }
      toast({ type: 'success', title: n.isActive ? 'Notice switched off' : 'Notice switched on' });
      await afterChange();
    } catch {
      toast({ type: 'error', title: 'Could not update the notice', message: 'Check your connection and try again.' });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const n = deleting;
    setBusyId(n.id);
    try {
      const res = await fetch(`/api/admin/notices/${n.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast({ type: 'error', title: data?.error || 'Could not delete the notice' });
        return;
      }
      toast({ type: 'success', title: 'Notice deleted' });
      setDeleting(null);
      await afterChange();
    } catch {
      toast({ type: 'error', title: 'Could not delete the notice', message: 'Check your connection and try again.' });
    } finally {
      setBusyId(null);
    }
  };

  // Showing now: in the order players see them (Urgent first). Then
  // scheduled ones by start time, then the rest newest first.
  const byStatus = (s: NoticeStatus) => notices.filter((n) => n.status === s);
  const newestFirst = (list: AdminNotice[]) =>
    [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const current = [
    ...sortNotices(byStatus('LIVE')),
    ...[...byStatus('SCHEDULED')].sort((a, b) => Date.parse(a.startsAt ?? '') - Date.parse(b.startsAt ?? '')),
  ];
  const past = newestFirst([...byStatus('OFF'), ...byStatus('ENDED')]);
  const label = centerName || currentCenter?.name || 'this center';

  const renderNotice = (n: AdminNotice) => {
    const chip = STATUS_CHIP[n.status];
    const busy = busyId === n.id;
    return (
      <li key={n.id} className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${chip.className}`}>
            {chip.label}
          </span>
          {n.allCenters && (
            <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-300">
              <Globe2 className="h-3 w-3" />
              All centers
            </span>
          )}
          <span className="text-[10px] text-slate-500">{scheduleText(n)}</span>
        </div>
        <div className={n.status === 'LIVE' ? '' : 'opacity-70'}>
          <NoticeCard notice={n} collapsible />
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] text-slate-500">
            {n.createdBy ? `Posted by ${n.createdBy} · ` : ''}
            {formatNoticeTime(n.createdAt)}
          </span>
          {n.canEdit ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setSaveError(null);
                  setEditing({ mode: 'edit', notice: n });
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.06] hover:text-white cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </button>
              {n.status !== 'ENDED' && (
                <button
                  type="button"
                  onClick={() => toggle(n)}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.06] hover:text-white disabled:opacity-50 cursor-pointer"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
                  {n.isActive ? 'Switch off' : 'Switch on'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDeleting(n)}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/10 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </div>
          ) : (
            <span className="text-[10px] italic text-slate-500">Posted for every center by a super admin</span>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="max-w-3xl">
      <AdminPageHeader
        icon={Megaphone}
        title="Notices"
        description={`Messages players see at the top of the app at ${label}`}
      >
        {!editing && !loadError && (
          <button
            type="button"
            onClick={() => {
              setSaveError(null);
              setEditing({ mode: 'new' });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-sm font-semibold text-slate-900 hover:brightness-110 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            New notice
          </button>
        )}
      </AdminPageHeader>

      {editing && (
        <AdminCard
          title={editing.mode === 'edit' ? 'Edit notice' : 'New notice'}
          subtitle="Shown under the navbar on every page of the app. Urgent notices can't be dismissed."
          className="mb-5"
        >
          <NoticeEditor
            key={editing.mode === 'edit' ? editing.notice.id : 'new'}
            initial={editing.mode === 'edit' ? toForm(editing.notice) : EMPTY_NOTICE_FORM}
            isEdit={editing.mode === 'edit'}
            canChooseScope={isSuperAdmin}
            centerName={label}
            saving={saving}
            error={saveError}
            onCancel={() => setEditing(null)}
            onSubmit={submit}
          />
        </AdminCard>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading notices…
        </div>
      ) : loadError ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{loadError}</p>
      ) : notices.length === 0 ? (
        !editing && (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-6 py-12 text-center">
            <Megaphone className="mx-auto mb-3 h-10 w-10 text-slate-600" />
            <p className="text-sm font-medium text-slate-300">No notices yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Tell players about closures, new machines, offers or events. They see it at the top of the app.
            </p>
          </div>
        )
      ) : (
        <div className="space-y-6">
          {current.length > 0 && (
            <section>
              <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Showing &amp; scheduled ({current.length})
              </h2>
              <ul className="space-y-3">{current.map(renderNotice)}</ul>
            </section>
          )}
          {past.length > 0 && (
            <section>
              <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Off &amp; ended ({past.length})
              </h2>
              <ul className="space-y-3">{past.map(renderNotice)}</ul>
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this notice?"
        message={
          deleting
            ? `"${deleting.title}" will disappear from the app straight away. To hide it but keep it for later, switch it off instead.`
            : ''
        }
        confirmLabel="Delete"
        variant="danger"
        loading={deleting !== null && busyId === deleting.id}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
