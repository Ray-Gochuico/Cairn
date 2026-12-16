import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useEffect } from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppDisclaimerGate } from '@/legal/AppDisclaimerGate';
import { useHouseholdStore } from '@/stores/household-store';
import { useAcceptancesStore } from '@/stores/disclosure-acceptances-store';
import { DisclosureAcceptancesRepo } from '@/domain/disclosure-acceptances';
import { DISCLOSURES } from '@/legal/disclosures';
import { setDatabase } from '@/db/db';
import { makeHousehold } from '../factories';
import { DISCLOSURE_VERSIONS } from '../helpers/disclosure-versions';

// Minimal non-null household — the gate's `if (!household) return children`
// guard needs a household, but disclosure acceptance is read from the
// acceptances store (single source of truth, MF-1), NOT a household column
// (those were dropped in 0043).

// Seed the acceptances projection as a COMPLETED load (`status: 'ready'`).
// Without `ready` the gate sits in its loading state and renders neither
// children nor the modal.
function seedAcceptances(acceptedVersions: Record<string, string>) {
  useAcceptancesStore.setState({ acceptedVersions, status: 'ready', isLoading: false, error: null });
}

const CHILD = <div data-testid="app-child">App body</div>;

// Capture the genuine store `load` before any beforeEach mock replaces it, so
// the fail-closed test can run the REAL projection read (which the spy below
// forces to reject) and prove the gate flips to `status: 'error'`.
const realAcceptancesLoad = useAcceptancesStore.getState().load;

function renderGate() {
  return render(
    <MemoryRouter>
      <AppDisclaimerGate>{CHILD}</AppDisclaimerGate>
    </MemoryRouter>,
  );
}

