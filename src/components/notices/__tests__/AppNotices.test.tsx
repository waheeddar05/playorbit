import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import type { PublicNotice } from '@/lib/notices';

let pathname = '/slots';
let user: { id: string } | null = { id: 'u1' };
let currentCenterId: string | null = 'ctr_top';

vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/lib/current-user', () => ({ useCurrentUser: () => ({ user, loading: false }) }));
vi.mock('@/lib/center-context', () => ({
  useCenter: () => ({ currentCenterId, currentCenter: { id: currentCenterId, name: 'TopPlay', shortName: 'TopPlay' } }),
}));

const { AppNotices } = await import('../AppNotices');
const { NoticesSection } = await import('../NoticesSection');
const { __resetNoticesStoreForTests } = await import('@/lib/notices-client');

function notice(overrides: Partial<PublicNotice> = {}): PublicNotice {
  return {
    id: 'n1',
    title: 'New Yantra machine',
    message: 'Book it from Saturday.',
    tone: 'INFO',
    linkUrl: null,
    linkLabel: null,
    startsAt: null,
    endsAt: null,
    updatedAt: '2026-12-05T10:00:00.000Z',
    allCenters: false,
    ...overrides,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;

function serve(notices: PublicNotice[], centerId = 'ctr_top') {
  fetchMock.mockResolvedValue({
    ok: true,
    redirected: false,
    headers: { get: () => 'application/json' },
    json: async () => ({ centerId, notices }),
  });
}

beforeEach(() => {
  pathname = '/slots';
  user = { id: 'u1' };
  currentCenterId = 'ctr_top';
  localStorage.clear();
  __resetNoticesStoreForTests();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AppNotices banner', () => {
  it("shows the current center's live notices", async () => {
    serve([notice()]);
    render(<AppNotices />);

    expect(await screen.findByText('New Yantra machine')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/notices', { cache: 'no-store' });
  });

  it('closes an Info notice for good, but an Urgent one has no close button', async () => {
    serve([notice({ id: 'urgent', tone: 'URGENT', title: 'Closed today' }), notice()]);
    render(<AppNotices />);

    await screen.findByText('Closed today');
    expect(screen.queryByRole('button', { name: /Dismiss notice: Closed today/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Dismiss notice: New Yantra machine/ }));
    expect(screen.queryByText('New Yantra machine')).toBeNull();
    expect(screen.getByText('Closed today')).toBeInTheDocument();

    // Remembered across a fresh mount (next app open).
    cleanup();
    render(<AppNotices />);
    await screen.findByText('Closed today');
    expect(screen.queryByText('New Yantra machine')).toBeNull();
  });

  it('shows a dismissed notice again once the admin edits it', async () => {
    serve([notice()]);
    const { unmount } = render(<AppNotices />);
    fireEvent.click(await screen.findByRole('button', { name: /Dismiss notice/ }));
    unmount();

    serve([notice({ updatedAt: '2026-12-05T12:00:00.000Z', message: 'Now from Friday.' })]);
    render(<AppNotices />);

    expect(await screen.findByText('Now from Friday.')).toBeInTheDocument();
  });

  it('shows two at most and links to the rest on the Alerts page', async () => {
    serve([notice({ id: 'a', title: 'A' }), notice({ id: 'b', title: 'B' }), notice({ id: 'c', title: 'C' })]);
    render(<AppNotices />);

    await screen.findByText('A');
    expect(screen.getByText('B')).toBeInTheDocument();
    expect(screen.queryByText('C')).toBeNull();
    expect(screen.getByRole('link', { name: /1 more notice/ })).toHaveAttribute('href', '/notifications#notices');
  });

  it('stays off the landing page, admin pages and the Alerts page', async () => {
    serve([notice()]);
    for (const path of ['/', '/admin/bookings', '/notifications', '/staff']) {
      pathname = path;
      const { unmount } = render(<AppNotices />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(screen.queryByText('New Yantra machine')).toBeNull();
      unmount();
    }
  });

  it("doesn't fetch for a signed-out visitor", () => {
    user = null;
    render(<AppNotices />);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores an answer about a different center (switched mid-flight)', async () => {
    serve([notice()], 'ctr_abca');
    render(<AppNotices />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText('New Yantra machine')).toBeNull();
  });

  it('drops a cached notice once its end time passes, without a refetch', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));
    serve([notice({ endsAt: '2026-12-05T12:01:00.000Z' })]);
    render(<AppNotices />);
    await act(async () => {});
    expect(screen.getByText('New Yantra machine')).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(screen.queryByText('New Yantra machine')).toBeNull();
  });

  it('renders the cached list straight away on the next app open', async () => {
    serve([notice()]);
    const { unmount } = render(<AppNotices />);
    await screen.findByText('New Yantra machine');
    unmount();

    // Fresh page load: memory is gone, localStorage isn't; network is slow.
    __resetNoticesStoreForTests();
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<AppNotices />);

    expect(screen.getByText('New Yantra machine')).toBeInTheDocument();
  });
});

describe('NoticesSection (Alerts page)', () => {
  it('lists every live notice in full, without close buttons, even dismissed ones', async () => {
    serve([notice({ id: 'a', title: 'A' }), notice({ id: 'b', title: 'B' }), notice({ id: 'c', title: 'C' })]);
    const banner = render(<AppNotices />);
    fireEvent.click(await screen.findByRole('button', { name: /Dismiss notice: A/ }));
    banner.unmount();

    render(<NoticesSection />);

    expect(await screen.findByText('A')).toBeInTheDocument();
    expect(screen.getByText('B')).toBeInTheDocument();
    expect(screen.getByText('C')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Dismiss/ })).toBeNull();
  });
});
