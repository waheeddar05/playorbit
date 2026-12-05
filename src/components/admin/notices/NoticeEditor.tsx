'use client';

import { useState } from 'react';
import { Loader2, Save, X } from 'lucide-react';
import { NoticeCard } from '@/components/notices/NoticeCard';
import {
  istInputToIso,
  isoToIstInput,
  isSafeNoticeLink,
  NOTICE_LIMITS,
  NOTICE_TONE_HINTS,
  NOTICE_TONE_LABELS,
  NOTICE_TONES,
  type NoticeTone,
} from '@/lib/notices';

/**
 * Create / edit form for one notice (Admin → Notices), with a live
 * preview drawn by the same `NoticeCard` players see.
 *
 * Times are typed as IST wall-clock values and converted explicitly
 * (`istInputToIso`), so "9:00 AM" means 9 AM in Pune whatever timezone
 * the admin's laptop is in.
 */

export interface NoticeFormValue {
  title: string;
  message: string;
  tone: NoticeTone;
  linkUrl: string;
  linkLabel: string;
  /** datetime-local strings, IST */
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  scope: 'CENTER' | 'ALL';
}

export const EMPTY_NOTICE_FORM: NoticeFormValue = {
  title: '',
  message: '',
  tone: 'INFO',
  linkUrl: '',
  linkLabel: '',
  startsAt: '',
  endsAt: '',
  isActive: true,
  scope: 'CENTER',
};

/** What the form sends to POST / PATCH /api/admin/notices. */
export function toNoticePayload(v: NoticeFormValue, { includeScope }: { includeScope: boolean }) {
  return {
    title: v.title.trim(),
    message: v.message.trim(),
    tone: v.tone,
    linkUrl: v.linkUrl.trim() || null,
    linkLabel: v.linkLabel.trim() || null,
    startsAt: istInputToIso(v.startsAt),
    endsAt: istInputToIso(v.endsAt),
    isActive: v.isActive,
    ...(includeScope ? { scope: v.scope } : {}),
  };
}

/** Client-side checks mirroring the API's, so the admin hears about it before Save. */
export function validateNoticeForm(v: NoticeFormValue): string | null {
  if (!v.title.trim()) return 'Add a title';
  if (!v.message.trim()) return 'Add a message';
  const link = v.linkUrl.trim();
  if (link && !isSafeNoticeLink(link)) {
    return 'The button link must be an app path like /packages or an https:// address';
  }
  if (v.startsAt && !istInputToIso(v.startsAt)) return 'The start time is not a valid date';
  if (v.endsAt && !istInputToIso(v.endsAt)) return 'The end time is not a valid date';
  const start = istInputToIso(v.startsAt);
  const end = istInputToIso(v.endsAt);
  if (start && end && Date.parse(end) <= Date.parse(start)) return 'The end time must be after the start time';
  return null;
}

const inputClass =
  'w-full bg-slate-900/60 border border-white/[0.1] text-white rounded-lg px-3 py-2 text-sm outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 [color-scheme:dark] disabled:opacity-50';
const labelClass = 'block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 ml-0.5';

const TONE_BUTTON: Record<NoticeTone, string> = {
  INFO: 'border-sky-400/60 bg-sky-500/15 text-sky-200',
  IMPORTANT: 'border-amber-400/60 bg-amber-500/15 text-amber-200',
  URGENT: 'border-red-400/60 bg-red-500/15 text-red-200',
};

/** IST "YYYY-MM-DD" for today + `days`. */
function istDate(days = 0): string {
  return isoToIstInput(new Date(Date.now() + days * 24 * 60 * 60 * 1000)).slice(0, 10);
}

const END_PRESETS: Array<{ label: string; value: () => string }> = [
  { label: 'End of today', value: () => `${istDate(0)}T23:59` },
  { label: 'End of tomorrow', value: () => `${istDate(1)}T23:59` },
  { label: 'In 7 days', value: () => `${istDate(7)}T23:59` },
  { label: 'No end', value: () => '' },
];

