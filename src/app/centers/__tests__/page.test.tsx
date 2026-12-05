import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { UserLocationStatus } from '@/lib/use-user-location';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/ContactFooter', () => ({ ContactFooter: () => null }));

const blank = {
  isActive: true,
  bookingModel: 'MACHINE_PITCH',
  description: null,
  addressLine1: null,
  addressLine2: null,
  city: 'Pune',
  state: null,
  pincode: null,
  contactPhone: null,
  contactEmail: null,
  mapUrl: null,
  logoUrl: null,
  themeColor: null,
};
let centers = [
  { ...blank, id: 'top', slug: 'top-play', name: 'TopPlay, Kharadi', shortName: 'TopPlay', latitude: 18.5605403, longitude: 73.9610753 },
  { ...blank, id: 'abca', slug: 'abca', name: 'ABCA, Kharadi', shortName: 'ABCA', latitude: 18.5537341, longitude: 73.9685663 },
  { ...blank, id: 'new', slug: 'new', name: 'New Center', shortName: 'New', latitude: null, longitude: null },
  { ...blank, id: 'ak', slug: 'akash-lohegaon', name: 'AK Sports, Lohegaon', shortName: 'AK', latitude: 18.590685, longitude: 73.9562742 },
];
const allCenters = centers;

vi.mock('@/lib/center-context', () => ({
  useCenter: () => ({ centers, currentCenterId: 'abca', switchTo: vi.fn(async () => true), loading: false }),
}));

const location = {
  coords: null as null | { latitude: number; longitude: number; accuracy: number | null; at: number },
  status: 'idle' as UserLocationStatus,
  request: vi.fn(async () => {}),
};
vi.mock('@/lib/use-user-location', () => ({ useUserLocation: () => location }));

const { default: CentersPage } = await import('../page');

const cardNames = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

beforeEach(() => {
  centers = allCenters;
  location.coords = null;
  location.status = 'idle';
  location.request.mockClear();
});

describe('/centers distances', () => {
  it('sorts nearest-first with distance chips and one Nearest badge; unpinned centers go last', () => {
    location.coords = { latitude: 18.5793, longitude: 73.9089, accuracy: 30, at: Date.now() };
    location.status = 'ready';

    render(<CentersPage />);

    expect(cardNames()).toEqual(['AK Sports, Lohegaon', 'TopPlay, Kharadi', 'ABCA, Kharadi', 'New Center']);
    expect(screen.getByText('5.2 km')).toBeInTheDocument();
    expect(screen.getByText('5.9 km')).toBeInTheDocument();
    expect(screen.getByText('6.9 km')).toBeInTheDocument();
    const nearest = screen.getAllByText('Nearest');
    expect(nearest).toHaveLength(1);
    expect(within(nearest[0].closest('li')!).getByRole('heading')).toHaveTextContent('AK Sports, Lohegaon');
    expect(screen.getByText('Sorted by distance from your location')).toBeInTheDocument();
  });

  it('keeps the display order and offers "Use my location" until location is known', () => {
    render(<CentersPage />);

    expect(cardNames()).toEqual(['TopPlay, Kharadi', 'ABCA, Kharadi', 'New Center', 'AK Sports, Lohegaon']);
    expect(screen.queryByText('Nearest')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    expect(location.request).toHaveBeenCalledTimes(1);
  });

  it('shows the locating and denied states on the button', () => {
    location.status = 'locating';
    const { rerender } = render(<CentersPage />);
    expect(screen.getByRole('button', { name: /Locating/ })).toBeDisabled();

    location.status = 'denied';
    rerender(<CentersPage />);
    expect(screen.getByRole('button', { name: /Location is off/ })).toBeEnabled();
  });

  it('hides the location prompt when no center has a pin', () => {
    centers = allCenters.map((c) => ({ ...c, latitude: null, longitude: null }));

    render(<CentersPage />);

    expect(screen.queryByRole('button', { name: /Use my location/ })).toBeNull();
  });
});
