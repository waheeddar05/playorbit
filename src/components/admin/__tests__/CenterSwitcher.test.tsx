import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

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
/** Midas, switched off: in neither list, since both hold active centers only. */
const CLOSED: Center = { ...MIDAS, isActive: false };

let fetchMock: ReturnType<typeof vi.fn>;

function stub({
  manages,
  on,
  moderates = [],
  alsoAdminAt = [],
  active = [TOPPLAY, ABCA, AKASH, MIDAS],
  isSuperAdmin = false,
  adminAnswers = ['ok'],
  adminListSays = on,
  appListFails = false,
}: {
  /** Active centers the user can open the panel at (the admin-audience list). */
  manages: Center[];
  /** The center the request resolves to. */
  on: Center;
  /** Of `manages`, the ones held as MODERATOR rather than ADMIN. */
  moderates?: Center[];
  /** ADMIN memberships at centers outside the list (inactive ones). */
  alsoAdminAt?: Center[];
  /** Every active center (the user-side list). */
  active?: Center[];
  isSuperAdmin?: boolean;
  /** Answers to successive admin-list requests; the last one repeats. */
  adminAnswers?: Array<'ok' | 'error'>;
  /** The center the admin list says the request is on; another one stands
   *  in for a list fetched before a switch. */
  adminListSays?: Center;
  /** The app's own /api/centers/me fails too. */
  appListFails?: boolean;
}) {
  const moderatorIds = moderates.map((c) => c.id);
  // The server returns the same user block to both audiences.
  const user = {
    id: 'u1',
    role: 'ADMIN',
    isSuperAdmin,
    adminCenterIds: [...manages.filter((c) => !moderatorIds.includes(c.id)), ...alsoAdminAt].map((c) => c.id),
    moderatorCenterIds: moderatorIds,
    staffCenterIds: [],
    sidearmCenterIds: [],
    coachCenterIds: [],
  };
  let adminCalls = 0;
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/centers/me?audience=admin') {
      const answer = adminAnswers[Math.min(adminCalls++, adminAnswers.length - 1)];
      if (answer === 'error') {
        // What the route sends when the database is cold-starting.
        return new Response(JSON.stringify({ error: 'Could not load centers. Please try again.' }), { status: 503 });
      }
      return new Response(JSON.stringify({
        user, centers: manages, currentCenterId: adminListSays.id, currentCenter: adminListSays,
      }));
    }
    if (url === '/api/centers/me') {
      if (appListFails) return new Response('{}', { status: 503 });
      return new Response(JSON.stringify({ user, centers: active, currentCenterId: on.id, currentCenter: on }));
    }
    if (url === '/api/centers/select') {
      return new Response(JSON.stringify({ centerId: JSON.parse(String(init?.body)).centerId }));
    }
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
}

const adminListCalls = () => fetchMock.mock.calls.filter(([u]) => u === '/api/centers/me?audience=admin').length;

// The switcher caches its last payload at module level. Load fresh copies
// per test so one scenario's list can't leak into the next.
async function renderSwitcher({ compact = false, retryDelays = [] as number[] } = {}) {
  vi.resetModules();
  const { CenterProvider, useCenter } = await import('@/lib/center-context');
  const switcher = await import('../CenterSwitcher');
  // The real waits are sized for a database cold start.
  switcher.RETRY_DELAYS_MS.splice(0, switcher.RETRY_DELAYS_MS.length, ...retryDelays);
  const { CenterSwitcher } = switcher;
  function Probe() {
    const { loading } = useCenter();
    return <span data-testid="ctx">{loading ? 'loading' : 'ready'}</span>;
  }
  return render(
    <CenterProvider>
      <Probe />
      <CenterSwitcher compact={compact} />
    </CenterProvider>,
  );
}

/** Both answers handled: the app's center context has loaded, and the
 *  desktop switcher has left its Loading state (it shows that until the
 *  list is in). */
