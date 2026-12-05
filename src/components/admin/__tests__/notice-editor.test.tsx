import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  EMPTY_NOTICE_FORM,
  NoticeEditor,
  toNoticePayload,
  validateNoticeForm,
} from '../notices/NoticeEditor';

describe('validateNoticeForm', () => {
  const base = { ...EMPTY_NOTICE_FORM, title: 'Closed', message: 'Rain' };

  it('needs a title and a message', () => {
    expect(validateNoticeForm({ ...base, title: ' ' })).toMatch(/title/i);
    expect(validateNoticeForm({ ...base, message: '' })).toMatch(/message/i);
    expect(validateNoticeForm(base)).toBeNull();
  });

  it('rejects an unsafe link and an end before the start', () => {
    expect(validateNoticeForm({ ...base, linkUrl: 'http://x.com' })).toMatch(/link/i);
    expect(
      validateNoticeForm({ ...base, startsAt: '2026-12-25T10:00', endsAt: '2026-12-25T09:00' }),
    ).toMatch(/after/i);
  });
});

describe('toNoticePayload', () => {
  it('sends IST times as ISO instants and blanks as null', () => {
    const payload = toNoticePayload(
      { ...EMPTY_NOTICE_FORM, title: ' T ', message: ' M ', endsAt: '2026-12-25T23:59', linkUrl: ' ' },
      { includeScope: false },
    );
    expect(payload).toEqual({
      title: 'T',
      message: 'M',
      tone: 'INFO',
      linkUrl: null,
      linkLabel: null,
      startsAt: null,
      endsAt: '2026-12-25T18:29:00.000Z',
      isActive: true,
    });
  });

  it('includes the scope only for a super admin', () => {
    expect(toNoticePayload({ ...EMPTY_NOTICE_FORM, scope: 'ALL' }, { includeScope: true })).toMatchObject({ scope: 'ALL' });
  });
});

describe('<NoticeEditor />', () => {
  function setup(props: Partial<React.ComponentProps<typeof NoticeEditor>> = {}) {
    const onSubmit = vi.fn();
    render(
      <NoticeEditor
        initial={EMPTY_NOTICE_FORM}
        isEdit={false}
        canChooseScope={false}
        centerName="TopPlay"
        saving={false}
        error={null}
        onCancel={() => {}}
        onSubmit={onSubmit}
        {...props}
      />,
    );
    return { onSubmit };
  }

  it('previews what players will see as the admin types', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Closed today' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Heavy rain.' } });

    expect(screen.getByRole('article', { name: 'Notice: Closed today' })).toHaveTextContent('Heavy rain.');
  });

  it('previews Urgent without a close button, and without re-announcing on every keystroke', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Closed today' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Heavy rain.' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Urgent' }));

    expect(screen.getByRole('article', { name: 'Urgent: Closed today' })).toBeInTheDocument();
    expect(screen.queryByRole('alert', { name: 'Urgent: Closed today' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Dismiss notice/ })).toBeNull();
  });

  it('blocks Save with a message instead of posting a broken notice', () => {
    const { onSubmit } = setup();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Shop' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'New bats' } });
    fireEvent.change(screen.getByLabelText(/Button link/), { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post notice' }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/button link must be/i)).toBeInTheDocument();
  });

  it('fills the end time from a preset, as an IST wall-clock value', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'End of today' }));

    expect((screen.getByLabelText(/Until/) as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}T23:59$/);
  });

  it('offers "All centers" only to a super admin', () => {
    setup();
    expect(screen.queryByRole('radio', { name: 'All centers' })).toBeNull();
  });
});
