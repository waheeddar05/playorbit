import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { UserLocationStatus } from '@/lib/use-user-location';

type TestCenter = {
  id: string;
  name: string;
  shortName: string;
  city: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

const unpinned: TestCenter[] = [
  { id: 'c1', name: 'ToPlay, Kharadi', shortName: 'ToPlay', city: 'Pune' },
  { id: 'c2', name: 'ABCA, Kharadi', shortName: 'ABCA', city: 'Pune' },
  { id: 'c3', name: 'Victory Sports, Lohegaon', shortName: 'Victory', city: 'Pune' },
];

// Production pins (see the center_pin_backfill migration) plus one center
// that has none yet.
const pinned: TestCenter[] = [
  { id: 'top', name: 'TopPlay, Kharadi', shortName: 'TopPlay', city: 'Pune', latitude: 18.5605403, longitude: 73.9610753 },
  { id: 'abca', name: 'ABCA, Kharadi', shortName: 'ABCA', city: 'Pune', latitude: 18.5537341, longitude: 73.9685663 },
  { id: 'ak', name: 'AK Sports, Lohegaon', shortName: 'AK Sports', city: 'Pune', latitude: 18.590685, longitude: 73.9562742 },
  { id: 'new', name: 'New Center', shortName: 'New', city: null, latitude: null, longitude: null },
];

let centers: TestCenter[] = unpinned;
let currentId = 'c2';

vi.mock('@/lib/center-context', () => ({
  useCenter: () => ({
    centers,
    currentCenter: centers.find((c) => c.id === currentId) ?? null,
    switchTo: vi.fn(),
    loading: false,
  }),
}));

const location = {
  coords: null as null | { latitude: number; longitude: number; accuracy: number | null; at: number },
  status: 'unsupported' as UserLocationStatus,
  request: vi.fn(async () => {}),
};
const useUserLocation = vi.fn((options?: { auto?: boolean }) => {
  void options;
  return location;
});
vi.mock('@/lib/use-user-location', () => ({
  useUserLocation: (options?: { auto?: boolean }) => useUserLocation(options),
}));

// The selector is imported after the mocks are registered.
const { CenterSelector } = await import('../CenterSelector');

/** Pretend the dropdown, hung from the pill's right edge, starts at `left`. */
function panelStartsAt(left: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left, right: left + 220, top: 0, bottom: 0, width: 220, height: 0, x: left, y: 0, toJSON: () => ({}),
  } as DOMRect);
}

function openDropdown() {
  render(<CenterSelector compact />);
  fireEvent.click(screen.getByRole('button'));
  return screen.getByRole('listbox').parentElement!;
}

beforeEach(() => {
  centers = unpinned;
  currentId = 'c2';
  location.coords = null;
  location.status = 'unsupported';
  location.request.mockClear();
  useUserLocation.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CenterSelector dropdown placement', () => {
  it('hangs from the right edge when there is room', () => {
    panelStartsAt(120);

    const panel = openDropdown();

    expect(panel.style.left).toBe('');
  });

  it('flips to the left edge instead of running off a phone screen', () => {
    // An admin's navbar pushes the pill left; right-aligned, the panel
    // would start ~90px off-screen and clip the center names.
    panelStartsAt(-90);

    const panel = openDropdown();

    expect(panel.style.left).toBe('0px');
    expect(panel.style.right).toBe('auto');
  });

  it('still flips once distance chips widen an open panel', () => {
    centers = pinned;
    currentId = 'abca';
    location.status = 'idle';
    panelStartsAt(120);
    const { rerender } = render(<CenterSelector compact />);
    fireEvent.click(screen.getByRole('button'));
    const panel = screen.getByRole('listbox').parentElement!;
    expect(panel.style.left).toBe('');

    // The fix lands while the panel is open; the chips push it off-screen.
    panelStartsAt(-40);
    location.coords = { latitude: 18.5793, longitude: 73.9089, accuracy: 30, at: Date.now() };
    location.status = 'ready';
    rerender(<CenterSelector compact />);

    expect(panel.style.left).toBe('0px');
  });
});

