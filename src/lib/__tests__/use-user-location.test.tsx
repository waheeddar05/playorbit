import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

/**
 * useUserLocation keeps its state at module level (one shared store per
 * page), so every test loads a fresh copy of the module — the same thing a
 * page reload does. sessionStorage survives between loads unless cleared,
 * which is what the reload tests rely on.
 */
async function load() {
  vi.resetModules();
  const mod = await import('../use-user-location');
  function Probe({ id = 'a', auto }: { id?: string; auto?: boolean }) {
    const { coords, status, request } = mod.useUserLocation(auto === undefined ? undefined : { auto });
    return (
      <div>
        <span data-testid={`status-${id}`}>{status}</span>
        <span data-testid={`coords-${id}`}>{coords ? `${coords.latitude},${coords.longitude}` : 'none'}</span>
        <button onClick={() => void request()}>locate {id}</button>
      </div>
    );
  }
  return { mod, Probe };
}

type Success = (pos: GeolocationPosition) => void;
type Failure = (err: GeolocationPositionError) => void;

const position = (latitude: number, longitude: number) =>
  ({ coords: { latitude, longitude, accuracy: 25 }, timestamp: Date.now() }) as unknown as GeolocationPosition;

/** navigator.geolocation whose answers the test releases by hand. */
function mockGeolocation() {
  const pending: Array<{ ok: Success; fail: Failure }> = [];
  const getCurrentPosition = vi.fn((ok: Success, fail: Failure) => {
    pending.push({ ok, fail });
  });
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
  return {
    getCurrentPosition,
    succeed: (lat: number, lng: number) => act(() => pending.shift()!.ok(position(lat, lng))),
    fail: (code: number) =>
      act(() => pending.shift()!.fail({ code, message: 'nope' } as GeolocationPositionError)),
  };
}

function mockPermission(state: PermissionState) {
  const query = vi.fn(async () => ({ state, addEventListener: vi.fn() }));
  Object.defineProperty(navigator, 'permissions', { value: { query }, configurable: true });
  return query;
}

const flush = () => act(async () => {});
const status = (id = 'a') => screen.getByTestId(`status-${id}`).textContent;
const coords = (id = 'a') => screen.getByTestId(`coords-${id}`).textContent;

afterEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (navigator as any).geolocation;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (navigator as any).permissions;
  sessionStorage.clear();
  vi.useRealTimers();
});

describe('useUserLocation', () => {
  it('never prompts on mount when permission has not been granted', async () => {
    const geo = mockGeolocation();
    const query = mockPermission('prompt');
    const { Probe } = await load();

    render(<Probe />);
    await flush();

    expect(query).toHaveBeenCalledWith({ name: 'geolocation' });
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(status()).toBe('idle');
  });

  it('takes a fix silently when location is already allowed', async () => {
    const geo = mockGeolocation();
    mockPermission('granted');
    const { Probe } = await load();

    render(<Probe />);
    await flush();
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(status()).toBe('locating');

    geo.succeed(18.5793, 73.9089);
    expect(status()).toBe('ready');
    expect(coords()).toBe('18.5793,73.9089');
  });

  it('asks on request(), and two consumers share one request', async () => {
    const geo = mockGeolocation();
    mockPermission('prompt');
    const { Probe } = await load();
    render(
      <>
        <Probe id="a" />
        <Probe id="b" />
      </>,
    );
    await flush();

    fireEvent.click(screen.getByText('locate a'));
    fireEvent.click(screen.getByText('locate b'));
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(status('a')).toBe('locating');
    expect(status('b')).toBe('locating');

    geo.succeed(18.554, 73.968);
    expect(coords('a')).toBe('18.554,73.968');
    expect(coords('b')).toBe('18.554,73.968');
  });

  it('keeps the fix through a remount (CenterProvider re-keys the tree on every switch)', async () => {
    const geo = mockGeolocation();
    mockPermission('granted');
    const { Probe } = await load();
    const first = render(<Probe />);
    await flush();
    geo.succeed(18.554, 73.968);
    first.unmount();

    render(<Probe />);
    await flush();

    expect(coords()).toBe('18.554,73.968');
    expect(status()).toBe('ready');
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it('restores a recent fix from sessionStorage after a reload, without asking again', async () => {
    const geo = mockGeolocation();
    mockPermission('granted');
    {
      const { Probe } = await load();
      const view = render(<Probe />);
      await flush();
      geo.succeed(18.5605, 73.9611);
      view.unmount();
    }
    expect(JSON.parse(sessionStorage.getItem('po_user_location_v1')!)).toMatchObject({
      latitude: 18.5605,
      longitude: 73.9611,
    });

    const { Probe } = await load(); // "reload"
    render(<Probe />);
    await flush();

    expect(coords()).toBe('18.5605,73.9611');
    expect(status()).toBe('ready');
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it('ignores a stored fix older than 30 minutes', async () => {
    mockGeolocation();
    mockPermission('prompt');
    sessionStorage.setItem(
      'po_user_location_v1',
      JSON.stringify({ latitude: 18.5605, longitude: 73.9611, accuracy: 20, at: Date.now() - 31 * 60 * 1000 }),
    );
    const { Probe } = await load();

    render(<Probe />);
    await flush();

    expect(coords()).toBe('none');
    expect(status()).toBe('idle');
  });

  it('reports denied when the player blocks the prompt', async () => {
    const geo = mockGeolocation();
    mockPermission('prompt');
    const { Probe } = await load();
    render(<Probe />);
    await flush();

    fireEvent.click(screen.getByText('locate a'));
    geo.fail(1);

    expect(status()).toBe('denied');
    expect(coords()).toBe('none');
  });

  it('says denied up front, without prompting, when location is already blocked', async () => {
    const geo = mockGeolocation();
    mockPermission('denied');
    const { Probe } = await load();

    render(<Probe />);
    await flush();

    expect(status()).toBe('denied');
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('reports unavailable on a timeout, and can be retried', async () => {
    const geo = mockGeolocation();
    mockPermission('prompt');
    const { Probe } = await load();
    render(<Probe />);
    await flush();

    fireEvent.click(screen.getByText('locate a'));
    geo.fail(3);
    expect(status()).toBe('unavailable');

    fireEvent.click(screen.getByText('locate a'));
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(2);
    geo.succeed(18.59, 73.95);
    expect(status()).toBe('ready');
  });

  it('is unsupported without navigator.geolocation', async () => {
    const { Probe } = await load();

    render(<Probe />);
    await flush();
    expect(status()).toBe('unsupported');

    fireEvent.click(screen.getByText('locate a'));
    expect(status()).toBe('unsupported');
  });

  it('works without the Permissions API (older Safari): waits for a tap', async () => {
    const geo = mockGeolocation();
    const { Probe } = await load();

    render(<Probe />);
    await flush();
    expect(status()).toBe('idle');
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('locate a'));
    geo.succeed(18.55, 73.97);
    expect(status()).toBe('ready');
  });

  it('skips the silent check while auto is off', async () => {
    mockGeolocation();
    const query = mockPermission('granted');
    const { Probe } = await load();

    render(<Probe auto={false} />);
    await flush();

    expect(query).not.toHaveBeenCalled();
    expect(status()).toBe('idle');
  });

  it('renders the idle state on the server', async () => {
    const { mod } = await load();
    const { renderToString } = await import('react-dom/server');
    function Server() {
      const { status: s, coords: c } = mod.useUserLocation();
      return <p>{`${s}:${c ? 'coords' : 'none'}`}</p>;
    }
    expect(renderToString(<Server />)).toContain('idle:none');
  });
});