async function settled() {
  await waitFor(() => expect(screen.getByTestId('ctx')).toHaveTextContent('ready'));
  await waitFor(() => expect(screen.queryByText(/Loading/)).not.toBeInTheDocument());
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CenterSwitcher — names the center the panel is on', () => {
  it('shows the center you are on when you run it, marked current in the list', async () => {
    stub({ manages: [TOPPLAY, ABCA, AKASH, MIDAS], on: MIDAS });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).toHaveTextContent(/^Center/);
    expect(trigger).not.toHaveTextContent(/Not your center/);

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
    expect(trigger).toHaveTextContent('Not your center');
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
    // The app remounts on the new center, closed. `expanded: false` matches
    // only the trigger: the menu's own "TopPlay, Kharadi" option has no
    // aria-expanded, and the trigger before the remount is still open. The
    // admin list keeps saying Midas, standing in for a refetch that hasn't
    // landed yet: the app's selection has to win over it.
    const trigger = await screen.findByRole('button', { name: /TopPlay/, expanded: false });
    expect(trigger).not.toHaveTextContent(/Not your center/);
    expect(screen.queryByText(/You don.t manage/)).not.toBeInTheDocument();
  });

  it('does the same in the phone header', async () => {
    stub({ manages: [TOPPLAY, ABCA, AKASH], on: MIDAS });
    await renderSwitcher({ compact: true });
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).toHaveTextContent('Not your center');
    expect(trigger).not.toHaveTextContent(/TopPlay/);
  });

  it('stays visible with one center of your own while you are on another, so you can get back', async () => {
    stub({ manages: [ABCA], on: TOPPLAY });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /TopPlay/ });
    expect(trigger).toHaveTextContent('Not your center');
    fireEvent.click(trigger);
    expect(screen.getByRole('button', { name: /ABCA, Kharadi/ })).toBeInTheDocument();
  });

  it('stays hidden when you run exactly one center and are on it', async () => {
    stub({ manages: [ABCA], on: ABCA });
    await renderSwitcher();
    await settled();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('stays hidden when you run no centers (a store-only admin)', async () => {
    stub({ manages: [], on: MIDAS });
    await renderSwitcher();
    await settled();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('a super admin on an inactive center sees that center, marked inactive, with no warning', async () => {
    // Inactive centers are in neither list, so the name comes from the
    // admin list's currentCenter.
    stub({ isSuperAdmin: true, manages: [TOPPLAY, ABCA, AKASH], active: [TOPPLAY, ABCA, AKASH], on: CLOSED });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).toHaveTextContent(/Inactive/);
    expect(trigger).not.toHaveTextContent(/Not your center/);
    expect(trigger).not.toHaveTextContent(/TopPlay/);
  });

  it('marks an inactive center on the phone with its own icon, and says so in the menu', async () => {
    // The word itself would crowd the phone header, so the pill swaps its
    // icon and the open menu spells it out.
    stub({ isSuperAdmin: true, manages: [TOPPLAY, ABCA, AKASH], active: [TOPPLAY, ABCA, AKASH], on: CLOSED });
    await renderSwitcher({ compact: true });
    const trigger = await screen.findByRole('button', { name: /Midas.*Inactive/ });
    expect(trigger.querySelector('svg.lucide-power-off')).not.toBeNull();
    expect(trigger.querySelector('svg.lucide-building-2')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByText('Midas – Wagholi is inactive')).toBeVisible();
  });

  it('an admin whose own center is switched off sees it as theirs, marked inactive', async () => {
    // With no usable cookie the server falls back to the first membership,
    // active or not. The list holds active centers only, so access is read
    // from the memberships, not the list.
    stub({ manages: [TOPPLAY], alsoAdminAt: [CLOSED], active: [TOPPLAY, ABCA, AKASH], on: CLOSED });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).toHaveTextContent(/Inactive/);
    expect(trigger).not.toHaveTextContent(/Not your center/);
  });

  it('marks a center you only moderate', async () => {
    stub({ manages: [TOPPLAY, ABCA], moderates: [ABCA], on: ABCA });
    await renderSwitcher();
    const trigger = await screen.findByRole('button', { name: /ABCA/ });
    expect(trigger).toHaveTextContent('Center · Moderator');
    expect(trigger).not.toHaveTextContent(/Not your center/);
    fireEvent.click(trigger);
    // Ahead of the booking model, so a narrow menu truncates the model first.
    expect(screen.getByRole('button', { name: /ABCA, Kharadi/ })).toHaveTextContent('abca · moderator · resource-based');
    expect(screen.getByRole('button', { name: /TopPlay, Kharadi/ })).not.toHaveTextContent(/moderator/);
  });

  it('never names the center from a list fetched before a switch', async () => {
    // The list still says TopPlay; the app has since moved to a center that
    // is in neither list. Naming TopPlay here is the original bug again.
    stub({
      isSuperAdmin: true, manages: [TOPPLAY, ABCA, AKASH], active: [TOPPLAY, ABCA, AKASH],
      on: CLOSED, adminListSays: TOPPLAY,
    });
    await renderSwitcher();
    await settled();
    const trigger = screen.getByRole('button', { expanded: false });
    expect(trigger).not.toHaveTextContent(/TopPlay/);
    expect(trigger).toHaveTextContent('Select center');
  });
});

describe('CenterSwitcher — when the list fails to load', () => {
  it('tries again and recovers', async () => {
    stub({ manages: [TOPPLAY, ABCA, AKASH], on: MIDAS, adminAnswers: ['error', 'ok'] });
    await renderSwitcher({ retryDelays: [10] });
    const trigger = await screen.findByRole('button', { name: /Midas/ });
    expect(trigger).toBeEnabled();
    expect(trigger).toHaveTextContent('Not your center');
    expect(adminListCalls()).toBe(2);
  });

  it('after the last retry, names the center from the app instead of crashing', async () => {
    stub({ manages: [TOPPLAY, ABCA], on: TOPPLAY, adminAnswers: ['error'] });
    await renderSwitcher({ retryDelays: [10] });
    const trigger = await screen.findByRole('button', { name: /TopPlay/ });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('title', expect.stringMatching(/Couldn.t load your centers/));
    expect(adminListCalls()).toBe(2);
  });

  it('says so when it cannot name the center either', async () => {
    // The app's own list fails too, so there is no name to fall back on.
    stub({ manages: [TOPPLAY, ABCA], on: TOPPLAY, adminAnswers: ['error'], appListFails: true });
    await renderSwitcher();
    expect(await screen.findByText('Couldn’t load centers')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