describe('AppDisclaimerGate', () => {
  beforeEach(() => {
    useHouseholdStore.setState({
      household: null,
      isLoading: false,
      error: null,
      // Replace load() with a no-op so the gate's useEffect mount doesn't
      // try to hit a real DB. The tests we care about either preseed the
      // household above OR leave it null deliberately.
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    // Default: a completed empty load (no acceptances). Replace load() with a
    // no-op so the boot effect doesn't hit a real DB; individual cases seed the
    // accepted versions they need.
    useAcceptancesStore.setState({
      acceptedVersions: {},
      status: 'ready',
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
  });

  it('renders children when household has not loaded yet (first-runner pre-wizard)', () => {
    renderGate();
    expect(screen.getByTestId('app-child')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Disclaimer' })).toBeNull();
  });

  it('does not unmount/loop children when the shared acceptances status transiently flips to loading', async () => {
    // Regression: a child rendered BELOW the gate (TodaysTriviaCard / Learn /
    // SetupWizard) re-loads the shared acceptances store on mount, flipping its
    // status to 'loading'. The gate USED to hide already-admitted children on
    // that transient → unmount → remount → re-load → infinite loop (main-thread
    // saturation; in `tauri dev`, reload cycles that orphan SQL IPC callbacks).
    // The gate now LATCHES the resolved status: a transient 'loading' keeps the
    // prior decision and admitted children stay mounted.
    useHouseholdStore.setState({ household: makeHousehold(), isLoading: false, error: null } as any);
    seedAcceptances({ app_wide: DISCLOSURES.app_wide.version }); // gate admits children

    let mounts = 0;
    function ReloadingChild() {
      useEffect(() => {
        mounts += 1;
        // Simulate a child re-loading the shared store: flip to 'loading', then
        // resolve back to 'ready' on a microtask (mirrors load()).
        useAcceptancesStore.setState({ status: 'loading', isLoading: true });
        void Promise.resolve().then(() =>
          useAcceptancesStore.setState({
            acceptedVersions: { app_wide: DISCLOSURES.app_wide.version },
            status: 'ready',
            isLoading: false,
          }),
        );
      }, []);
      return <div data-testid="reloading-child">child</div>;
    }

    render(
      <MemoryRouter>
        <AppDisclaimerGate>
          <ReloadingChild />
        </AppDisclaimerGate>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('reloading-child')).toBeInTheDocument();
    // Let any loop churn.
    await new Promise((r) => setTimeout(r, 100));

    // Still mounted (no flicker to Loading/modal) and mounted a BOUNDED number
    // of times — NOT an unbounded loop (pre-fix this climbed without bound).
    expect(screen.getByTestId('reloading-child')).toBeInTheDocument();
    expect(mounts).toBeLessThan(5);
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Disclaimer' })).toBeNull();
  });

  it('renders children when nothing is accepted yet (first-runner mid-wizard)', () => {
    useHouseholdStore.setState({ household: makeHousehold(), isLoading: false, error: null } as any);
    seedAcceptances({});
    renderGate();
    expect(screen.getByTestId('app-child')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Disclaimer' })).toBeNull();
  });

  it('renders children when the accepted version matches the current version', () => {
    useHouseholdStore.setState({ household: makeHousehold(), isLoading: false, error: null } as any);
    seedAcceptances({ app_wide: DISCLOSURES.app_wide.version });
    renderGate();
    expect(screen.getByTestId('app-child')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Disclaimer' })).toBeNull();
  });

  it('renders the modal (and hides children) when the accepted version is stale (v1.1)', () => {
    // A user on v1.1 (which shipped with the literal [PLACEHOLDER] string
    // in the governing-law sentence) must be re-prompted on the v1.5 bump.
    useHouseholdStore.setState({ household: makeHousehold(), isLoading: false, error: null } as any);
    seedAcceptances({ app_wide: '1.1' });
    renderGate();
    expect(screen.getByRole('heading', { name: 'Disclaimer' })).toBeInTheDocument();
    expect(screen.queryByTestId('app-child')).toBeNull();
  });

  it('surfaces a "what changed" hint when the stale version is re-prompted', () => {
    useHouseholdStore.setState({ household: makeHousehold(), isLoading: false, error: null } as any);
    seedAcceptances({ app_wide: '1.4' });
    renderGate();
    const changes = screen.getByText(/what changed since you last accepted/i);
    expect(changes).toBeInTheDocument();
    // For v1.5 the disclosures.ts ships an explicit diffFromPrevious that
    // summarizes the drawdown gross-up + frozen-brackets additions; that
    // takes precedence over the fallback.
    expect(
      screen.getByText(/Version 1\.5 adds two new bullets/i),
    ).toBeInTheDocument();
  });

  it('calls acceptDisclaimer when the user accepts the new version', async () => {
    const acceptDisclaimer = vi.fn().mockResolvedValue(undefined);
    useHouseholdStore.setState({
      household: makeHousehold(),
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
      acceptDisclaimer,
    } as any);
    // A stale prior acceptance, so the re-prompt modal shows.
    seedAcceptances({ app_wide: '1.4' });
    renderGate();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /accept and continue/i }));
    await waitFor(() => {
      expect(acceptDisclaimer).toHaveBeenCalledWith('app_wide', DISCLOSURES.app_wide.version);
    });
  });

  it('fails CLOSED: a transient acceptances-load failure re-presents the app_wide disclosure for a household with a prior acceptance', async () => {
    // A returning user who genuinely accepted before — but the projection read
    // throws this boot (the documented self-join race / a transient DB error).
    // A stub DB keeps getDatabase() from throwing before the spied repo method
    // runs; the spy then rejects, exercising the store's FAIL-CLOSED catch.
    setDatabase({
      execute: vi.fn().mockResolvedValue({ rowsAffected: 0 }),
      select: vi.fn().mockResolvedValue([]),
      close: vi.fn().mockResolvedValue(undefined),
    });
    vi.spyOn(DisclosureAcceptancesRepo.prototype, 'latestVersionsByDocument').mockRejectedValueOnce(
      new Error('transient read failure'),
    );
    // Minimal non-null household (no dropped disclosure fields). Use the REAL
    // acceptances-store load() so the boot effect actually runs it and the
    // rejection flips status to 'error'.
    useHouseholdStore.setState({
      household: makeHousehold(),
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    useAcceptancesStore.setState({
      acceptedVersions: {},
      status: 'loading',
      isLoading: false,
      error: null,
      load: realAcceptancesLoad,
    } as any);

    renderGate();

    // The boot effect runs load(), which rejects → status 'error' → fail closed.
    // The app_wide disclosure modal is shown; the protected children are NOT.
    expect(await screen.findByRole('heading', { name: DISCLOSURES.app_wide.title })).toBeInTheDocument();
    expect(screen.queryByTestId('app-child')).not.toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('renders children for a GENUINE first-runner (household null, no household error)', () => {
    // The household store resolved with no row (brand-new install) and reported
    // no error. This is the real first-run path — defer to the Setup Wizard's
    // Step 0, do NOT block with the app_wide modal.
    useHouseholdStore.setState({
      household: null,
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    seedAcceptances({});
    renderGate();
    expect(screen.getByTestId('app-child')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: DISCLOSURES.app_wide.title })).toBeNull();
  });

  it('fails CLOSED when the household LOAD failed (household null BUT household error set)', () => {
    // Frontend M1: a household-store load FAILURE also lands on `household ===
    // null`. The old gate treated that as first-run and rendered un-consented
    // children. It must instead fail closed — we cannot prove the user is a
    // genuine first-runner (vs. a returning user whose settings simply failed
    // to load), so block with a calm "couldn't verify your settings" state
    // rather than bypass the disclaimer. We deliberately do NOT re-present the
    // ACCEPT modal here: accepting wouldn't clear the household error, so the
    // user would be stuck re-accepting in a loop. A Reload that re-runs the
    // household load() is the correct recovery.
    const householdLoad = vi.fn().mockResolvedValue(undefined);
    useHouseholdStore.setState({
      household: null,
      isLoading: false,
      error: 'household projection read failed',
      load: householdLoad,
    } as any);
    // Acceptances loaded fine; the failure is specifically the household read.
    seedAcceptances({ app_wide: DISCLOSURES.app_wide.version });
    renderGate();
    // The protected children are NOT rendered.
    expect(screen.queryByTestId('app-child')).not.toBeInTheDocument();
    // A calm, reassuring block state is shown (not the empty/first-run path).
    expect(screen.getByText(/couldn’t (verify|load) your settings/i)).toBeInTheDocument();
    // The Reload affordance re-runs the household load().
    householdLoad.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /reload|retry/i }));
    expect(householdLoad).toHaveBeenCalled();
  });

  it('fails CLOSED BY CONSTRUCTION: status error blocks even with a CURRENT cached accepted version', () => {
    // The store's catch sets status 'error' WITHOUT clearing acceptedVersions,
    // so a returning user whose prior successful load cached the CURRENT
    // version would make gate.state === 'ready'. The gate must STILL re-prompt
    // on error — proving fail-closed is structural, not an artifact of an empty
    // acceptedVersions map. A no-op load keeps the seeded error state stable
    // through render (this asserts the render decision for a fixed error state;
    // the boot-load→error path is covered by the reject-mock test above).
    useHouseholdStore.setState({
      household: makeHousehold(),
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    useAcceptancesStore.setState({
      acceptedVersions: { app_wide: DISCLOSURES.app_wide.version },
      status: 'error',
      isLoading: false,
      error: 'x',
      load: vi.fn().mockResolvedValue(undefined),
    } as any);

    renderGate();

    // Despite acceptedVersions.app_wide === current (gate.state would be
    // 'ready'), the error status forces the re-prompt modal and hides children.
    expect(screen.getByRole('heading', { name: DISCLOSURES.app_wide.title })).toBeInTheDocument();
    expect(screen.queryByTestId('app-child')).not.toBeInTheDocument();
  });

  it('R3: the fail-closed re-prompt with an EMPTY cache shows the body without a "what changed" box (no prior acceptance can be proven)', () => {
    useHouseholdStore.setState({
      household: makeHousehold(),
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    useAcceptancesStore.setState({
      acceptedVersions: {},
      status: 'error',
      isLoading: false,
      error: 'x',
      load: vi.fn().mockResolvedValue(undefined),
    } as any);

    renderGate();

    expect(screen.getByRole('heading', { name: DISCLOSURES.app_wide.title })).toBeInTheDocument();
    expect(screen.queryByText(/what changed since you last accepted/i)).toBeNull();
    expect(screen.queryByText(/Version 1\.5 adds two new bullets/i)).toBeNull();
    expect(screen.queryByTestId('app-child')).not.toBeInTheDocument();
  });
});

/* A-7(1) (v1.7.1): the fail-closed (load-error) re-prompt lost its only
   orientation line when R3 hid the what-changed box for an unprovable prior
   (D-R3-2). It now carries CX-D7-1 as chrome under the version line: outside
   the box, outside the versioned body. Pinned both ways: present on every
   fail-closed shape, absent on the ordinary version-bump re-prompt. The
   literal is copy (legal-adjacent), so it is typed out here, never imported. */
describe('A-7(1): the fail-closed re-prompt says why the disclaimer is back', () => {
  const NOTE =
    'We couldn’t confirm which disclosures you’ve accepted, so this disclaimer is shown here for you to read and accept.';
  const seedHousehold = () =>
    useHouseholdStore.setState({
      household: makeHousehold(),
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
  const seedErrored = (acceptedVersions: Record<string, string>) =>
    useAcceptancesStore.setState({
      acceptedVersions,
      status: 'error',
      isLoading: false,
      error: 'x',
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
  const boxOf = () => screen.queryByText('What changed since you last accepted:')?.parentElement ?? null;
  const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  // Self-contained (plan review PR-1): this describe sits OUTSIDE the file's
  // `describe('AppDisclaimerGate')`, so that beforeEach does not run here. Both
  // stores get a no-op load, so no `it` inherits an earlier test's mock or
  // reaches the real projection read (which throws without a DB and fails
  // closed to status 'error', rendering the note). `seedAcceptances` (which sets
  // no load) then keeps this no-op.
  beforeEach(() => {
    useHouseholdStore.setState({
      household: null,
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    useAcceptancesStore.setState({
      acceptedVersions: {},
      status: 'ready',
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
  });

  it('empty cache: the note, byte-exact, inside the dialog, under the version line and above the body, with no box', () => {
    seedHousehold();
    seedErrored({});
    renderGate();
    const note = screen.getByTestId('disclosure-modal-orientation');
    expect(note.textContent).toBe(NOTE);
    expect(screen.getByRole('dialog').contains(note)).toBe(true);
    const body = screen.getByTestId('disclosure-modal-body');
    expect(body.contains(note)).toBe(false);
    expect(follows(screen.getByText(`Version ${DISCLOSURE_VERSIONS.app_wide}`), note)).toBe(true);
    expect(follows(note, body)).toBe(true);
    expect(boxOf()).toBeNull();
    expect(screen.queryByTestId('app-child')).not.toBeInTheDocument();
  });

  it('a cached EARLIER acceptance: the box AND the note, and the note sits above the box, never inside it', () => {
    seedHousehold();
    seedErrored({ app_wide: '1.4' });
    renderGate();
    const note = screen.getByTestId('disclosure-modal-orientation');
    const box = boxOf();
    expect(box).not.toBeNull();
    expect(box!.contains(note)).toBe(false);
    expect(follows(note, box!)).toBe(true);
    expect(note.textContent).toBe(NOTE);
  });

  it('a cached CURRENT acceptance (fail-closed by construction): the note, and no box', () => {
    seedHousehold();
    seedErrored({ app_wide: DISCLOSURE_VERSIONS.app_wide });
    renderGate();
    expect(screen.getByTestId('disclosure-modal-orientation').textContent).toBe(NOTE);
    expect(boxOf()).toBeNull();
  });

  it('the version-bump re-prompt (a completed load, stale acceptance) carries NO note: its box orients it', () => {
    seedHousehold();
    seedAcceptances({ app_wide: '1.4' });
    renderGate();
    expect(screen.getByText('What changed since you last accepted:')).toBeInTheDocument();
    expect(screen.queryByTestId('disclosure-modal-orientation')).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  // CR-D7-5 (D7 review): the note is part of the dialog's accessible
  // description on the fail-closed path (so it is announced on open), while
  // DialogDescription itself keeps its exact `Version x.y` text (e2e pins it)
  // and never contains the note.
  it('CR-D7-5: on the fail-closed path the accessible description is the version line plus the note, and the note sits outside DialogDescription', () => {
    seedHousehold();
    seedErrored({});
    renderGate();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleDescription(`Version ${DISCLOSURE_VERSIONS.app_wide} ${NOTE}`);
    const description = screen.getByText(`Version ${DISCLOSURE_VERSIONS.app_wide}`);
    expect(description.textContent).toBe(`Version ${DISCLOSURE_VERSIONS.app_wide}`);
    expect(description.contains(screen.getByTestId('disclosure-modal-orientation'))).toBe(false);
  });

  it('CR-D7-5: the version-bump re-prompt keeps the version line as its whole accessible description', () => {
    seedHousehold();
    seedAcceptances({ app_wide: '1.4' });
    renderGate();
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(`Version ${DISCLOSURE_VERSIONS.app_wide}`);
  });

  it('registry rule: every document past 1.0 ships its own diffFromPrevious (so the gate\'s deleted default strings stay unreachable and every re-prompt box has its copy)', () => {
    const bumped = Object.entries(DISCLOSURES).filter(([, d]) => d.version !== '1.0');
    expect(bumped.length).toBeGreaterThan(0);
    for (const [id, d] of bumped) {
      expect((d as { diffFromPrevious?: string }).diffFromPrevious, id).toBeTruthy();
    }
  });
});

describe('each screen of the disclaimer gate holds its content in one main area (v1.8.0 app-r8 B2)', () => {
  beforeEach(() => {
    useHouseholdStore.setState({
      household: makeHousehold(),
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    useAcceptancesStore.setState({
      acceptedVersions: {},
      status: 'ready',
      isLoading: false,
      error: null,
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
  });

  it('the version-bump re-prompt: its dialog sits inside the one main area', () => {
    seedAcceptances({ app_wide: '1.4' });
    renderGate();
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    expect(within(mains[0]).getByRole('dialog', { name: DISCLOSURES.app_wide.title })).toBeInTheDocument();
    expect(within(mains[0]).getByRole('button', { name: /accept and continue/i })).toBeInTheDocument();
  });

  it('the fail-closed re-prompt after a failed acceptances read: its dialog sits inside the one main area', () => {
    useAcceptancesStore.setState({
      acceptedVersions: {},
      status: 'error',
      isLoading: false,
      error: 'x',
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    renderGate();
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    const dialog = within(mains[0]).getByRole('dialog', { name: DISCLOSURES.app_wide.title });
    expect(within(dialog).getByTestId('disclosure-modal-orientation')).toBeInTheDocument();
  });

  it('the fail-closed screen after a failed household load: its heading, words and Reload sit inside the one main area', () => {
    useHouseholdStore.setState({
      household: null,
      isLoading: false,
      error: 'household projection read failed',
      load: vi.fn().mockResolvedValue(undefined),
    } as any);
    renderGate();
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    expect(within(mains[0]).getByRole('heading', { name: 'We couldn’t verify your settings' })).toBeInTheDocument();
    expect(within(mains[0]).getByText(/Your data is safe/)).toBeInTheDocument();
    expect(within(mains[0]).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('the first read of the acceptances: its Loading… line sits inside the one main area', () => {
    useAcceptancesStore.setState({
      acceptedVersions: {},
      status: 'loading',
      isLoading: true,
      error: null,
      load: vi.fn(() => new Promise<void>(() => {})),
    } as any);
    renderGate();
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    expect(within(mains[0]).getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByTestId('app-child')).toBeNull();
  });
});
