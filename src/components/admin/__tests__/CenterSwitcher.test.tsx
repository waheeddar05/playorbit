import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within, act } from '@testing-library/react';

// The admin center switcher, rendered inside the real CenterProvider so the
// selection comes from the same place it does in the app. Only `fetch` is
// stubbed: /api/centers/me (every active center + the selection) and
// /api/centers/me?audience=admin (the centers this user can run).

type Center = {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  isActive: boolean;
  bookingModel: 'RESOURCE_BASED';
};

const center = (id: string, slug: string, name: string, shortName: string): Center => ({
  id, slug, name, shortName, isActive: true, bookingModel: 'RESOURCE_BASED',
});
const TOPPLAY = center('ctr_topplay', 'top-play', 'TopPlay, Kharadi', 'TopPlay');
const ABCA = center('ctr_abca', 'abca', 'ABCA, Kharadi', 'ABCA');
const AKASH = center('ctr_akash', 'akash-lohegaon', 'AK Sports, Lohegaon', 'Akash');
const MIDAS = center('ctr_midas', 'midas-wagholi', 'Midas – Wagholi', 'Midas');

let fetchMock: ReturnType<typeof vi.fn>;

function stub({
  manages,
  on,
  active = [TOPPLAY, ABCA, AKASH, MIDAS],
  isSuperAdmin = false,
}: {
  /** Centers the user can open the panel at (the admin-audience list). */
  manages: Center[];
  /** The center the selectedCenterId cookie resolves to. */
  on: Center;
  /** Every active center (the user-side list). */
  active?: Center[];
  isSuperAdmin?: boolean;
}) {
  const user = { id: 'u1', role: 'ADMIN', isSuperAdmin };
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/centers/me?audience=admin') {
      return new Response(JSON.stringify({ user, centers: manages, currentCenterId: on.id, currentCenter: on }));
    }
    if (url === '/api/centers/me') {
      return new Response(JSON.stringify({
        user: {
          ...user,
          adminCenterIds: manages.map((c) => c.id),
          moderatorCenterIds: [],
          staffCenterIds: [],
          sidearmCenterIds: [],
          coachCenterIds: [],
        },
        centers: active,
        currentCenterId: on.id,
        currentCenter: on,
      }));
    }
    if (url === '/api/centers/select') {
      return new Response(JSON.stringify({ centerId: JSON.parse(String(init?.body)).centerId }));
    }
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
}

// The switcher caches its last payload at module level. Load fresh copies
// per test so one scenario's list can't leak into the next.
async function renderSwitcher(props: { compact?: boolean } = {}) {
  vi.resetModules();
  const { CenterProvider } = await import('@/lib/center-context');
  const { CenterSwitcher } = await import('../CenterSwitcher');
  return render(
    <CenterProvider>
      <CenterSwitcher {...props} />
    </CenterProvider>,
  );
}

/** Wait until both /api/centers/me calls have answered. */
async function settled() {
  await waitFor(() => {
    const urls = fetchMock.mock.calls.map(([u]) => u);
    expect(urls).toContain('/api/centers/me');
    expect(urls).toContain('/api/centers/me?audience=admin');
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CenterSwitcher — names the center the panel is on', () => {
  it('shows the center you are on when you run it, marked current in the list', async () => {
    stub({ manages: [TOPPLAY, ABCA, AKASH, MIDAS], on: MIDAS });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).not.toHaveTextContent(/No admin access/);

    fireEvent.click(trigger);
    expect(screen.getByRole('button', { name: /Midas – Wagholi/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByText(/You don.t manage/)).not.toBeInTheDocument();
  });

  // Rahul, 6 Dec: Admin on Midas read "TopPlay". He ran three centers but not
  // Midas yet, and the switcher fell back to the first center in his list.
  it('on a center you do not run, names that center and says so, not your first center', async () => {
    stub({ manages: [TOPPLAY, ABCA, AKASH], on: MIDAS });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).toHaveTextContent('No admin access');
    expect(trigger).not.toHaveTextContent(/TopPlay/);

    fireEvent.click(trigger);
    expect(screen.getByText(/You don.t manage Midas – Wagholi/)).toBeInTheDocument();
    // Offers the centers you do run, none of them marked as current.
    for (const c of [TOPPLAY, ABCA, AKASH]) {
      const option = screen.getByRole('button', { name: new RegExp(c.name) });
      expect(option).not.toHaveAttribute('aria-current');
    }
  });

  it('switches to one of your centers from there', async () => {
    stub({ manages: [TOPPLAY, ABCA, AKASH], on: MIDAS });
    await renderSwitcher();
    fireEvent.click(await screen.findByRole('button', { name: /Midas/ }));
    fireEvent.click(screen.getByRole('button', { name: /TopPlay, Kharadi/ }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/centers/select', expect.objectContaining({ method: 'POST' })),
    );
    const [, init] = fetchMock.mock.calls.find(([u]) => u === '/api/centers/select')!;
    expect(JSON.parse(String(init.body))).toEqual({ centerId: TOPPLAY.id });
    // The app remounts on the new center; the warning goes with the old one.
    const trigger = await screen.findByRole('button', { name: /TopPlay/ });
    expect(trigger).not.toHaveTextContent(/No admin access/);
  });

  it('does the same in the phone header', async () => {
    stub({ manages: [TOPPLAY, ABCA, AKASH], on: MIDAS });
    await renderSwitcher({ compact: true });
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).toHaveTextContent('No admin access');
    expect(trigger).not.toHaveTextContent(/TopPlay/);
  });

  it('stays visible with one center of your own while you are on another, so you can get back', async () => {
    stub({ manages: [ABCA], on: TOPPLAY });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /TopPlay/ });
    expect(trigger).toHaveTextContent('No admin access');
    fireEvent.click(trigger);
    expect(screen.getByRole('button', { name: /ABCA, Kharadi/ })).toBeInTheDocument();
  });

  it('stays hidden when you run exactly one center and are on it', async () => {
    stub({ manages: [ABCA], on: ABCA });
    const { container } = await renderSwitcher();
    await settled();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('stays hidden when you run no centers (a store-only admin)', async () => {
    stub({ manages: [], on: MIDAS });
    const { container } = await renderSwitcher();
    await settled();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('a super admin on an inactive center sees that center, marked inactive, with no warning', async () => {
    // Inactive centers are in neither list, so the name comes from the
    // payload's currentCenter.
    const closed = { ...MIDAS, isActive: false };
    stub({ isSuperAdmin: true, manages: [TOPPLAY, ABCA, AKASH], active: [TOPPLAY, ABCA, AKASH], on: closed });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).toHaveTextContent(/Inactive/);
    expect(trigger).not.toHaveTextContent(/No admin access/);
    expect(trigger).not.toHaveTextContent(/TopPlay/);
  });

  it('keeps loading rather than crashing when the list request fails', async () => {
    stub({ manages: [TOPPLAY, ABCA], on: TOPPLAY });
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/centers/me?audience=admin'
        ? new Response(JSON.stringify({ error: 'Could not load centers. Please try again.' }), { status: 503 })
        : new Response(JSON.stringify({ user: null, centers: [TOPPLAY, ABCA], currentCenterId: TOPPLAY.id })),
    );
    await renderSwitcher();
    await settled();
    // Let the failed response be read and handled before looking.
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.getByText(/Loading/)).toBeInTheDocument();
    expect(within(document.body).queryByRole('button')).not.toBeInTheDocument();
  });
});
