import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CenterGeneralTab, type CenterDetail } from '../CenterGeneralTab';

vi.mock('@/lib/current-user', () => ({ useCurrentUser: () => ({ user: { id: 'adm_1', isSuperAdmin: false } }) }));

const base: CenterDetail = {
  id: 'ctr_ak',
  slug: 'akash-lohegaon',
  name: 'AK Sports, Lohegaon',
  shortName: null,
  description: null,
  bookingModel: 'RESOURCE_BASED',
  isActive: true,
  displayOrder: 2,
  addressLine1: 'Lohegaon, Pune',
  addressLine2: null,
  city: null,
  state: null,
  pincode: null,
  latitude: null,
  longitude: null,
  contactPhone: '9876543210',
  contactPhones: null,
  contactEmail: null,
  mapUrl: 'https://maps.app.goo.gl/67EwUWSnvWxUY39F6',
  logoUrl: null,
  themeColor: null,
};

let fetchMock: ReturnType<typeof vi.fn>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => json({ ...base, ...JSON.parse(String(init?.body ?? '{}')) }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const pinInput = () => screen.getByLabelText('Map pin') as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
const patchBody = () => {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
  return call ? JSON.parse(String(call[1].body)) : null;
};

describe('CenterGeneralTab — Map pin', () => {
  it('shows the saved pin as "lat, lng"', () => {
    render(<CenterGeneralTab center={{ ...base, latitude: 18.590685, longitude: 73.9562742 }} onSaved={() => {}} />);
    expect(pinInput().value).toBe('18.590685, 73.9562742');
  });

  it('saves a pasted "lat, lng" as latitude/longitude', async () => {
    const onSaved = vi.fn();
    render(<CenterGeneralTab center={base} onSaved={onSaved} />);

    fireEvent.change(pinInput(), { target: { value: '18.590685, 73.9562742' } });
    save();

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(patchBody()).toMatchObject({ latitude: 18.590685, longitude: 73.9562742 });
  });

  it('turns a pasted Maps link into the pin it carries', () => {
    render(<CenterGeneralTab center={base} onSaved={() => {}} />);

    fireEvent.change(pinInput(), {
      target: {
        value:
          'https://www.google.com/maps/dir/Home/ABCA/@18.5632243,73.8575244,12z/data=!4m8!1m5!1m1!1s0x1:0x2!2m2!1d73.9685663!2d18.5537341',
      },
    });
    fireEvent.blur(pinInput());

    expect(pinInput().value).toBe('18.5537341, 73.9685663');
  });

  it('clears the pin (null) when the field is emptied', async () => {
    const onSaved = vi.fn();
    render(<CenterGeneralTab center={{ ...base, latitude: 18.59, longitude: 73.95 }} onSaved={onSaved} />);

    fireEvent.change(pinInput(), { target: { value: '  ' } });
    save();

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(patchBody()).toMatchObject({ latitude: null, longitude: null });
  });

  it('blocks Save with an inline error when the pin cannot be read', () => {
    render(<CenterGeneralTab center={base} onSaved={() => {}} />);

    fireEvent.change(pinInput(), { target: { value: 'Lohegaon somewhere' } });
    save();

    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn’t read a pin/);
    expect(pinInput()).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock).not.toHaveBeenCalled();

    // Typing again clears the error.
    fireEvent.change(pinInput(), { target: { value: '18.59, 73.95' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"Get from map link" reads a long link in the browser, without a request', () => {
    render(
      <CenterGeneralTab
        center={{ ...base, mapUrl: 'https://maps.google.com/?q=18.590685,73.9562742' }}
        onSaved={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Get from map link/ }));

    expect(pinInput().value).toBe('18.590685, 73.9562742');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('"Get from map link" asks the server for a short link and fills the pin', async () => {
    fetchMock.mockResolvedValueOnce(json({ latitude: 18.590685, longitude: 73.9562742 }));
    render(<CenterGeneralTab center={base} onSaved={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: /Get from map link/ }));

    await waitFor(() => expect(pinInput().value).toBe('18.590685, 73.9562742'));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/admin/centers/ctr_ak/map-coordinates');
    expect(JSON.parse(String(init.body))).toEqual({ mapUrl: 'https://maps.app.goo.gl/67EwUWSnvWxUY39F6' });
  });

  it("shows the server's copy-the-pin instructions when the link hides the pin", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ error: 'Open the link in Google Maps, long-press the pin…', reason: 'no_coordinates' }, 422),
    );
    render(<CenterGeneralTab center={base} onSaved={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: /Get from map link/ }));

    expect(await screen.findByText(/long-press the pin/)).toBeInTheDocument();
    expect(pinInput().value).toBe('');
  });

  it('disables "Get from map link" until there is a map link', () => {
    render(<CenterGeneralTab center={{ ...base, mapUrl: null }} onSaved={() => {}} />);
    expect(screen.getByRole('button', { name: /Get from map link/ })).toBeDisabled();
  });
});