describe('CenterSelector distances', () => {
  const optionFor = (name: string) => screen.getByRole('option', { name: new RegExp(name) });

  it('shows how far each pinned center is, marks the nearest, and keeps the admin order', () => {
    centers = pinned;
    currentId = 'abca';
    // Viman Nagar: AK Sports (5.2 km) beats TopPlay (5.9) and ABCA (6.9).
    location.coords = { latitude: 18.5793, longitude: 73.9089, accuracy: 30, at: Date.now() };
    location.status = 'ready';

    openDropdown();

    const options = screen.getAllByRole('option');
    expect(options.map((o) => within(o).getByText(/,|Center/).textContent)).toEqual([
      'TopPlay, Kharadi',
      'ABCA, Kharadi',
      'AK Sports, Lohegaon',
      'New Center',
    ]);
    expect(within(optionFor('TopPlay')).getByText('5.9 km')).toBeInTheDocument();
    expect(within(optionFor('ABCA')).getByText('6.9 km')).toBeInTheDocument();
    expect(within(optionFor('AK Sports')).getByText('5.2 km')).toBeInTheDocument();
    // Exactly one "Nearest", on AK Sports.
    expect(screen.getAllByText('Nearest')).toHaveLength(1);
    expect(within(optionFor('AK Sports')).getByText('Nearest')).toBeInTheDocument();
    // No pin → no chip.
    expect(within(optionFor('New Center')).queryByText(/\d (m|km)$/)).toBeNull();
    // The current center keeps its check mark next to its chip.
    expect(optionFor('ABCA')).toHaveAttribute('aria-selected', 'true');
    expect(optionFor('ABCA').querySelector('svg')).not.toBeNull();
    // Location is known, so there's nothing to ask for.
    expect(screen.queryByText('Show distance from me')).toBeNull();
  });

  it('reads metres when the player is at the center', () => {
    centers = pinned;
    location.coords = { latitude: 18.554, longitude: 73.968, accuracy: 15, at: Date.now() };
    location.status = 'ready';

    openDropdown();

    expect(within(optionFor('ABCA')).getByText('70 m')).toBeInTheDocument();
    expect(within(optionFor('ABCA')).getByText('Nearest')).toBeInTheDocument();
    expect(within(optionFor('TopPlay')).getByText('1.0 km')).toBeInTheDocument();
  });

  it('offers "Show distance from me" until location is known, asking only on tap', () => {
    centers = pinned;
    location.status = 'idle';

    openDropdown();

    expect(screen.queryByText(/\d km$/)).toBeNull();
    expect(screen.queryByText('Nearest')).toBeNull();
    expect(location.request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Show distance from me/ }));
    expect(location.request).toHaveBeenCalledTimes(1);
    // The dropdown stays open for the chips to land in.
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('shows "Locating…" while a fix is pending', () => {
    centers = pinned;
    location.status = 'locating';

    openDropdown();

    expect(screen.getByRole('status')).toHaveTextContent('Locating…');
    expect(screen.queryByRole('button', { name: /Show distance from me/ })).toBeNull();
  });

  it('says location is off when permission is denied', () => {
    centers = pinned;
    location.status = 'denied';

    openDropdown();

    expect(screen.getByText('Location is off — allow it to see distances')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show distance from me/ })).toBeNull();
  });

  it('hides the location row when geolocation is unsupported', () => {
    centers = pinned;
    location.status = 'unsupported';

    openDropdown();

    expect(screen.queryByText(/Show distance from me|Locating|Location is off/)).toBeNull();
  });

  it('hides the location row when no center has a pin', () => {
    centers = unpinned;
    location.status = 'idle';

    openDropdown();

    expect(screen.queryByText(/Show distance from me/)).toBeNull();
  });

  it('only touches location while the dropdown is open', () => {
    centers = pinned;
    location.status = 'idle';
    render(<CenterSelector compact />);
    expect(useUserLocation).toHaveBeenLastCalledWith({ auto: false });

    fireEvent.click(screen.getByRole('button'));

    expect(useUserLocation).toHaveBeenLastCalledWith({ auto: true });
  });
});
