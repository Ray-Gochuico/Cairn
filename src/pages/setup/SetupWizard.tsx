import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { isExploreMode } from '@/lib/explore-mode';
import Step0Disclaimer from './Step0Disclaimer';
import SectionLayout from './SectionLayout';
import FlowShell from './flow/FlowShell';
import { loadSetupProgress, saveSetupProgress } from '@/lib/setup-progress';
import { DISCLOSURES } from '@/legal/disclosures';
import { useHouseholdStore } from '@/stores/household-store';
import { useAcceptancesStore } from '@/stores/disclosure-acceptances-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useLoadGate } from '@/lib/use-load-gate';
import PageLoadingSpinner from '@/components/layout/PageLoadingSpinner';
import { StoreErrorBanner } from '@/components/layout/StoreErrorBanner';
import type { SectionIndex } from './sections';
import { documentTitleFor } from '@/lib/route-titles';

/**
 * Setup wizard route handler. Gates the new SectionLayout behind the
 * app-wide disclaimer; pre-onboarded users with persons can deep-link
 * to a specific section via ?section= (e.g. Settings → Advanced opens
 * Section 4 for bulk import workflows).
 *
 * Disclaimer acceptance: recorded in disclosure_acceptances (the single
 * source of truth, MF-1) via Step0Disclaimer → useHouseholdStore.accept-
 * Disclaimer; read here through the acceptances projection, not a
 * household column. For users opening /setup?section=4 from Settings,
 * persons.length > 0 proves they've already onboarded once, so the
 * disclaimer is bypassed even if the accepted version differs
 * (cross-launch this is rare; AppDisclaimerGate handles re-acceptance
 * app-wide).
 */
export default function SetupWizard() {
  // W4 (D-S5/D-S7): while exploring, /setup and /welcome redirect home — this
  // closes every writer of real device-local setup state (dismissed/progress/
  // tailor) and keeps all reachable surfaces under the banner. Legal to
  // early-return before hooks: isExploreMode() is a boot constant, so the
  // hook order can never differ between renders of one mount.
  if (isExploreMode()) return <Navigate to="/" replace />;

  const [searchParams, setSearchParams] = useSearchParams();
  const household = useHouseholdStore((s) => s.household);
  const loadHousehold = useHouseholdStore((s) => s.load);
  const appWideAccepted = useAcceptancesStore((s) => s.acceptedVersions.app_wide ?? null);
  const loadAcceptances = useAcceptancesStore((s) => s.load);
  const persons = usePersonsStore((s) => s.persons);
  const loadPersons = usePersonsStore((s) => s.load);
  const personsLoading = usePersonsStore((s) => s.isLoading);
  const personsError = usePersonsStore((s) => s.error);
  const [stepZeroAccepted, setStepZeroAccepted] = useState(false);
  // W4 (D-S7): true while the Step-0 explore entry is in flight. Holds Step 0
  // mounted across the acceptance write so FlowShell (whose mount effect
  // writes the REAL setupWizard.progress.v2) never mounts on the way into
  // the sample profile. Released if the entry fails.
  const [exploreEntering, setExploreEntering] = useState(false);
  const [disclaimerHost, setDisclaimerHost] = useState<HTMLElement | null>(null);
  // Stored view preference; the initializer also runs the one-time v1→v2
  // progress migration if needed (harmless and idempotent).
  const [storedView, setStoredView] = useState<'worded' | 'form'>(() => loadSetupProgress().view);
  const switchView = (v: 'worded' | 'form') => {
    const p = loadSetupProgress();
    saveSetupProgress({ ...p, view: v }); // the toggle writes `view`; /setup honors it on mount
    setStoredView(v);
    // Smoke D2: ?section= always OPENS the form view — it must not pin it.
    // Toggling to guided questions drops the param, else the toggle is inert.
    if (v === 'worded' && searchParams.get('section') != null) {
      setSearchParams({}, { replace: true });
    }
  };

  // W10 M47: showDisclaimer/initialSection read persons.length — deciding
  // before the load resolves dropped ?section= and flashed the disclaimer at
  // returning users. Nothing renders until we KNOW whether a household exists.
  const gate = useLoadGate([personsLoading], [personsError], loadPersons);

  // Wave-4 a11y: /setup renders outside PageShell, so it sets its own tab
  // title (PageShell's route-title effect never runs here).
  useEffect(() => { document.title = documentTitleFor('/setup'); }, []);

  useEffect(() => {
    if (!household) void loadHousehold();
  }, [household, loadHousehold]);
  useEffect(() => {
    void loadAcceptances();
  }, [loadAcceptances]);

  if (!gate.settled) {
    return (
      <main>
        <PageLoadingSpinner />
      </main>
    );
  }

  const queryParamSection = (() => {
    const raw = searchParams.get('section');
    if (raw == null) return undefined;
    const n = Number(raw);
    if (![1, 2, 3, 4].includes(n)) return undefined;
    return n as SectionIndex;
  })();

  // Wave A item 3 (D-WA6): only the Settings "Revisit setup" link carries
  // this param. It matters ONLY when no record exists yet — an existing
  // record keeps its stored origin.
  const originIfNew = searchParams.get('origin') === 'revisit' ? ('revisit' as const) : ('first-run' as const);

  const personsExist = persons.length > 0;

  const disclaimerSatisfied =
    stepZeroAccepted ||
    appWideAccepted === DISCLOSURES.app_wide.version;

  // Existing-household users with a section= param bypass the disclaimer
  // — they've onboarded before and just want to reach a specific section.
  const showDisclaimer =
    exploreEntering ||
    (!disclaimerSatisfied && !(personsExist && queryParamSection !== undefined));

  if (showDisclaimer) {
    return (
      <main ref={setDisclaimerHost}>
        <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
        {disclaimerHost && (
          <Step0Disclaimer
            container={disclaimerHost}
            onComplete={() => setStepZeroAccepted(true)}
            onExploreEntering={setExploreEntering}
          />
        )}
      </main>
    );
  }

  // Section param only applies when there's an existing household; on a
  // truly fresh first-run we always start at Section 1.
  const initialSection =
    queryParamSection !== undefined && personsExist
      ? queryParamSection
      : undefined;

  // A valid ?section= ALWAYS opens the form view at that Section (spec View
  // persistence rule); it never rewrites the stored preference.
  const effectiveView = initialSection !== undefined ? 'form' : storedView;

  return (
    <main>
      <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
      {effectiveView === 'form' ? (
        <SectionLayout
          initialSection={initialSection}
          originIfNew={originIfNew}
          onSwitchView={() => switchView('worded')}
        />
      ) : (
        <FlowShell originIfNew={originIfNew} onSwitchView={() => switchView('form')} />
      )}
    </main>
  );
}
