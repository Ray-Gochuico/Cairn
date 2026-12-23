import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowDownUp } from 'lucide-react';
import { GitBranch } from 'lucide-react';
import { EmptyState } from '@/components/layout/EmptyState';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageContainer } from '@/components/layout/PageContainer';
import { StoreErrorBanner } from '@/components/layout/StoreErrorBanner';
import PageLoadingSpinner from '@/components/layout/PageLoadingSpinner';
import { useLoadGate } from '@/lib/use-load-gate';
import { FreshnessBadge } from '@/components/ui/freshness-badge';
import ChartToolbar from '@/components/whatif/ChartToolbar';
import FiCards from '@/components/whatif/FiCards';
import LeverBar, { type LeverKey } from '@/components/whatif/LeverBar';
import MilestoneStrip from '@/components/whatif/MilestoneStrip';
import ProjectionChart from '@/components/whatif/ProjectionChart';
import ScenariosPanel from '@/components/whatif/ScenariosPanel';
import ManageScenariosModal from '@/components/whatif/ManageScenariosModal';
import { useRealState } from '@/components/whatif/useRealState';
import { useScenariosStore } from '@/stores/scenarios-store';
import { useLoansStore } from '@/stores/loans-store';
import { useHoldingsStore } from '@/stores/holdings-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { useHouseholdStore } from '@/stores/household-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useTaxRulesStore } from '@/stores/tax-rules-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { useAssetValueSnapshotsStore } from '@/stores/asset-value-snapshots-store';
import { useContributionsStore } from '@/stores/contributions-store';
import { useCategoriesStore } from '@/stores/categories-store';
import { useRoadmapOverridesStore } from '@/stores/roadmap-overrides-store';
import { useTickersStore } from '@/stores/tickers-store';
import { useDependentsStore } from '@/stores/dependents-store';
import { useHousingPaymentsStore } from '@/stores/housing-payments-store';
import { useInterviewAnswersStore } from '@/stores/interview-answers-store';
import { useInterview } from '@/domain/interview/context';
import { anyInterviewAsk } from '@/domain/interview/census';
import { useRoadmap } from '@/domain/roadmap/context';
import { evaluate } from '@/domain/roadmap/evaluate';
import { anyDecisionPrompt } from '@/components/roadmap/DecisionPrompt';
import CompareScenariosCard from '@/components/whatif/CompareScenariosCard';
import ModelGapsCard from '@/components/whatif/ModelGapsCard';
import {
  resolveComparePair,
  resolveDeflatorSourceLabel,
  type ComparePairSelection,
} from '@/lib/whatif/plan-review';
import { useWhatIfBasisView, type RegisteredFigure } from '@/lib/calculators/basis-view';
import type { ModelGapsInput } from '@/lib/model-gaps';
import {
  detectMilestones,
  effectiveSwr,
  effectiveBaselineInflation,
  totalInvestments,
  type Milestones,
  type MonthlyState,
} from '@/lib/scenarios';
import { projectionSpending } from '@/lib/scenarios/milestones';
import { localTodayISO } from '@/lib/dates';
import { FiPillsPosition, ProjectionDetailLevel } from '@/types/enums';

