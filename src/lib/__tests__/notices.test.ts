import { describe, it, expect } from 'vitest';
import {
  isInternalNoticeLink,
  isNoticeDismissible,
  isNoticeLive,
  isSafeNoticeLink,
  isoToIstInput,
  istInputToIso,
  noticeDismissKey,
  NoticeInputSchema,
  NoticePatchSchema,
  noticeStatus,
  sortNotices,
  toPublicNotice,
} from '../notices';

const NOW = new Date('2026-12-05T12:00:00.000Z');

describe('noticeStatus / isNoticeLive', () => {
  it('is LIVE with no window at all', () => {
    expect(noticeStatus({ isActive: true, startsAt: null, endsAt: null }, NOW)).toBe('LIVE');
  });

  it('is OFF whenever switched off, even inside its window', () => {
    expect(noticeStatus({ isActive: false, startsAt: null, endsAt: null }, NOW)).toBe('OFF');
  });

  it('is SCHEDULED before its start and LIVE from the start instant', () => {
    expect(noticeStatus({ isActive: true, startsAt: '2026-12-05T12:00:00.001Z', endsAt: null }, NOW)).toBe('SCHEDULED');
    expect(noticeStatus({ isActive: true, startsAt: '2026-12-05T12:00:00.000Z', endsAt: null }, NOW)).toBe('LIVE');
  });

  it('is ENDED from the end instant (the window is half-open)', () => {
    expect(noticeStatus({ isActive: true, startsAt: null, endsAt: '2026-12-05T12:00:00.000Z' }, NOW)).toBe('ENDED');
    expect(isNoticeLive({ isActive: true, startsAt: null, endsAt: '2026-12-05T12:00:01.000Z' }, NOW)).toBe(true);
  });

  it('accepts Date objects as well as ISO strings', () => {
    expect(isNoticeLive({ isActive: true, startsAt: new Date('2026-12-01'), endsAt: new Date('2026-12-31') }, NOW)).toBe(true);
  });
});

describe('sortNotices', () => {
  it('puts Urgent first, then Important, then Info; newest first within a tone', () => {
    const sorted = sortNotices([
      { id: 'info-old', tone: 'INFO', startsAt: null, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'urgent', tone: 'URGENT', startsAt: null, createdAt: '2026-11-01T00:00:00Z' },
      { id: 'info-new', tone: 'INFO', startsAt: null, createdAt: '2026-12-04T00:00:00Z' },
      { id: 'important', tone: 'IMPORTANT', startsAt: null, createdAt: '2026-12-02T00:00:00Z' },
    ]);
    expect(sorted.map((n) => n.id)).toEqual(['urgent', 'important', 'info-new', 'info-old']);
  });

  it('treats an unknown tone as Info', () => {
    const sorted = sortNotices([
      { id: 'weird', tone: 'SHOUTY', startsAt: '2026-12-04T00:00:00Z' },
      { id: 'important', tone: 'IMPORTANT', startsAt: '2026-12-01T00:00:00Z' },
    ]);
    expect(sorted[0].id).toBe('important');
  });
});

describe('dismissal rules', () => {
  it('lets players dismiss Info and Important but not Urgent', () => {
    expect(isNoticeDismissible('INFO')).toBe(true);
    expect(isNoticeDismissible('IMPORTANT')).toBe(true);
    expect(isNoticeDismissible('URGENT')).toBe(false);
  });

  it('keys a dismissal on the edit time, so an edited notice shows again', () => {
    const before = noticeDismissKey({ id: 'n1', updatedAt: '2026-12-05T10:00:00.000Z' });
    const after = noticeDismissKey({ id: 'n1', updatedAt: '2026-12-05T11:00:00.000Z' });
    expect(before).not.toBe(after);
  });
});

describe('isSafeNoticeLink', () => {
  it.each([
    ['/packages', true],
    ['/slots?date=2026-12-25', true],
    ['https://chat.whatsapp.com/abc', true],
    ['http://example.com', false],
    ['javascript:alert(1)', false],
    ['data:text/html,hi', false],
    ['//evil.example.com', false],
    ['/\\evil.example.com', false],
    ['packages', false],
    // Browsers strip tab/CR/LF before resolving, so these open evil.example.
    ['/\t/evil.example', false],
    ['/\n/evil.example', false],
    ['/\r/evil.example', false],
    ['/ /evil.example', false],
    ['https://exa\tmple.com', false],
    ['', false],
  ])('%j → %s', (url, ok) => {
    expect(isSafeNoticeLink(url)).toBe(ok);
  });

  it('only calls a link internal when it really stays in the app', () => {
    expect(isInternalNoticeLink('/packages')).toBe(true);
    expect(isInternalNoticeLink('/\t/evil.example')).toBe(false);
    expect(isInternalNoticeLink('https://chat.whatsapp.com/abc')).toBe(false);
  });
});