export function NoticeEditor({
  initial,
  isEdit,
  canChooseScope,
  centerName,
  saving,
  error,
  onCancel,
  onSubmit,
}: {
  initial: NoticeFormValue;
  isEdit: boolean;
  /** Super admins can post to every center. */
  canChooseScope: boolean;
  centerName: string;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (value: NoticeFormValue) => void;
}) {
  const [form, setForm] = useState<NoticeFormValue>(initial);
  const [localError, setLocalError] = useState<string | null>(null);
  const set = <K extends keyof NoticeFormValue>(k: K, v: NoticeFormValue[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setLocalError(null);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validateNoticeForm(form);
    if (problem) {
      setLocalError(problem);
      return;
    }
    onSubmit(form);
  };

  const shownError = localError ?? error;

  return (
    <form onSubmit={submit} className="space-y-4" aria-label={isEdit ? 'Edit notice' : 'New notice'}>
      <div>
        <span className={labelClass}>Type</span>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Notice type">
          {NOTICE_TONES.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={form.tone === t}
              onClick={() => set('tone', t)}
              className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                form.tone === t
                  ? TONE_BUTTON[t]
                  : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-white hover:border-white/[0.16]'
              }`}
            >
              {NOTICE_TONE_LABELS[t]}
            </button>
          ))}
        </div>
        <p className="mt-1.5 ml-0.5 text-[11px] text-slate-500">{NOTICE_TONE_HINTS[form.tone]}</p>
      </div>

      <div>
        <label htmlFor="notice-title" className={labelClass}>
          Title
        </label>
        <input
          id="notice-title"
          value={form.title}
          onChange={(e) => set('title', e.target.value)}
          maxLength={NOTICE_LIMITS.title}
          placeholder="e.g. Center closed on 25 December"
          className={inputClass}
          required
        />
      </div>

      <div>
        <label htmlFor="notice-message" className={labelClass}>
          Message
        </label>
        <textarea
          id="notice-message"
          value={form.message}
          onChange={(e) => set('message', e.target.value)}
          maxLength={NOTICE_LIMITS.message}
          rows={4}
          placeholder="What should players know? Line breaks are kept."
          className={`${inputClass} resize-y min-h-[96px]`}
          required
        />
        <p className="mt-1 text-right text-[10px] text-slate-500">
          {form.message.length}/{NOTICE_LIMITS.message}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2">
          <label htmlFor="notice-link" className={labelClass}>
            Button link <span className="normal-case font-medium text-slate-500">(optional)</span>
          </label>
          <input
            id="notice-link"
            value={form.linkUrl}
            onChange={(e) => set('linkUrl', e.target.value)}
            maxLength={NOTICE_LIMITS.linkUrl}
            placeholder="/packages or https://…"
            className={inputClass}
            inputMode="url"
          />
        </div>
        <div>
          <label htmlFor="notice-link-label" className={labelClass}>
            Button text
          </label>
          <input
            id="notice-link-label"
            value={form.linkLabel}
            onChange={(e) => set('linkLabel', e.target.value)}
            maxLength={NOTICE_LIMITS.linkLabel}
            placeholder="Open"
            className={inputClass}
            disabled={!form.linkUrl.trim()}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="notice-starts" className={labelClass}>
            Show from <span className="normal-case font-medium text-slate-500">(IST, blank = now)</span>
          </label>
          <input
            id="notice-starts"
            type="datetime-local"
            value={form.startsAt}
            onChange={(e) => set('startsAt', e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="notice-ends" className={labelClass}>
            Until <span className="normal-case font-medium text-slate-500">(IST, blank = no end)</span>
          </label>
          <input
            id="notice-ends"
            type="datetime-local"
            value={form.endsAt}
            onChange={(e) => set('endsAt', e.target.value)}
            className={inputClass}
          />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {END_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => set('endsAt', p.value())}
                className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10px] font-medium text-slate-400 hover:text-white hover:border-white/[0.16] cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {canChooseScope && (
        <div>
          <span className={labelClass}>Show at</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Show at">
            {(
              [
                ['CENTER', `This center (${centerName})`],
                ['ALL', 'All centers'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={form.scope === value}
                onClick={() => set('scope', value)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  form.scope === value
                    ? 'border-accent/60 bg-accent/15 text-accent'
                    : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="flex items-center gap-2.5 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={form.isActive}
          onChange={(e) => set('isActive', e.target.checked)}
          className="h-4 w-4 rounded accent-accent cursor-pointer"
        />
        <span className="text-xs text-slate-300">
          Show to players
          <span className="text-slate-500"> — untick to save it switched off</span>
        </span>
      </label>

      <div>
        <span className={labelClass}>Preview</span>
        {form.title.trim() || form.message.trim() ? (
          <NoticeCard
            notice={{
              title: form.title.trim() || 'Title',
              message: form.message.trim() || 'Message',
              tone: form.tone,
              linkUrl: form.linkUrl.trim() || null,
              linkLabel: form.linkLabel.trim() || null,
            }}
            collapsible
            onDismiss={form.tone !== 'URGENT' ? () => {} : undefined}
          />
        ) : (
          <p className="text-[11px] italic text-slate-500">Type a title and message to see what players will get.</p>
        )}
      </div>

      {shownError && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {shownError}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium text-slate-300 hover:bg-white/[0.05] hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-900 hover:brightness-110 disabled:opacity-60 cursor-pointer"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {isEdit ? 'Save changes' : 'Post notice'}
        </button>
      </div>
    </form>
  );
}
