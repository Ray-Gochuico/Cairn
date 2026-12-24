import { useMemo } from 'react';
import { useHouseholdStore } from '@/stores/household-store';
import { CalculatorCard, EmptyMeaning, RailReset } from './CalculatorCard';
import { calculate401kWithdrawalTax } from '@/lib/tax';
import { cityStandardDeduction } from '@/lib/city-standard-deduction';
import { useHouseholdTaxContext } from '@/lib/calculators/use-household-tax-context';
import { useCalculatorState } from '@/lib/calculator-state';
import { NumberField } from '@/components/calculators/NumberField';
import { NotModeledDisclosure } from '@/components/calculators/NotModeledDisclosure';
import { EarnerSelect } from '@/components/calculators/EarnerSelect';
import { useSelectedEarner } from '@/lib/calculators/use-selected-earner';
import { useCalcScope } from '@/lib/calculators/use-calc-scope';
import { ResultRow } from '@/components/calculators/ResultRow';
import { StatTile } from '@/components/calculators/StatTile';
import { formatCurrency, formatPercent } from '@/lib/format';
import { TermTooltip } from '@/components/ui/glossary-tooltip';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { InlineLink } from '@/components/calculators/InlineLink';
import { currentAge, localTodayISO } from '@/lib/dates';

function startingAge(dob: string): number {
  const age = currentAge(dob);
  if (age !== 59) return age;
  const [y, m, d] = dob.split('-').map(Number);
  const half = new Date(Date.UTC(y + 59, m + 5, 1));
  half.setUTCDate(Math.min(d, new Date(Date.UTC(half.getUTCFullYear(), half.getUTCMonth() + 1, 0)).getUTCDate()));
  return localTodayISO() >= half.toISOString().slice(0, 10) ? 59.5 : age;
}

interface Retirement401kWithdrawalCardProps {
  cardId?: string;
}