export default function WhatIf() {
  const location = useLocation();
  const navigate = useNavigate();
  // Wave C (C11): the just-sent scenario, highlighted calmly on arrival.
  // A-11(3) (v1.7.1): the id rides history.state, and history.state SURVIVES
  // a hard reload in the WebView (C1 smoke — the earlier "a reload clears
  // it" premise was wrong: the ring and the centered scroll re-fired). So the
  // page consumes the arrival ONCE: the id is latched into page state on the
  // first render, then the history entry's state is replaced with null (same
  // URL, replace — Back never lands on a state-carrying entry, and the
  // pathname-keyed route focus in PageShell does not move). A reload reads
  // nothing. The latch keeps the ring, the compare-pair seed and the FI-pills
  // remount below exactly as before for the rest of this visit.
  const [createdScenarioId] = useState<number | null>(
    () => (location.state as { createdScenarioId?: number } | null)?.createdScenarioId ?? null,
  );
  useEffect(() => {
    if ((location.state as { createdScenarioId?: number } | null)?.createdScenarioId == null) return;
    navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      { replace: true, state: null },
    );
  }, [location, navigate]);
  // Review MINOR 2: the arrival is consumed ONCE per visit, here — the page
  // owns the navigation state the id arrived on. ScenariosPanel's scroll was
  // keyed on its own mount, and the pills-position toggle below swaps the
  // FI-cards row and the projection Card in fragment order, which re-parents
  // the Card and REMOUNTS the panel: the ringed row was then centered again
  // after a click that had nothing to do with the arrival. The latch is the
  // CalculatorsLayout.tsx:344 consumedInitialHash shape, and it holds a
  // boolean, not the id: a NEW arrival always comes from ScenarioBar.tsx:333
  // navigating to /what-if from another route, which mounts a fresh page and
  // a fresh latch, so keying on the id would be a clause that never fires.
  // The RING is not consumed — it stays on the row for the whole visit.
  const arrivalScrolledRef = useRef(false);
  const onArrivalScrolled = useCallback(() => { arrivalScrolledRef.current = true; }, []);
  const scenarios          = useScenariosStore((s) => s.scenarios);
  const load               = useScenariosStore((s) => s.load);
  const projectedScenarios = useScenariosStore((s) => s.projectedScenarios);
  const horizonMonths      = useScenariosStore((s) => s.horizonMonths);

  const loadLoans          = useLoansStore((s) => s.load);
  const loadHoldings       = useHoldingsStore((s) => s.load);
  const loadAccounts       = useAccountsStore((s) => s.load);
  const loadSnapshots      = useSnapshotsStore((s) => s.load);
  const loadTransactions   = useTransactionsStore((s) => s.load);
  const loadPersons        = usePersonsStore((s) => s.load);
  const loadTaxYears       = useTaxRulesStore((s) => s.loadAvailableYears);
  const loadProperties     = usePropertiesStore((s) => s.load);
  const loadVehicles       = useVehiclesStore((s) => s.load);
  const loadAssetSnapshots = useAssetValueSnapshotsStore((s) => s.load);
  // W3: three added page-owned loads. useRoadmap() composes 10 stores; this
  // page loaded six, dependents loads below, and these are the missing three
  // (constraint 8 — hydration is PAGE-owned and joined into the LATCHED gate
  // below, never fired from a descendant).
  const loadContributions  = useContributionsStore((s) => s.load);
  const loadCategories     = useCategoriesStore((s) => s.load);
  const loadRoadmapOverrides = useRoadmapOverridesStore((s) => s.load);
  // R4 (D-R4-9): useInterview() = useRoadmap()'s 10 stores + 8. This page
  // already loads and gates 13; the four missing interview slices — tickers,
  // dependents, housing payments, interview answers — plus settings (read
  // today without a page-owned load) join the same latched gate. Measured
  // cost: 13 → 18 gated stores, all small tables, deduped loads.
  const loadTickers          = useTickersStore((s) => s.load);
  const loadDependents       = useDependentsStore((s) => s.load);
  const loadHousingPayments  = useHousingPaymentsStore((s) => s.load);
  const loadInterviewAnswers = useInterviewAnswersStore((s) => s.load);
  const loadSettings         = useSettingsStore((s) => s.load);

  const household          = useHouseholdStore((s) => s.household);
  const persons            = usePersonsStore((s) => s.persons);
  const accounts           = useAccountsStore((s) => s.accounts);
  // W3 card inputs (loans names the extra-payment levers; snapshots +
  // contributions feed the model-gaps provenance rows).
  const loans              = useLoansStore((s) => s.loans);
  const snapshots          = useSnapshotsStore((s) => s.snapshots);
  const contributions      = useContributionsStore((s) => s.contributions);

  // Household-default position for the FI / Coast FI pill row, with a
  // session-only inline override (chevron next to the row). Selecting a
  // primitive keeps unrelated Settings writes from re-rendering WhatIf.
  const defaultPillsPosition = useSettingsStore(
    (s) => s.settings?.defaultFiPillsPosition ?? FiPillsPosition.ABOVE,
  );
  const [pillsPositionOverride, setPillsPositionOverride] =
    useState<FiPillsPosition | null>(null);
  const pillsPosition = pillsPositionOverride ?? defaultPillsPosition;
  const togglePillsPosition = useCallback(() => {
    setPillsPositionOverride((prev) => {
      const current = prev ?? defaultPillsPosition;
      return current === FiPillsPosition.ABOVE
        ? FiPillsPosition.BELOW
        : FiPillsPosition.ABOVE;
    });
  }, [defaultPillsPosition]);

  // Projection detail level — household-default with session-only override.
  // Reading the primitive directly avoids re-render churn on unrelated
  // settings writes.
  const defaultDetailLevel = useSettingsStore(
    (s) => s.settings?.defaultProjectionDetailLevel ?? ProjectionDetailLevel.TAX_BUCKET,
  );
  const [detailLevel, setDetailLevel] =
    useState<ProjectionDetailLevel>(defaultDetailLevel);

  const [manageOpen, setManageOpen] = useState(false);

  // W10 M34: "Edit Levers" was a shipped no-op stub. The LeverBar always
  // edits the ACTIVE scenario, so editing scenario X = activate X, then put
  // focus on the bar (rAF: after the activation re-render commits).
  // C2: the gaps card's "Open Expenses →" also opens the lever's dialog —
  // AFTER activation, so it edits the named scenario. The request is keyed on
  // a counter nonce (never a clock) so the same lever can be asked for twice.
  // C2 review (MINOR 3): the bar reports each request it honored and the page
  // clears it, so a REMOUNTED bar (the setup branch while a store reloads)
  // never replays one — a stale report never clears a newer request.
  const leverNonceRef = useRef(0);
  const [leverRequest, setLeverRequest] = useState<{ lever: LeverKey; nonce: number } | null>(null);
  const onLeverRequestConsumed = useCallback((nonce: number) => {
    setLeverRequest((cur) => (cur?.nonce === nonce ? null : cur));
  }, []);
  const openLeversFor = useCallback((scenarioId: number, lever?: LeverKey) => {
    void useScenariosStore
      .getState()
      .setActive(scenarioId)
      .then(() => {
        requestAnimationFrame(() => {
          const bar = document.getElementById('whatif-lever-bar');
          bar?.scrollIntoView({ block: 'nearest' });
          bar?.focus();
          if (lever) setLeverRequest({ lever, nonce: ++leverNonceRef.current });
        });
      });
  }, []);

  // Subscribe to the full settings object for the inflation display path
  // (consumed below to resolve `displayInflation`). MUST be declared above
  // the `if (!real)` early return — otherwise the hook count differs
  // between the loading and loaded renders and React 19 trips
  // "Rendered more hooks than during the previous render".
  const settingsForDisplay = useSettingsStore((s) => s.settings) ?? null;

  // Resolve the "headline" inflation rate used for the nominal → real
  // display conversion. Task #15 (v1) chooses the simple baseline-rate
  // approach over computing per-year deflators — see
  // effectiveBaselineInflation() for the precedence chain. The active
  // scenario wins; otherwise we fall back to household / settings.
  // TODO(task15/v2): if the active scenario has per-year inflation
  // overrides, the display path could compute per-year deflators in
  // toReal() for a more accurate real-dollar view. Picked (a) baseline
  // for v1 per spec §6.
  const activeScenario =
    scenarios.find((s) => s.isActive) ?? scenarios.find((s) => s.isBaseline) ?? null;
  const displayInflation = effectiveBaselineInflation(
    activeScenario,
    household ?? null,
    settingsForDisplay,
  );
  // W3 CR-Y3: the deflator clause names WHERE that rate came from, branch for
  // branch with the resolver above (D-W3-P9).
  const deflatorSourceLabel = resolveDeflatorSourceLabel(
    activeScenario,
    household ?? null,
    settingsForDisplay,
  );
  // (RM-1 / W5.1 P3: these are pure expressions and they feed the basis
  // boundary's hook below, so they MUST sit above every early return.)

  const reload = useCallback(() => {
    load();
    loadLoans();
    loadHoldings();
    loadAccounts();
    loadSnapshots();
    loadTransactions();
    loadPersons();
    loadTaxYears();
    loadProperties();
    loadVehicles();
    loadAssetSnapshots();
    loadContributions();
    loadCategories();
    loadRoadmapOverrides();
    loadTickers();
    loadDependents();
    loadHousingPayments();
    loadInterviewAnswers();
    loadSettings();
  }, [load, loadLoans, loadHoldings, loadAccounts, loadSnapshots, loadTransactions, loadPersons, loadTaxYears, loadProperties, loadVehicles, loadAssetSnapshots, loadContributions, loadCategories, loadRoadmapOverrides, loadTickers, loadDependents, loadHousingPayments, loadInterviewAnswers, loadSettings]);

  // W10 M33: the ~11-store cold load used to flash "Set up your household…"
  // and the projection-empty CTA before any store resolved. Gate on the
  // factory stores the page consumes (tax-rules is a parameterized
  // non-factory store — excluded; loadTaxYears still fires in reload()).
  const gate = useLoadGate(
    [
      useScenariosStore((s) => s.isLoading),
      useLoansStore((s) => s.isLoading),
      useHoldingsStore((s) => s.isLoading),
      useAccountsStore((s) => s.isLoading),
      useSnapshotsStore((s) => s.isLoading),
      useTransactionsStore((s) => s.isLoading),
      usePersonsStore((s) => s.isLoading),
      usePropertiesStore((s) => s.isLoading),
      useVehiclesStore((s) => s.isLoading),
      useAssetValueSnapshotsStore((s) => s.isLoading),
      useContributionsStore((s) => s.isLoading),
      useCategoriesStore((s) => s.isLoading),
      useRoadmapOverridesStore((s) => s.isLoading),
      useTickersStore((s) => s.isLoading),
      useDependentsStore((s) => s.isLoading),
      useHousingPaymentsStore((s) => s.isLoading),
      useInterviewAnswersStore((s) => s.isLoading),
      useSettingsStore((s) => s.isLoading),
    ],
    [
      useScenariosStore((s) => s.error),
      useLoansStore((s) => s.error),
      useHoldingsStore((s) => s.error),
      useAccountsStore((s) => s.error),
      useSnapshotsStore((s) => s.error),
      useTransactionsStore((s) => s.error),
      usePersonsStore((s) => s.error),
      usePropertiesStore((s) => s.error),
      useVehiclesStore((s) => s.error),
      useAssetValueSnapshotsStore((s) => s.error),
      useContributionsStore((s) => s.error),
      useCategoriesStore((s) => s.error),
      useRoadmapOverridesStore((s) => s.error),
      useTickersStore((s) => s.error),
      useDependentsStore((s) => s.error),
      useHousingPaymentsStore((s) => s.error),
      useInterviewAnswersStore((s) => s.error),
      useSettingsStore((s) => s.error),
    ],
    reload,
  );

  const real = useRealState();

  const { projections, milestones } = useMemo(() => {
    if (!real) {
      return {
        projections: new Map<number, MonthlyState[]>(),
        milestones: new Map<number, Milestones>(),
      };
    }
    const projs = projectedScenarios(real);
    const ms = new Map<number, Milestones>();
    for (const [id, states] of projs) {
      const scenario = scenarios.find((s) => s.id === id) ?? null;
      const params = {
        withdrawalRate: effectiveSwr(scenario, household),
        // Round-3 M2: zero baseline → no FI milestone (chips render "FI —").
        // C2: a month whose AUTHORED spending is $0 (rent alone) is gated per
        // month inside detectMilestones, off the engine's own stamp on
        // `states` — the page resolves no expense figure of its own.
        monthlyExpenseBaseline: household?.monthlyExpenseBaseline,
      };
      ms.set(id, detectMilestones(states, params));
    }
    return { projections: projs, milestones: ms };
  }, [real, scenarios, projectedScenarios, horizonMonths, household]);

  // W5.1 (D-W51-1): the page's ONLY basis reader — ONE bundle carries the
  // already-based chart map, the branded milestones, the scoreboard strings
  // and the caption. RM-1: above every early return.
  const basisView = useWhatIfBasisView({
    projections,
    milestones,
    inflation: displayInflation,
    startISO: real?.startISO ?? null,
  });

  // Empty-state guard: if there are no projection rows (no visible
  // scenarios, no accounts with holdings, or persons.length === 0 so
  // payroll can't drive contributions), Recharts emits 32+ console
  // warnings about width(-1)/height(-1) and the chart paints an empty
  // $0 / $1 / $2 / $3 frame that looks broken on first open. Mirror
  // the empty-state card pattern from Investments.tsx so users see a
  // clear "set things up" CTA instead of a misleading zero chart.
  // (Wave-3 UX W3-3 + Wave-1 #9.)
  //
  // W7-UX MF-1: pre-fix this guard only checked `states.length > 0`.
  // That's true even when a seeded baseline scenario produces an array
  // of `MonthlyState` rows where every monetary field is 0 (no holdings,
  // no persons fully wired). Recharts then auto-domains the y-axis from
  // those sentinel zeros and paints $0/$1/$2/$3/$4 raw-dollar ticks,
  // which looks broken. Now we also require at least one state with a
  // non-zero balance signal (cash, netWorth, or any investment account)
  // so the chart only renders when there's something meaningful to plot.
  //
  // RM-1: This useMemo MUST live above the `if (!real)` early return
  // (and any other early returns) so React's hook-order invariant
  // holds across renders. Commit 31e9f09 fixed the same pattern for
  // settingsForDisplay; commit 1747c01 then reintroduced it when this
  // memo was added — Wave-7 review RM-1 caught the regression.
  const hasProjectionData = useMemo(() => {
    if (projections.size === 0) return false;
    for (const states of projections.values()) {
      if (states.length === 0) continue;
      for (const s of states) {
        if (s.cash > 0 || s.netWorth > 0 || totalInvestments(s) > 0) {
          return true;
        }
      }
    }
    return false;
  }, [projections]);

  // ── W3 ────────────────────────────────────────────────────────────────
  // RM-1: every hook below MUST stay above the early returns.

  const loanNames = useMemo(
    () =>
      Object.fromEntries(loans.map((l) => [l.id, l.name] as const)) as Record<number, string>,
    [loans],
  );
  // The libs never read a clock (D-W3-9); the page injects the date — and it
  // is the LOCAL calendar day, the same one useLocalToday feeds /monthly, the
  // sidebar dot and Dashboard. ONE clock per page (review MINOR 12; the T2
  // UTC lesson): toISOString().slice(0,10) is the UTC day, which flips hours
  // early west of UTC and would let G3 disagree with every sibling surface.
  const todayIso = useMemo(() => localTodayISO(), []);

  // D-W3-3/P3: the compare pair is a LENS — session-only, never persisted,
  // never writes visible/isActive. Hoisted here because ModelGaps' G10 names
  // the same pair the picker shows.
  const [pairSel, setPairSel] = useState<ComparePairSelection>({ aId: null, bId: null });
  const comparePair = useMemo(
    () => resolveComparePair(scenarios, pairSel, createdScenarioId),
    [scenarios, pairSel, createdScenarioId],
  );
  const onSelectA = useCallback((id: number) => setPairSel((p) => ({ ...p, aId: id })), []);
  const onSelectB = useCallback((id: number) => setPairSel((p) => ({ ...p, bId: id })), []);

  // G9 (D-W3-P2): the roadmap rule engine, evaluated here. useRoadmap
  // composes state only (no .load() — boot-loop constraint 8).
  //
  // ONE PLACE PER THING (smoke D2, 2026-09-02): the predicate is the ROADMAP's
  // own — `hasDecisionPrompt`, the exact test NodeRow uses to render a
  // DecisionPrompt. The Dashboard-style `status === 'unanswered'` scan this
  // replaces was BROADER than what /roadmap offers to answer (s2_small_ef and
  // s1_employer_match report 'unanswered' with a CTA to another page and no
  // prompt), so the row claimed questions that weren't there and its
  // "Open Roadmap →" CTA landed on a page with nothing to answer.
  //
  // R4 (D-R4-9, ruling 6): interview ASKS join the census. D-W3-P2 declined
  // this over "~18-store hydration for one boolean"; the marginal cost is four
  // small slices (above), and the frozen G9 sentence was authored for exactly
  // these questions — the asks ARE on /roadmap and the CTA lands where
  // something is answerable. The census is pure and short-circuits; it is
  // consulted only when no roadmap prompt already answers the question.
  const roadmapCtx = useRoadmap();
  const interviewCtx = useInterview();
  const roadmapHasUnanswered = useMemo(() => {
    if (!roadmapCtx) return false;
    if (anyDecisionPrompt(evaluate(roadmapCtx).values())) return true;
    return interviewCtx != null && anyInterviewAsk(interviewCtx);
  }, [roadmapCtx, interviewCtx]);

  // G2's consequence ("the portfolio starts at $0 in these projections") is
  // only true when the ENGINE seed is zero. state-snapshot.ts seeds 529s and
  // falls back to holdings for accounts without a snapshot, neither of which
  // the FI-eligible provenance scan sees (review MINOR 1/14) — so positive
  // evidence from the compared lines' month 0 suppresses the row.
  const engineStartsAtZero = useMemo(() => {
    for (const s of [comparePair.a, comparePair.b]) {
      if (s?.id == null) continue;
      const first = projections.get(s.id)?.[0];
      if (first && totalInvestments(first) + first.cash !== 0) return false;
    }
    return true;
  }, [comparePair, projections]);

  const gapsInput: ModelGapsInput = useMemo(() => ({
    household: household ?? null,
    settings: settingsForDisplay,
    persons,
    accounts,
    snapshots,
    contributions,
    roadmapHasUnanswered,
    engineStartsAtZero,
    sides: [comparePair.a, comparePair.b]
      .filter((s): s is NonNullable<typeof s> => s != null)
      .map((s) => ({ name: s.name, payload: s.leverPayload })),
    // C2 (G11): visible scenarios in the strip's order, each with two facts
    // read off its OWN projection — the engine's per-month authored stamp,
    // the FI gate's own predicate — so the row and the strip's "FI —" never
    // disagree. A scenario without a projection makes no claim. Empty
    // without `real` (the page's setup state renders no card).
    scenarioSpending: real
      ? scenarios.flatMap((s) => {
          const states = s.visible && s.id != null ? projections.get(s.id) : undefined;
          return states ? [{ scenarioId: s.id as number, name: s.name, ...projectionSpending(states) }] : [];
        })
      : [],
    todayIso,
  }), [household, settingsForDisplay, persons, accounts, snapshots, contributions, roadmapHasUnanswered, engineStartsAtZero, comparePair, real, scenarios, projections, todayIso]);

  // IMPORTANT: All useMemo / useState / useEffect declarations MUST be
  // above this early return. Hooks must always run in the same order
  // regardless of guard outcome. See commit 31e9f09 + Wave-7 RM-1.

  // W10 M33: never show setup/empty copy while the cold load is in flight.
  if (!gate.settled) {
    return (
      <PageContainer width="full" className="space-y-4 min-w-0">
        <PageLoadingSpinner />
      </PageContainer>
    );
  }

  if (!real) {
    return (
      <PageContainer width="full">
        <h1 className="text-2xl font-semibold mb-2">What-If</h1>
        <p className="text-muted-foreground">
          Set up your household and at least one account to start projecting scenarios.
        </p>
      </PageContainer>
    );
  }

  const fiCardsRow =
    household && persons.length > 0 ? (
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <FiCards
            scenarios={scenarios}
            projections={projections}
            household={household}
            persons={persons}
            inflation={displayInflation}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={togglePillsPosition}
          aria-label={
            pillsPosition === FiPillsPosition.ABOVE
              ? 'Move pills below charts'
              : 'Move pills above charts'
          }
          title={
            pillsPosition === FiPillsPosition.ABOVE
              ? 'Move pills below charts'
              : 'Move pills above charts'
          }
          className="h-6 w-6 mt-1 shrink-0"
        >
          <ArrowDownUp className="h-3 w-3" />
        </Button>
      </div>
    ) : null;

  const projectionChart = (
    <Card className="min-w-0" data-testid="whatif-projection-chart-wrap">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-4">
          <CardTitle className="text-base">Net worth & total debt projection</CardTitle>
          <ScenariosPanel
            milestones={milestones}
            onOpenManage={() => setManageOpen(true)}
            onEditLevers={openLeversFor}
            highlightId={createdScenarioId}
            scrollOnArrival={!arrivalScrolledRef.current}
            onArrivalScrolled={onArrivalScrolled}
          />
        </div>
      </CardHeader>
      <CardContent>
        {hasProjectionData ? (
          <ProjectionChart
            scenarios={scenarios}
            displayProjections={basisView.displayProjections}
            basisCaption={basisView.chartCaption}
            milestones={milestones}
            detailLevel={detailLevel}
            accounts={accounts}
          />
        ) : (
          <div data-testid="whatif-projection-empty">
            <EmptyState
              bare
              icon={GitBranch}
              title="Add a person and at least one account to see your projection."
            >
              <div className="flex flex-wrap justify-center gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link to="/inputs/persons">Set up persons</Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <Link to="/investments?manage=accounts">Set up accounts</Link>
                </Button>
              </div>
            </EmptyState>
          </div>
        )}
      </CardContent>
    </Card>
  );

  return (
    <PageContainer width="full" className="space-y-4 min-w-0" data-testid="whatif-page-wrap">
      {/* W10 M33: WhatIf previously surfaced no store errors at all. */}
      <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-2xl font-semibold">What-If</h1>
          <FreshnessBadge size="sm" />
        </div>
        <ChartToolbar
          detailLevel={detailLevel}
          onDetailLevelChange={setDetailLevel}
        />
      </div>

      <LeverBar openRequest={leverRequest} onOpenRequestConsumed={onLeverRequestConsumed} />

      {pillsPosition === FiPillsPosition.ABOVE ? (
        <>
          {fiCardsRow}
          {projectionChart}
        </>
      ) : (
        <>
          {projectionChart}
          {fiCardsRow}
        </>
      )}

      <MilestoneStrip scenarios={scenarios} milestones={milestones} />

      {/* W3 (D-W3-1): Compare scenarios + What the model doesn't know yet.
          Household-scoped like the whole page (D-W3-14; /what-if is on the
          ViewFilter hide list). The chart above is byte-untouched. */}
      {hasProjectionData && (
        <>
          <CompareScenariosCard
            scenarios={scenarios}
            projections={projections}
            displayMilestones={basisView.displayMilestones}
            household={household ?? null}
            engineContext={{
              inflation: real.defaults?.inflation,
              defaultDrawdownTaxRate: real.defaults?.defaultDrawdownTaxRate,
              // C1: the cash-rate + retirement-age mirrors read the ENGINE's
              // own inputs (engine.ts:158-173 / :517) — the same RealState the
              // projections above were run from, never the stores' slices.
              defaultCashApy: real.defaults?.defaultCashApy,
              cashAccountsWithBalances: real.cashAccountsWithBalances ?? [],
              persons: real.persons,
            }}
            basis={basisView.basis}
            horizonMonths={horizonMonths}
            displayInflation={displayInflation}
            deflatorSourceLabel={deflatorSourceLabel}
            loanNames={loanNames}
            pair={comparePair}
            onSelectA={onSelectA}
            onSelectB={onSelectB}
          />
          <ModelGapsCard input={gapsInput} onOpenLever={openLeversFor} />
        </>
      )}

      {/*
        Page-level projection footnote — surfaces the modeling
        omissions specific to long-horizon What-If projections.
        See W7-Legal R-LWI-4. Full disclosures live in
        Settings → Disclosures.
      */}
      <footer
        className="text-xs text-muted-foreground space-y-1 pt-2 border-t border-border/50"
        data-testid="whatif-projection-footnote"
      >
        <div className="font-medium text-foreground/80">
          What this projection doesn&rsquo;t model:
        </div>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <span className="font-medium">Sequence-of-returns risk</span> —
            the engine compounds returns deterministically. Real-world
            retirement outcomes can differ significantly under poor
            early-retirement market years.{' '}
            <Link
              to="/calculators/backtest"
              className="text-primary underline underline-offset-4 hover:text-primary/80"
            >
              Explore with Historical Backtest →
            </Link>
            {' '}(the backtest runs before withdrawal tax — What-If changes the plan;
            Backtest stress-tests it against history)
          </li>
          <li>
            <span className="font-medium">
              Medicare premiums + IRMAA surcharges
            </span>{' '}
            — retirement-year tax projections omit Medicare-related costs
            that can add $2k&ndash;$8k/yr per person at higher MAGI tiers.
          </li>
          <li>
            <span className="font-medium">
              Roth-conversion ladder timing
            </span>{' '}
            — the 5-year seasoning rule on converted amounts is not
            enforced; early withdrawals from converted balances may
            trigger penalties not reflected here.
          </li>
          <li>
            <span className="font-medium">Roth withdrawals modeled as tax-free</span>{' '}
            — assumes qualified distributions (age 59½ + the 5-year rule).
            Non-qualified Roth withdrawals can incur tax + penalty not
            reflected here.
          </li>
          <li>
            <span className="font-medium">Property &amp; vehicle appreciation</span>{' '}
            — projections count your current property and vehicle values but
            hold them flat for the whole horizon; net worth grows from those
            assets only through loan paydown. Appreciation and depreciation
            are not modeled.
          </li>
        </ul>
        {/* Wave A C22: the person-view filter is hidden on this page (D3) —
            this sentence is the honest declaration of why. */}
        <div className="pt-1">
          Projections always model your whole household &mdash; income, expenses,
          and accounts for both people.
        </div>
        <div className="pt-1">
          See Settings &rarr; Disclosures for full model assumptions.
        </div>
      </footer>

      {manageOpen && (
        <ManageScenariosModal
          milestones={milestones}
          onClose={() => setManageOpen(false)}
          onEditLevers={openLeversFor}
          netWorth30yFmt={basisView.netWorth30yFmt}
          basisSuffix={basisView.suffix}
        />
      )}
    </PageContainer>
  );
}

/** W5.1 test-only registration: the page's own literal $ prose (inventory #18). */
export const WHATIF_PAGE_BASIS_FIGURES: RegisteredFigure[] = [
  { testId: 'whatif-projection-footnote', cls: 'invariant' },
  // C2 (G11): "{name}'s expense base is $0 — …" — a $0 fact, the same in
  // either basis (ModelGapsCard stamps the row text with this testid).
  { testId: 'whatif-model-gap-expense-base', cls: 'invariant' },
  // A-13 (G2): "No account snapshots yet — the portfolio starts at $0 in these
  // projections." — a year-0 $0 fact (B1 inventory row 17), invariant. Renders
  // only on a zero engine seed: the page sweep has a zero-seed state for it.
  { testId: 'whatif-model-gap-portfolio-zero', cls: 'invariant' },
];