describe('NoticeInputSchema (create)', () => {
  it('trims text and fills defaults', () => {
    const r = NoticeInputSchema.parse({ title: '  Closed on Sunday ', message: ' Rain. ' });
    expect(r).toMatchObject({ title: 'Closed on Sunday', message: 'Rain.', tone: 'INFO', isActive: true, scope: 'CENTER' });
  });

  it('rejects a blank title or message', () => {
    expect(NoticeInputSchema.safeParse({ title: '   ', message: 'x' }).success).toBe(false);
    expect(NoticeInputSchema.safeParse({ title: 'x', message: '' }).success).toBe(false);
  });

  it('rejects an unsafe link', () => {
    const r = NoticeInputSchema.safeParse({ title: 'x', message: 'y', linkUrl: 'javascript:alert(1)' });
    expect(r.success).toBe(false);
  });

  it('rejects an end before the start', () => {
    const r = NoticeInputSchema.safeParse({
      title: 'x',
      message: 'y',
      startsAt: '2026-12-25T10:00:00.000Z',
      endsAt: '2026-12-25T09:00:00.000Z',
    });
    expect(r.success).toBe(false);
  });

  it('takes only ISO date-times with a zone', () => {
    const base = { title: 'x', message: 'y' };
    expect(NoticeInputSchema.safeParse({ ...base, startsAt: '1' }).success).toBe(false);
    expect(NoticeInputSchema.safeParse({ ...base, startsAt: 'Dec 25' }).success).toBe(false);
    expect(NoticeInputSchema.safeParse({ ...base, startsAt: '2026-12-25T09:00' }).success).toBe(false);
    expect(NoticeInputSchema.parse({ ...base, startsAt: '2026-12-25T09:00:00+05:30' }).startsAt).toEqual(
      new Date('2026-12-25T03:30:00.000Z'),
    );
  });

  it('turns ISO strings into Dates and blanks into null', () => {
    const r = NoticeInputSchema.parse({ title: 'x', message: 'y', startsAt: '', endsAt: '2026-12-25T18:29:00.000Z', linkUrl: ' ' });
    expect(r.startsAt).toBeNull();
    expect(r.endsAt).toEqual(new Date('2026-12-25T18:29:00.000Z'));
    expect(r.linkUrl).toBeNull();
  });
});

describe('NoticePatchSchema (edit)', () => {
  it('leaves out every key the client did not send', () => {
    // Switching a notice off must not wipe its link or dates.
    expect(NoticePatchSchema.parse({ isActive: false })).toEqual({ isActive: false });
  });

  it('clears an optional field sent as null or blank', () => {
    expect(NoticePatchSchema.parse({ linkUrl: '', endsAt: null })).toEqual({ linkUrl: null, endsAt: null });
  });

  it('still validates what it is given', () => {
    expect(NoticePatchSchema.safeParse({ title: '' }).success).toBe(false);
    expect(NoticePatchSchema.safeParse({ tone: 'LOUD' }).success).toBe(false);
  });
});

describe('IST conversions for the admin form', () => {
  it('reads the datetime-local value as IST, whatever the machine zone', () => {
    expect(istInputToIso('2026-12-25T09:00')).toBe('2026-12-25T03:30:00.000Z');
    expect(istInputToIso('2026-12-25T23:59')).toBe('2026-12-25T18:29:00.000Z');
  });

  it('round-trips', () => {
    expect(isoToIstInput(istInputToIso('2027-01-01T00:15'))).toBe('2027-01-01T00:15');
  });

  it('treats blank or malformed input as no time', () => {
    expect(istInputToIso('')).toBeNull();
    expect(istInputToIso('25/12/2026 9am')).toBeNull();
    expect(isoToIstInput(null)).toBe('');
    expect(isoToIstInput('not a date')).toBe('');
  });
});

describe('toPublicNotice', () => {
  const row = {
    id: 'n1',
    centerId: 'ctr_1',
    title: 'T',
    message: 'M',
    tone: 'IMPORTANT',
    linkUrl: '/packages',
    linkLabel: null,
    startsAt: null,
    endsAt: new Date('2026-12-25T18:29:00.000Z'),
    updatedAt: new Date('2026-12-05T10:00:00.000Z'),
  };

  it('serializes dates and gives a link a default label', () => {
    expect(toPublicNotice(row)).toEqual({
      id: 'n1',
      title: 'T',
      message: 'M',
      tone: 'IMPORTANT',
      linkUrl: '/packages',
      linkLabel: 'Open',
      startsAt: null,
      endsAt: '2026-12-25T18:29:00.000Z',
      updatedAt: '2026-12-05T10:00:00.000Z',
      allCenters: false,
    });
  });

  it('drops a stored link that is not safe and flags all-centers notices', () => {
    const out = toPublicNotice({ ...row, centerId: null, linkUrl: 'javascript:alert(1)', tone: 'BOGUS' });
    expect(out.linkUrl).toBeNull();
    expect(out.allCenters).toBe(true);
    expect(out.tone).toBe('INFO');
  });
});