export function Retirement401kWithdrawalCard({
  cardId,
}: Retirement401kWithdrawalCardProps = {}) {
  const { household } = useHouseholdStore();
  // Shared W-2 tax scaffolding (resolved year + jurisdiction lookups + the
  // one-time loadAvailableYears bootstrap). Replaces the card's former
  // hand-rolled seededYears/getCurrentTaxYear/loadAvailableYears effect + local
  // lookup — same resolution logic, single source of truth.
  const { lookup, resolvedYear, federal, state, city, persons } = useHouseholdTaxContext();
  // D7 (Wave 18): `persons` above are the context's EFFECTIVE persons — the
  // bar's salary override moves the selected earner's W-2 prefill.

  // ── Real-data defaults (memoized from the stores) ──────────────────────────
  // Wave 18 A5: a withdrawal belongs to ONE account owner — W-2 and age
  // prefill from the SELECTED earner (EarnerSelect below), not a household
  // salary sum (summing both salaries as "your W-2 in retirement" was the
  // wrong-person class Wave 15 fixed elsewhere). Switching earners re-derives
  // these DEFAULTS through useCalculatorState — explicit user overrides still
  // win, and Reset returns to the selected earner's figures.
  const personIds = useMemo(
    () => persons.map((p) => p.id).filter((id): id is number => id != null),
    [persons],
  );
  const scope = useCalcScope();
  const [earnerId, setEarnerId] = useSelectedEarner(
    cardId ?? 'retirement-401k-withdrawal',
    // Wave B (D-B9): page scope wins the default; overrides still win via the
    // stored pick, and Reset returns to the scoped earner (the W18 A5 path).
    scope.personId ?? persons[0]?.id ?? null,
    personIds,
  );
  const earner = persons.find((p) => p.id === earnerId) ?? persons[0] ?? null;
  const defaults = useMemo(() => {
    const defaultW2 = earner?.annualSalaryPretax ?? 0;
    // Whole years on the LOCAL calendar day (v1.7.0 R4 review; the removed
    // helper read the UTC day, a day off around a birthday), or 59.5 from the
    // half birthday until 60.
    const defaultAge = earner?.dateOfBirth
      ? startingAge(earner.dateOfBirth)
      : 67;
    return {
      withdrawalAmount: 0,
      annualW2Income: defaultW2,
      capGains: 0,
      // Wave-5 NEW-W5-2: existing investment income (interest + non-qualified
      // dividends + passive rental) feeds the NIIT delta computation. The
      // 401k withdrawal itself isn't NII (IRC §1411(c)(5)) but the resulting
      // MAGI bump can newly trigger NIIT on this OTHER investment income.
      otherInvestmentIncome: 0,
      ageAtWithdrawal: defaultAge,
      planType: 'TRADITIONAL' as 'TRADITIONAL' | 'ROTH',
    };
  }, [earner]);

  const { values, setValue, reset, isOverridden, overriddenKeys } = useCalculatorState(
    cardId ?? 'retirement-401k-withdrawal',
    defaults,
  );

  const {
    withdrawalAmount,
    annualW2Income,
    capGains,
    otherInvestmentIncome,
    ageAtWithdrawal,
    planType,
  } = values;

  const breakdown = useMemo(() => {
    if (!household || !federal || !state) return null;
    // LTCG schedule lookup (post-0032). When seeded, capGains are taxed
    // at the LTCG schedule instead of ordinary brackets. Falls through to
    // legacy behavior (ordinary brackets) for older tax years.
    const ltcg = lookup('FEDERAL_LTCG', 'US', household.filingStatus);

    return calculate401kWithdrawalTax({
      withdrawalAmount,
      annualW2Income,
      annualCapitalGains: capGains,
      ageAtWithdrawal,
      filingStatus: household.filingStatus,
      federalBrackets: federal.brackets,
      stateBrackets: state.brackets,
      cityBrackets: city?.brackets ?? null,
      // R3 wiring-sweep: per-jurisdiction SD. The retired person's W-2
      // income flowing through state tax now correctly uses the state's
      // own SD instead of the federal SD.
      federalStandardDeduction: {
        federal: federal.standardDeduction,
        state: state.standardDeduction,
        city: cityStandardDeduction(city, state),
      },
      taxYear: resolvedYear ?? new Date().getFullYear(),
      ltcgBrackets: ltcg?.brackets,
      existingInvestmentIncome: otherInvestmentIncome,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    household,
    federal,
    state,
    city,
    resolvedYear,
    withdrawalAmount,
    annualW2Income,
    capGains,
    otherInvestmentIncome,
    ageAtWithdrawal,
  ]);

  const earlyPenaltyApplies = ageAtWithdrawal < 59.5;

  // Wave 17: assumption inputs live in the open card's rail — RailReset
  // pinned first, per-field blaze dots from overriddenKeys. The plan-type
  // radio is an override too (setValue), so it stays in the rail proper.
  const rail = (
    <>
      {isOverridden && <RailReset onClick={reset} />}
      {/* Wave 18 A5: whose withdrawal — renders nothing for single-person
          households (EarnerSelect's <2 rule). */}
      <EarnerSelect
        persons={persons}
        selectedId={earner?.id ?? null}
        onChange={setEarnerId}
        label="Whose withdrawal"
      />
      <NumberField
        id="withdrawal-amount"
        label="Withdrawal amount"
        value={withdrawalAmount}
        onChange={(v) => setValue('withdrawalAmount', v ?? 0)}
        step="500"
        min={0}
        edited={overriddenKeys.has('withdrawalAmount')}
      />
      <NumberField
        id="w2-income"
        label="Annual W-2 income"
        value={annualW2Income}
        onChange={(v) => setValue('annualW2Income', v ?? 0)}
        step="1000"
        min={0}
        edited={overriddenKeys.has('annualW2Income')}
      />
      <NumberField
        id="cap-gains"
        label="Capital gains for the year"
        value={capGains}
        onChange={(v) => setValue('capGains', v ?? 0)}
        step="500"
        min={0}
        edited={overriddenKeys.has('capGains')}
      />
      <div className="space-y-1">
        <NumberField
          id="other-investment-income"
          label="Other investment income"
          value={otherInvestmentIncome}
          onChange={(v) => setValue('otherInvestmentIncome', v ?? 0)}
          step="500"
          min={0}
          edited={overriddenKeys.has('otherInvestmentIncome')}
        />
        <p className="text-xs text-muted-foreground">
          Interest, non-qualified dividends, passive rental — for{' '}
          <TermTooltip term="NIIT" /> delta.
        </p>
      </div>
      <NumberField
        id="age-at-withdrawal"
        label="Age at withdrawal"
        value={ageAtWithdrawal}
        onChange={(v) => setValue('ageAtWithdrawal', v ?? 0)}
        step="1"
        min={18}
        edited={overriddenKeys.has('ageAtWithdrawal')}
      />
      <div className="space-y-1">
        <RadioGroup
          aria-label="Plan type"
          value={planType}
          onValueChange={(v) => setValue('planType', v as 'TRADITIONAL' | 'ROTH')}
          className="flex flex-row gap-3 items-center text-sm"
        >
          <label className="flex items-center gap-1">
            <RadioGroupItem value="TRADITIONAL" aria-label="Traditional 401k" />
            Traditional 401k
          </label>
          <label className="flex items-center gap-1">
            <RadioGroupItem value="ROTH" aria-label="Roth 401k" />
            Roth 401k
          </label>
        </RadioGroup>
      </div>
    </>
  );

  // Roth 401(k) distributions are modeled as tax-free (assumes a qualified
  // distribution: age 59½ + 5-year rule). The underlying engine has no Roth
  // mode, so we present a zeroed breakdown for the Roth plan type. The
  // tax-free caveat is disclosed in the What-If footnote + the ROTH 401(K)
  // glossary entry.
  const view = planType === 'ROTH' && breakdown
    ? {
        incrementalFederal: 0,
        incrementalState: 0,
        incrementalCity: 0,
        incrementalNiit: 0,
        earlyWithdrawalPenalty: 0,
        totalTaxOnWithdrawal: 0,
        netToUser: withdrawalAmount,
        effectiveRate: 0,
      }
    : breakdown;

  // Wave 15 T6: no $0 breakdown theater. Until the user enters a real
  // withdrawal amount there is no question to answer — headline shows "—"
  // and the breakdown stays hidden (controls remain visible, supplemental-card
  // idiom).
  const hasAmount = (withdrawalAmount ?? 0) > 0;

  const headline = view && hasAmount ? formatCurrency(view.netToUser) : '—';

  // Wave 17 meaning contract: one sentence from already-rendered values;
  // empty variants REPLACE it with the CTA in the meaning slot.
  const meaning =
    !breakdown ? (
      <EmptyMeaning>
        <InlineLink to="/inputs/household">
          Set up your household profile
        </InlineLink>{' '}
        + tax rules to see the 401k withdrawal breakdown.
      </EmptyMeaning>
    ) : !hasAmount ? (
      <EmptyMeaning>Enter a withdrawal amount to see the estimated taxes and net.</EmptyMeaning>
    ) : (
      <>
        Net of an estimated {formatCurrency(view!.totalTaxOnWithdrawal)} tax on a{' '}
        {formatCurrency(withdrawalAmount)} withdrawal.
      </>
    );

  return (
    <CalculatorCard
      cardId={cardId}
      title="401k withdrawal take-home"
      dirty={isOverridden}
      meaning={meaning}
      rail={rail}
      headline={
        <span data-testid="401k-withdrawal-net">{headline}</span>
      }
    >
      {breakdown && hasAmount && (
        <div className="space-y-1 text-sm">
          <ResultRow
            orientation="inline"
            label="Withdrawal amount"
            value={formatCurrency(withdrawalAmount)}
          />
          <ResultRow
            orientation="inline"
            label="Federal tax on withdrawal"
            value={formatCurrency(view!.incrementalFederal)}
          />
          <ResultRow
            orientation="inline"
            label="State tax on withdrawal"
            value={formatCurrency(view!.incrementalState)}
          />
          <ResultRow
            orientation="inline"
            label="City tax on withdrawal"
            value={formatCurrency(view!.incrementalCity)}
          />
          <div data-testid="401k-withdrawal-niit-row">
            <ResultRow
              orientation="inline"
              label={<TermTooltip term="NIIT">NIIT delta</TermTooltip>}
              value={formatCurrency(view!.incrementalNiit)}
            />
          </div>
          <ResultRow
            orientation="inline"
            label={<TermTooltip term="FICA" />}
            value={
              <span className="text-muted-foreground">
                N/A on 401k withdrawals
              </span>
            }
          />
          <div
            data-testid="401k-penalty-row"
            className={earlyPenaltyApplies && planType !== 'ROTH' ? 'text-destructive-soft-foreground' : undefined}
          >
            <ResultRow
              orientation="inline"
              label={
                <TermTooltip term="Early-withdrawal penalty">
                  Early-withdrawal penalty{planType !== 'ROTH' && ' (10% if < 59½)'}
                </TermTooltip>
              }
              value={formatCurrency(view!.earlyWithdrawalPenalty)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 border-t pt-2 mt-1">
            <StatTile
              testId="summary-taxes-paid"
              label="Estimated total taxes"
              value={formatCurrency(view!.totalTaxOnWithdrawal)}
            />
            <StatTile
              testId="summary-net-to-you"
              label="Estimated net to you"
              value={formatCurrency(view!.netToUser)}
            />
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Effective rate on this withdrawal</span>
            <span className="tabular-nums">
              {formatPercent(view!.effectiveRate)}
            </span>
          </div>
          {/* Round-3 E3: the zeroed Roth breakdown SILENTLY assumed a
              qualified distribution at any age — make the assumption visible,
              escalating to the warning tone when the age makes it wrong. */}
          {planType === 'ROTH' && !earlyPenaltyApplies && (
            <p className="text-xs text-muted-foreground mt-2">
              Assumes a qualified distribution (59½+ and the 5-year rule met).
            </p>
          )}
          {planType === 'ROTH' && earlyPenaltyApplies && (
            <p
              role="note"
              className="mt-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-foreground"
            >
              Withdrawing before 59½: Roth earnings may be taxed and penalized —
              this card doesn't model that split. Figures assume a qualified
              distribution.
            </p>
          )}
          {/* Wave-3 Task 6 — calculator framing. The headline numbers are
              labelled "Estimated" because this calculator deliberately
              omits several tax items that materially shift the real-world
              outcome. List them here so a user thinking of acting on the
              number knows what they're not getting. Native <details> keeps
              the card compact by default; click to expand.

              Wave-5 NEW-W5-2 (2026-05-27): NIIT was added to the
              incremental-tax path via the "NIIT delta" line above (uses
              Other investment income input + filing-status threshold).
              Its bullet was removed from this list since it is now modeled. */}
          <NotModeledDisclosure footer="For an actual withdrawal decision, run the numbers past a CFP or tax professional — the items above can each shift the bottom line by several thousand dollars.">
              <li>
                <TermTooltip term="AMT">AMT</TermTooltip> (Alternative Minimum Tax) on
                ISO exercises landing in the same year as the withdrawal.
              </li>
              <li>
                State-specific retirement-income exemptions (PA fully excludes
                401k distributions; IL, MS, IA exclude most pension income).
                The state-tax line above applies your regular state brackets.
              </li>
              <li>
                Separation-at-55 / Rule of 55 exception (waives the 10% penalty
                if you left the job in the year you turn 55+).
              </li>
              <li>
                SEPP / Rule 72(t) substantially-equal periodic payments
                (alternative penalty waiver for under-59½ withdrawals).
              </li>
              <li>
                <TermTooltip term="RMD">RMD</TermTooltip>s at age 73+ (Required Minimum
                Distributions force pre-tax withdrawals on a schedule;
                this calculator only computes a single voluntary withdrawal).
              </li>
          </NotModeledDisclosure>
        </div>
      )}
    </CalculatorCard>
  );
}
