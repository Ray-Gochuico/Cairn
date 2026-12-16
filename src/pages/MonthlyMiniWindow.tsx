import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLoadGate } from '@/lib/use-load-gate';
import { useLocalToday } from '@/lib/use-local-today';
import { useViewScope } from '@/lib/use-view-scope';
import { filterByObligorPersonId, filterByOwnerPersonId } from '@/lib/filter-by-view';
import { localTodayISO, dateFromLocalISO } from '@/lib/dates';
import PageLoadingSpinner from '@/components/layout/PageLoadingSpinner';
import { StoreErrorBanner } from '@/components/layout/StoreErrorBanner';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { useLoansStore } from '@/stores/loans-store';
import { useLoanPaymentsStore } from '@/stores/loan-payments-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { AccountType, SnapshotSource } from '@/types/enums';
import { lastBusinessDayOfMonth } from '@/lib/business-days';
import { lastMonthYyyymm, MANUAL_BALANCE_ACCOUNT_TYPES, pendingCloseAccountIds } from '@/lib/input-pending';
import { LoansRepo } from '@/domain/loans';
import { LoanPaymentsRepo } from '@/domain/loan-payments';
import { getDatabase } from '@/db/db';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageContainer } from '@/components/layout/PageContainer';
import { Input } from '@/components/ui/input';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type {
  Account,
  AccountSnapshot,
  Loan,
  Property,
  Vehicle,
} from '@/types/schema';
import type { ScheduleEntry } from '@/lib/amortization';

/**
 * MonthlyMiniWindow — the three-minute month-end ritual.
 *
 * Composition: each section pulls its data straight from the corresponding
 * store, computes what needs confirming, and renders one Card per step.
 * Cards are self-contained: a tri-mode local state (`pending` | `confirmed`
 * | `skipped`) keeps the UI calm, errors render inline next to the action
 * row, and the underlying store load() runs after every write so re-derived
 * snapshots reflect immediately.
 *
 * Why these four sections and no more:
 *   1. **Derived account values** — the headline ritual. AUTO_DERIVED
 *      snapshots from the price cache need user ratification; "Confirm"
 *      flips the source to USER_CONFIRMED at the same date/value.
 *   2. **Loan payments** — amortization-projected entries that, once
 *      confirmed, both insert a LoanPayment row and decrement the loan's
 *      current_balance so subsequent net-worth calculations move forward.
 *   3. **Cash account balances** — CASH/SAVINGS aren't ticker-derivable,
 *      so the user enters today's balance directly (source = MANUAL).
 *      C034 (v1.8.0 W4): an account the close counts that has no derived row
 *      in last month gets a month-end balance card instead (the same card,
 *      asked and saved on last month's close date).
 *   4. **Property/vehicle values** — purely optional nudges; the user
 *      typically updates these quarterly. Always rendered so users can
 *      drop in a new value when they have one.
 */

type CardMode = 'pending' | 'confirmed' | 'skipped';

function formatUSD(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * Signed month-over-month change against a prior snapshot value. The percent is
 * suppressed when the prior is near zero (the house percent-honesty guard used
 * on Dashboard/NetWorth) — a % change off ~$0 is noise. Returns e.g.
 * "was $10,000 (+23.5%)" or "was $0" when the base is too small to divide by.
 */
function formatPriorContext(current: number, prior: number): string {
  const base = `was ${formatUSD(prior)}`;
  if (Math.abs(prior) < 0.005) return base;
  const pct = ((current - prior) / prior) * 100;
  const sign = pct >= 0 ? '+' : '−';
  return `${base} (${sign}${Math.abs(pct).toFixed(1)}%)`;
}

// The month-end hold of a close with nothing saved yet (C034).
const NO_ACCOUNT_IDS: ReadonlySet<number> = new Set();

// Save-time "today" from LOCAL parts (Wave 11 T10) — a snapshot stamped by
// the user's calendar day, not UTC.
function todayISO(): string {
  return localTodayISO();
}

function monthLabel(yyyymm: string): string {
  const [y, m] = yyyymm.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

// ---------------------------------------------------------------------------
// Card 1: derived account value confirmation
// ---------------------------------------------------------------------------

interface DerivedValueCardProps {
  account: Account;
  snapshot: AccountSnapshot;
  // W10 T11: skip is LIFTED to the parent so "Confirm all" can exclude Skipped
  // cards (child-local skip left them in the ratified batch).
  isSkipped: boolean;
  onSkip: (accountId: number) => void;
  // T25: the account's most recent value BEFORE this close, so the confirm card
  // gives the reviewer a "was $X (±Y%)" anchor for the number they're ratifying.
  priorValue?: number | null;
}

function DerivedValueCard({ account, snapshot, isSkipped, onSkip, priorValue }: DerivedValueCardProps) {
  const upsertSnapshot = useSnapshotsStore((s) => s.upsert);
  // Local state covers the optimistic in-card confirm; the PROP wins whenever
  // the underlying snapshot is already ratified — so a parent-level "Confirm
  // all" (or a confirmation from another session) flips this card without a
  // remount.
  const [localMode, setLocalMode] = useState<CardMode>('pending');
  const sourceConfirmed =
    snapshot.source === SnapshotSource.USER_CONFIRMED ||
    snapshot.source === SnapshotSource.MANUAL;
  const mode: CardMode = sourceConfirmed ? 'confirmed' : isSkipped ? 'skipped' : localMode;
  const [editing, setEditing] = useState(false);
  // C003 (v1.8.0 W4): the override starts empty (the derived figure is shown
  // large above it), so a typed figure is never glued onto the old one.
  const [editValue, setEditValue] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // W10 T6: confirming unmounts the focused button; move focus to the
  // pre-mounted status region so it never strands on <body>.
  const statusRef = useRef<HTMLSpanElement>(null);

  const confirm = async (value: number) => {
    setBusy(true);
    setError(null);
    try {
      await upsertSnapshot({
        accountId: snapshot.accountId,
        snapshotDate: snapshot.snapshotDate,
        totalValue: value,
        source: SnapshotSource.USER_CONFIRMED,
      });
      setLocalMode('confirmed');
      setEditing(false);
      requestAnimationFrame(() => statusRef.current?.focus());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent className="py-4 space-y-2">
        <div className="flex items-start justify-between gap-4">
          {/* T25: the value-to-verify LEADS — the reviewer's eye lands on the
              number they're ratifying, then its context (which account, as of
              when), then last month's value for a sanity anchor. */}
          <div>
            <div className="text-2xl font-semibold tabular-nums" data-testid="derived-value">
              {formatUSD(snapshot.totalValue)}
            </div>
            <div className="text-sm text-muted-foreground">
              {account.name} · as of {formatDate(snapshot.snapshotDate)}
            </div>
            {priorValue != null && (
              <div className="text-xs text-muted-foreground tabular-nums" data-testid="derived-prior">
                {formatPriorContext(snapshot.totalValue, priorValue)}
              </div>
            )}
          </div>
          {/* Pre-mounted empty (Wave-5 a11y fix): a live region that only
              appears once populated never fires the polite announcement on
              most SR/browser pairs — it has nothing to diff against. Mount
              the node from the start and let the TEXT be the conditional
              part. The confirmed state is a pill INSIDE this region so the
              announcement semantics are preserved. */}
          <span ref={statusRef} role="status" tabIndex={-1} className="outline-none">
            {mode === 'confirmed' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-xs font-medium text-success-foreground">
                ✓ Confirmed
              </span>
            )}
          </span>
          {mode === 'skipped' && (
            <span className="text-sm text-muted-foreground">Skipped</span>
          )}
        </div>

        {mode === 'pending' && editing && (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              step="any"
              aria-label={`override value for ${account.name}`}
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              className="max-w-[200px]"
            />
            {/* Round-3 M3: entity names ride on aria-label so an AT button
                list isn't "Save, Save, Save…" — visible labels stay terse. */}
            <Button
              size="sm"
              disabled={busy}
              aria-label={`Save ${account.name}`}
              onClick={() => {
                // C006 (v1.8.0 W4): the sibling cards' rule. Number('') is 0, so
                // a NaN-only check confirmed an emptied field as a $0 close; a
                // typed 0 is still a real $0.
                const raw = editValue.trim();
                const n = Number(raw);
                if (raw === '' || !Number.isFinite(n)) {
                  setError('Enter a number');
                  return;
                }
                confirm(n);
              }}
            >
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Cancel editing ${account.name}`}
              onClick={() => {
                // v1.8.0 W4 review: an alert speaks for the box or the press that
                // raised it, so Cancel, Edit and Skip each clear it.
                setError(null);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        )}

        {mode === 'pending' && !editing && (
          <div className="flex gap-2">
            {/* Round-3 M3: entity on aria-label (see edit-mode note above). */}
            <Button
              size="sm"
              disabled={busy}
              aria-label={`Confirm ${account.name}`}
              onClick={() => confirm(snapshot.totalValue)}
            >
              Confirm
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={`Edit ${account.name}`}
              onClick={() => {
                setEditValue('');
                setError(null);
                setEditing(true);
              }}
            >
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Skip ${account.name}`}
              onClick={() => {
                setError(null);
                if (account.id != null) onSkip(account.id);
              }}
            >
              Skip
            </Button>
          </div>
        )}

        {error && (
          <div role="alert" className="text-sm text-destructive-soft-foreground">{error}</div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Card 2: loan payment confirmation
// ---------------------------------------------------------------------------

interface LoanPaymentCardProps {
  loan: Loan;
  nextEntry: ScheduleEntry;
  /** Wave-9 M37: an AMORTIZATION row for nextEntry.paymentDate already exists. */
  alreadyRecorded: boolean;
}

function LoanPaymentCard({ loan, nextEntry, alreadyRecorded }: LoanPaymentCardProps) {
  const createLoanPayment = useLoanPaymentsStore((s) => s.create);
  const updateLoan = useLoansStore((s) => s.update);
  const [mode, setMode] = useState<CardMode>(alreadyRecorded ? 'confirmed' : 'pending');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalPaid = nextEntry.principal + nextEntry.extra + nextEntry.interest;
  const balanceReduction = nextEntry.principal + nextEntry.extra;

  const confirm = async () => {
    if (!loan.id) return;
    setBusy(true);
    setError(null);
    try {
      await createLoanPayment({
        loanId: loan.id,
        paymentDate: nextEntry.paymentDate,
        principal: nextEntry.principal,
        interest: nextEntry.interest,
        extra: nextEntry.extra,
        source: 'AMORTIZATION',
      });
      // Decrement the loan balance so subsequent projectedSchedule calls
      // start from the post-payment balance. Floor at 0 to avoid going
      // negative if amortization rounding overshoots on the last payment.
      const newBalance = Math.max(0, loan.currentBalance - balanceReduction);
      await updateLoan(loan.id, { currentBalance: newBalance });
      setMode('confirmed');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Save failed';
      // Wave-9 M37: the 0049 partial UNIQUE index turns a race/double-click
      // into a constraint violation. The insert runs BEFORE the balance
      // update, so a rejected duplicate never decrements the balance.
      setError(
        /unique/i.test(msg)
          ? `A payment for ${formatDate(nextEntry.paymentDate)} is already recorded — duplicate skipped, balance unchanged.`
          : msg,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent className="py-4 space-y-2">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="font-medium">{loan.name}</div>
            <div className="text-sm text-muted-foreground">
              Next scheduled payment: {formatUSD(totalPaid)} on{' '}
              {formatDate(nextEntry.paymentDate)}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              Principal {formatUSD(nextEntry.principal)} · Interest{' '}
              {formatUSD(nextEntry.interest)}
              {nextEntry.extra > 0 ? ` · Extra ${formatUSD(nextEntry.extra)}` : ''}
            </div>
          </div>
          {/* Pre-mounted empty (Wave-5 a11y fix) — see DerivedValueCard. */}
          <span
            role="status"
            className={
              mode === 'confirmed'
                ? 'text-sm font-medium text-success-foreground'
                : undefined
            }
          >
            {mode === 'confirmed' && 'Recorded'}
          </span>
          {mode === 'skipped' && (
            <span className="text-sm text-muted-foreground">Skipped</span>
          )}
        </div>

        {mode === 'confirmed' && alreadyRecorded && (
          <div className="text-sm text-muted-foreground">
            Already recorded for {formatDate(nextEntry.paymentDate)}.
          </div>
        )}

        {mode === 'pending' && (
          <div className="flex gap-2">
            {/* Round-3 M3: entity on aria-label — "Confirm Car loan payment". */}
            <Button size="sm" disabled={busy} aria-label={`Confirm ${loan.name} payment`} onClick={confirm}>
              Confirm
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Skip ${loan.name} payment`}
              onClick={() => setMode('skipped')}
            >
              Skip
            </Button>
          </div>
        )}

        {error && (
          <div role="alert" className="text-sm text-destructive-soft-foreground">{error}</div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Card 3: cash balance entry
// ---------------------------------------------------------------------------

interface CashBalanceCardProps {
  account: Account;
  latestBalance: number | null;
  /** C034: a month-end balance card — asks for the balance on this day and saves it on this day. */
  asOfDate?: string;
  /** C034: told just before a month-end save (with the close it saves on), so the card keeps its place once its row lands. */
  onSaving?: (accountId: number, closeDate: string) => void;
}

function CashBalanceCard({ account, latestBalance, asOfDate, onSaving }: CashBalanceCardProps) {
  const upsertSnapshot = useSnapshotsStore((s) => s.upsert);
  const [mode, setMode] = useState<CardMode>('pending');
  // C003 (v1.8.0 W4): the balance box starts empty, so a typed balance is never
  // glued onto the last one; '(Last entered: $X)' beside the question anchors it.
  const [value, setValue] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // v1.8.0 W4 review: the box and Save are described by the question, so a
  // month-end card is heard with its close date and a cash card with "today".
  const questionId = useId();

  const save = async () => {
    const n = Number(value);
    if (value === '' || Number.isNaN(n)) {
      setError('Enter a number');
      return;
    }
    if (!account.id) return;
    if (asOfDate) onSaving?.(account.id, asOfDate);
    setBusy(true);
    setError(null);
    try {
      await upsertSnapshot({
        accountId: account.id,
        snapshotDate: asOfDate ?? todayISO(),
        totalValue: n,
        source: SnapshotSource.MANUAL,
      });
      setMode('confirmed');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent className="py-4 space-y-2">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="font-medium">{account.name}</div>
            <div id={questionId} className="text-sm text-muted-foreground">
              {asOfDate
                ? `What was the balance on ${formatDate(asOfDate)}?`
                : "What's the balance as of today?"}
              {latestBalance != null && (
                <span className="ml-1">
                  (Last entered: {formatUSD(latestBalance)})
                </span>
              )}
            </div>
          </div>
          {/* Pre-mounted empty (Wave-5 a11y fix) — see DerivedValueCard. */}
          <span
            role="status"
            className={
              mode === 'confirmed'
                ? 'text-sm font-medium text-success-foreground'
                : undefined
            }
          >
            {mode === 'confirmed' && 'Saved'}
          </span>
          {mode === 'skipped' && (
            <span className="text-sm text-muted-foreground">Skipped</span>
          )}
        </div>

        {mode === 'pending' && (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              step="any"
              aria-label={`balance for ${account.name}`}
              aria-describedby={questionId}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="0.00"
              className="max-w-[200px]"
            />
            {/* Round-3 M3: entity on aria-label — "Save Checking balance". */}
            <Button size="sm" disabled={busy} aria-label={`Save ${account.name} balance`} aria-describedby={questionId} onClick={save}>
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Skip ${account.name} balance`}
              onClick={() => setMode('skipped')}
            >
              Skip
            </Button>
          </div>
        )}

        {error && (
          <div role="alert" className="text-sm text-destructive-soft-foreground">{error}</div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Card 4: property / vehicle value nudge
// ---------------------------------------------------------------------------

interface AssetValueCardProps {
  name: string;
  currentValue: number | null;
  kind: 'property' | 'vehicle';
  onSave: (next: number) => Promise<void>;
}

function AssetValueCard({ name, currentValue, kind, onSave }: AssetValueCardProps) {
  const [mode, setMode] = useState<CardMode>('pending');
  // C003 (v1.8.0 W4): the value box starts empty; the current value stays
  // beside the question.
  const [value, setValue] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const n = Number(value);
    if (value === '' || Number.isNaN(n)) {
      setError('Enter a number');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(n);
      setMode('confirmed');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent className="py-4 space-y-2">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="font-medium">{name}</div>
            <div className="text-sm text-muted-foreground">
              Current {kind} value
              {currentValue != null && (
                <span className="ml-1">({formatUSD(currentValue)})</span>
              )}
              . Update if it changed — optional.
            </div>
          </div>
          {/* Pre-mounted empty (Wave-5 a11y fix) — see DerivedValueCard. */}
          <span
            role="status"
            className={
              mode === 'confirmed'
                ? 'text-sm font-medium text-success-foreground'
                : undefined
            }
          >
            {mode === 'confirmed' && 'Updated'}
          </span>
          {mode === 'skipped' && (
            <span className="text-sm text-muted-foreground">Skipped</span>
          )}
        </div>

        {mode === 'pending' && (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              step="any"
              aria-label={`value for ${name}`}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="0.00"
              className="max-w-[200px]"
            />
            <Button size="sm" disabled={busy} onClick={save}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setMode('skipped')}>
              Skip
            </Button>
          </div>
        )}

        {error && (
          <div role="alert" className="text-sm text-destructive-soft-foreground">{error}</div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function MonthlyMiniWindow() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const fromNewMonth = searchParams.get('from') === 'new-month';

  const accounts = useAccountsStore((s) => s.accounts);
  const loadAccounts = useAccountsStore((s) => s.load);
  const accountsError = useAccountsStore((s) => s.error);
  const accountsLoading = useAccountsStore((s) => s.isLoading);

  const snapshots = useSnapshotsStore((s) => s.snapshots);
  const loadSnapshots = useSnapshotsStore((s) => s.load);
  const snapshotsError = useSnapshotsStore((s) => s.error);
  const snapshotsLoading = useSnapshotsStore((s) => s.isLoading);

  const loans = useLoansStore((s) => s.loans);
  const loadLoans = useLoansStore((s) => s.load);
  const loansError = useLoansStore((s) => s.error);
  const loansLoading = useLoansStore((s) => s.isLoading);

  const properties = usePropertiesStore((s) => s.properties);
  const loadProperties = usePropertiesStore((s) => s.load);
  const updateProperty = usePropertiesStore((s) => s.update);
  const propertiesError = usePropertiesStore((s) => s.error);
  const propertiesLoading = usePropertiesStore((s) => s.isLoading);

  const vehicles = useVehiclesStore((s) => s.vehicles);
  const loadVehicles = useVehiclesStore((s) => s.load);
  const updateVehicle = useVehiclesStore((s) => s.update);
  const vehiclesError = useVehiclesStore((s) => s.error);
  const vehiclesLoading = useVehiclesStore((s) => s.isLoading);

  const reload = useCallback(() => {
    loadAccounts();
    loadSnapshots();
    loadLoans();
    loadProperties();
    loadVehicles();
  }, [loadAccounts, loadSnapshots, loadLoans, loadProperties, loadVehicles]);

  // W10 M38: telling a user their monthly ritual is DONE ("Nothing to confirm
  // this month.") before the five loads settle is the worst false-empty
  // instance — gate the whole ritual on load settlement. loan-payments is a
  // parameterized non-factory store consumed only on the write path, so it's
  // not part of the gate.
  const gate = useLoadGate(
    [accountsLoading, snapshotsLoading, loansLoading, propertiesLoading, vehiclesLoading],
    [accountsError, snapshotsError, loansError, propertiesError, vehiclesError],
    reload,
  );

  const todayLocalISO = useLocalToday();
  const today = useMemo(() => dateFromLocalISO(todayLocalISO), [todayLocalISO]);
  const lastMonth = useMemo(() => lastMonthYyyymm(today), [today]);
  const lastMonthClose = useMemo(
    () => lastBusinessDayOfMonth(lastMonth),
    [lastMonth],
  );

  // Wave A (constraint 3): the ritual honors the person view — every section
  // is schema-attributable, and "confirm just my accounts" is a real
  // two-person workflow. The scoped card lists feed everything downstream
  // (including Confirm-all's write set), so a scoped batch can never ratify a
  // hidden person's snapshots; the household (`all*`) twins exist only for
  // the hidden-count disclosures. The sidebar pending dot deliberately stays
  // household-scoped (use-monthly-input-pending.ts, untouched).
  const { filter, isFiltered, persons, setFilter } = useViewScope();
  const visibleAccounts = useMemo(
    () => filterByOwnerPersonId(accounts, filter, persons),
    [accounts, filter, persons],
  );
  const visibleLoans = useMemo(
    () => filterByObligorPersonId(loans, filter, persons),
    [loans, filter, persons],
  );
  const visibleProperties = useMemo(
    () => filterByOwnerPersonId(properties, filter, persons),
    [properties, filter, persons],
  );
  const visibleVehicles = useMemo(
    () => filterByOwnerPersonId(vehicles, filter, persons),
    [vehicles, filter, persons],
  );
  const visibleAccountIdSet = useMemo(
    () => new Set(visibleAccounts.map((a) => a.id).filter((id): id is number => id != null)),
    [visibleAccounts],
  );

  // --- Section 1 + month-end balances: one card per account the close counts --

  // C034 (v1.8.0 W4): the Dashboard's "confirm N balances" counts exactly
  // these accounts (household), so each gets one card here.
  const pendingCloseIds = useMemo(
    () => new Set(pendingCloseAccountIds(today, accounts, snapshots)),
    [today, accounts, snapshots],
  );
  // A month-end card writes its row on lastMonthClose, which would re-file the
  // account as a derived card mid-ritual; once saved here it keeps its place.
  // The hold belongs to that one close (v1.8.0 W4 review): a page left open
  // into the next month starts the new close with no account held.
  const [enteredClose, setEnteredClose] = useState<{ close: string; ids: ReadonlySet<number> } | null>(null);
  const enteredCloseIds = useMemo<ReadonlySet<number>>(
    () => (enteredClose?.close === lastMonthClose ? enteredClose.ids : NO_ACCOUNT_IDS),
    [enteredClose, lastMonthClose],
  );
  const onCloseEntry = useCallback((accountId: number, closeDate: string) => {
    setEnteredClose((prev) => {
      const ids = prev?.close === closeDate ? prev.ids : NO_ACCOUNT_IDS;
      return ids.has(accountId) ? prev : { close: closeDate, ids: new Set(ids).add(accountId) };
    });
  }, []);

  /**
   * (a) A row dated exactly on last month's close: its derived card, whatever
   *     its source (confirmed cards stay visible with a checkmark so the user
   *     sees their progress through the ritual).
   * (b) Else, for an account the close counts, the latest AUTO_DERIVED row
   *     dated in last month: a derived card of that row ("as of Oct 29"),
   *     confirmed on that row's own date. Once confirmed it is the latest
   *     USER_CONFIRMED row of the month and its card stays, checked.
   * (c) Else, for an account the close counts, a month-end balance card: the
   *     balance is asked for on the close date and saved there (MANUAL). It
   *     needs a typed figure, so Confirm all never batches it.
   * Nothing is fabricated: an account with no row to ratify and nothing to
   * close gets no card.
   */
  const { allDerivedCards, allCloseEntryCards } = useMemo(() => {
    const derived: Array<{ account: Account; snapshot: AccountSnapshot; priorValue: number | null }> = [];
    const entry: Array<{ account: Account; latestBalance: number | null }> = [];
    for (const account of accounts) {
      if (account.id === undefined || MANUAL_BALANCE_ACCOUNT_TYPES.has(account.type) || account.excludedFromNetWorth) {
        continue;
      }
      const own = snapshots
        .filter((s) => s.accountId === account.id)
        .sort((a, b) => b.snapshotDate.localeCompare(a.snapshotDate));
      if (enteredCloseIds.has(account.id)) {
        entry.push({ account, latestBalance: own[0]?.totalValue ?? null });
        continue;
      }
      const inLastMonth = own.filter((s) => s.snapshotDate.slice(0, 7) === lastMonth);
      let snap = own.find((s) => s.snapshotDate === lastMonthClose);
      if (!snap && pendingCloseIds.has(account.id)) {
        snap = inLastMonth.find((s) => s.source === SnapshotSource.AUTO_DERIVED);
        if (!snap) {
          entry.push({ account, latestBalance: own[0]?.totalValue ?? null });
          continue;
        }
      } else if (!snap) {
        snap = inLastMonth.find((s) => s.source === SnapshotSource.USER_CONFIRMED);
      }
      if (!snap) continue;
      const shown = snap;
      // T25: the latest value strictly BEFORE the row being ratified — the
      // prior-month anchor. Sourced from the snapshots the page already loads.
      const prior = own.find((s) => s.snapshotDate < shown.snapshotDate);
      derived.push({ account, snapshot: shown, priorValue: prior?.totalValue ?? null });
    }
    return { allDerivedCards: derived, allCloseEntryCards: entry };
  }, [accounts, snapshots, lastMonth, lastMonthClose, pendingCloseIds, enteredCloseIds]);

  const derivedCards = useMemo(
    () => allDerivedCards.filter(({ account }) => visibleAccountIdSet.has(account.id!)),
    [allDerivedCards, visibleAccountIdSet],
  );
  const closeEntryCards = useMemo(
    () => allCloseEntryCards.filter(({ account }) => visibleAccountIdSet.has(account.id!)),
    [allCloseEntryCards, visibleAccountIdSet],
  );

  // --- "Confirm all" batch over the derived cards -----------------------------

  const upsertSnapshot = useSnapshotsStore((s) => s.upsert);
  // W10 T11: skip is parent state so "Confirm all" can EXCLUDE explicitly
  // Skipped cards (they used to be ratified anyway).
  const [skippedIds, setSkippedIds] = useState<ReadonlySet<number>>(new Set());
  const onSkip = useCallback((accountId: number) => {
    setSkippedIds((prev) => new Set(prev).add(accountId));
  }, []);
  const pendingDerived = useMemo(
    () => derivedCards.filter(
      ({ snapshot }) =>
        snapshot.source === SnapshotSource.AUTO_DERIVED && !skippedIds.has(snapshot.accountId),
    ),
    [derivedCards, skippedIds],
  );
  // Household twin of pendingDerived (same predicate over ALL derived cards)
  // — counts only; never fed to the write path.
  const allPendingDerived = useMemo(
    () => allDerivedCards.filter(
      ({ snapshot }) =>
        snapshot.source === SnapshotSource.AUTO_DERIVED && !skippedIds.has(snapshot.accountId),
    ),
    [allDerivedCards, skippedIds],
  );
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [confirmAllResult, setConfirmAllResult] = useState<string | null>(null);

  const confirmAll = async () => {
    setConfirmingAll(true);
    setConfirmAllResult(null);
    let ok = 0;
    let failed = 0;
    // Sequential on purpose: mirrors the per-card single-writer flow and
    // keeps sqlite happy; N is small (a household's account count). A
    // concurrent per-card confirm double-writes the same (accountId,
    // snapshotDate) row, which the store's upsert makes idempotent — so
    // per-card busy flags are intentionally not lifted.
    for (const { snapshot } of pendingDerived) {
      try {
        await upsertSnapshot({
          accountId: snapshot.accountId,
          snapshotDate: snapshot.snapshotDate,
          totalValue: snapshot.totalValue,
          source: SnapshotSource.USER_CONFIRMED,
        });
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    setConfirmAllResult(
      failed === 0
        ? `Confirmed ${ok} account value${ok === 1 ? '' : 's'}.`
        : `Confirmed ${ok}, ${failed} failed — use the per-card buttons to retry.`,
    );
    setConfirmingAll(false);
  };

  // --- Section 2: loan payment cards -----------------------------------------

  const [loanSchedules, setLoanSchedules] = useState<
    Map<number, { entry: ScheduleEntry; alreadyRecorded: boolean } | null>
  >(new Map());

  useEffect(() => {
    // Schedules are per-loan computations not exposed on the loans store
    // (see loans-store.ts header comment); pull the first projected entry
    // directly from LoansRepo. Re-runs whenever the loans list changes so
    // a "Confirm" that decrements balance shifts the next-payment forward.
    let cancelled = false;
    const repo = new LoansRepo(getDatabase());
    const paymentsRepo = new LoanPaymentsRepo(getDatabase());
    Promise.all(
      loans
        .filter((l): l is Loan & { id: number } => l.id !== undefined)
        .map(async (l) => {
          try {
            const schedule = await repo.projectedSchedule(l.id, todayISO());
            const entry = schedule[0] ?? null;
            if (!entry) return [l.id, null] as const;
            // Wave-9 M37: a Confirm earlier this month already wrote this
            // row — surface the card as recorded instead of re-offering it.
            const payments = await paymentsRepo.listForLoan(l.id);
            const alreadyRecorded = payments.some(
              (p) => p.paymentDate === entry.paymentDate && p.source === 'AMORTIZATION',
            );
            return [l.id, { entry, alreadyRecorded }] as const;
          } catch {
            return [l.id, null] as const;
          }
        }),
    ).then((entries) => {
      if (cancelled) return;
      setLoanSchedules(new Map(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [loans]);

  const allLoanCards = useMemo(() => {
    return loans
      .filter((l): l is Loan & { id: number } => l.id !== undefined)
      .map((loan) => {
        const projected = loanSchedules.get(loan.id) ?? null;
        return {
          loan,
          nextEntry: projected?.entry ?? null,
          alreadyRecorded: projected?.alreadyRecorded ?? false,
        };
      })
      .filter(
        (
          x,
        ): x is {
          loan: Loan & { id: number };
          nextEntry: ScheduleEntry;
          alreadyRecorded: boolean;
        } => x.nextEntry !== null,
      );
  }, [loans, loanSchedules]);

  const visibleLoanIdSet = useMemo(
    () => new Set(visibleLoans.map((l) => l.id).filter((id): id is number => id != null)),
    [visibleLoans],
  );
  const loanCards = useMemo(
    () => allLoanCards.filter(({ loan }) => visibleLoanIdSet.has(loan.id)),
    [allLoanCards, visibleLoanIdSet],
  );

  // --- Section 3: cash balance cards -----------------------------------------

  const allCashCards = useMemo(() => {
    return accounts
      .filter((a) => a.id !== undefined)
      .filter(
        (a) =>
          a.type === AccountType.ACCOUNT_CASH ||
          a.type === AccountType.ACCOUNT_SAVINGS ||
          // Round-3 E1: crypto is a MANUAL_BALANCE_ACCOUNT_TYPES member (wallets are
          // user-entered, Yahoo stays observe-only) — it gets the same
          // monthly balance check-in as cash/savings.
          a.type === AccountType.ACCOUNT_CRYPTO,
      )
      .filter((a) => !a.excludedFromNetWorth)
      .map((account) => {
        const latest = snapshots
          .filter((s) => s.accountId === account.id)
          .sort((a, b) => b.snapshotDate.localeCompare(a.snapshotDate))[0];
        return {
          account,
          latestBalance: latest ? latest.totalValue : null,
        };
      });
  }, [accounts, snapshots]);

  const cashCards = useMemo(
    () => allCashCards.filter(({ account }) => visibleAccountIdSet.has(account.id!)),
    [allCashCards, visibleAccountIdSet],
  );

  // --- Section 4: property + vehicle cards -----------------------------------

  // Phase 2 simplification: render all non-excluded property/vehicle entries
  // as optional nudges. The plan's >90-day-stale check needs `updated_at`,
  // which isn't on the domain type — labeled "optional" so users feel free
  // to skip rather than feeling obligated.
  const allAssetCards = useMemo(() => {
    const props = properties
      .filter((p): p is Property & { id: number } => p.id !== undefined)
      .filter((p) => !p.excludedFromNetWorth)
      .map((p) => ({ kind: 'property' as const, entity: p }));
    const vehs = vehicles
      .filter((v): v is Vehicle & { id: number } => v.id !== undefined)
      .filter((v) => !v.excludedFromNetWorth)
      .map((v) => ({ kind: 'vehicle' as const, entity: v }));
    return [...props, ...vehs];
  }, [properties, vehicles]);

  const assetCards = useMemo(() => {
    const visiblePropertyIds = new Set(
      visibleProperties.map((p) => p.id).filter((id): id is number => id != null),
    );
    const visibleVehicleIds = new Set(
      visibleVehicles.map((v) => v.id).filter((id): id is number => id != null),
    );
    return allAssetCards.filter(({ kind, entity }) =>
      kind === 'property' ? visiblePropertyIds.has(entity.id) : visibleVehicleIds.has(entity.id),
    );
  }, [allAssetCards, visibleProperties, visibleVehicles]);

  // Hidden-count disclosures (constraint 3): the terminal states must never
  // read "done" while a hidden person's items still await review.
  const stillToClose = (cards: ReadonlyArray<{ account: Account }>) =>
    cards.filter(({ account }) => pendingCloseIds.has(account.id!)).length;
  const hiddenPendingCount =
    (allPendingDerived.length - pendingDerived.length) +
    (allLoanCards.filter((c) => !c.alreadyRecorded).length -
      loanCards.filter((c) => !c.alreadyRecorded).length) +
    // C034: a hidden month-end card still waiting for its balance.
    (stillToClose(allCloseEntryCards) - stillToClose(closeEntryCards));
  // Review fix: "still awaiting review" counts hidden PENDING work only —
  // an already-confirmed snapshot or an already-recorded loan payment is not
  // awaiting anything. Cash and asset cards have no confirmed state (manual
  // check-ins), so every hidden one still counts.
  const hiddenItemCount =
    hiddenPendingCount +
    (allCashCards.length - cashCards.length) +
    (allAssetCards.length - assetCards.length);

  const nothingToDo =
    derivedCards.length === 0 &&
    closeEntryCards.length === 0 &&
    loanCards.length === 0 &&
    cashCards.length === 0 &&
    assetCards.length === 0;
  const householdNothingToDo =
    allDerivedCards.length === 0 &&
    allCloseEntryCards.length === 0 &&
    allLoanCards.length === 0 &&
    allCashCards.length === 0 &&
    allAssetCards.length === 0;

  // W10 M38: never fake a completed ritual while stores load.
  if (!gate.settled) {
    return (
      <PageContainer width="prose" className="space-y-6">
        <PageLoadingSpinner />
      </PageContainer>
    );
  }

  return (
    <PageContainer width="prose" className="space-y-6">
      <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
      <div>
        {fromNewMonth && (
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            It's a new month — here's this month's check-in
          </p>
        )}
        <h1 className="text-2xl font-semibold">Monthly check-in</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {monthLabel(lastMonth)} close · {today.toLocaleDateString('en-US', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          })}
        </p>
      </div>

      {nothingToDo ? (
        <Card>
          <CardContent className="py-10 text-center space-y-3">
            {householdNothingToDo ? (
              <div className="text-muted-foreground">Nothing to confirm this month.</div>
            ) : (
              // Wave A C9: the view emptied the ritual, the household did NOT
              // finish — disclose the hidden count, never claim "done".
              <>
                <div className="text-muted-foreground">Nothing to check in this view.</div>
                <p className="text-sm text-muted-foreground">
                  {hiddenItemCount} household item{hiddenItemCount === 1 ? '' : 's'} still awaiting review in other views.
                </p>
                <Button onClick={() => setFilter('household')}>Show household</Button>
              </>
            )}
            <Button variant={householdNothingToDo ? 'default' : 'outline'} onClick={() => navigate('/')}>
              Back to Dashboard
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {derivedCards.length > 0 && (
            <section className="space-y-2">
              <SectionTitle
                title="Confirm last month's values"
                description="Review the auto-derived end-of-month total for each account. Edit if the derived number looks off."
                action={
                  pendingDerived.length > 0 ? (
                    <Button size="sm" variant="outline" disabled={confirmingAll} onClick={confirmAll}>
                      {confirmingAll
                        ? 'Confirming…'
                        : `Confirm all (${pendingDerived.length})`}
                    </Button>
                  ) : undefined
                }
              />
              {/* Pre-mounted empty (Wave-5 a11y fix): mounting this <p> only
                  once confirmAllResult is set means the live region appears
                  already-filled, so the polite announcement never fires on
                  most SR/browser pairs (same bug as the per-card statuses
                  above). Mount it for the section's whole lifetime and let
                  the text be the conditional part. */}
              <p role="status" className="text-sm text-muted-foreground">
                {confirmAllResult}
              </p>
              {derivedCards.map(({ account, snapshot, priorValue }) => (
                <DerivedValueCard
                  key={account.id}
                  account={account}
                  snapshot={snapshot}
                  isSkipped={account.id != null && skippedIds.has(account.id)}
                  onSkip={onSkip}
                  priorValue={priorValue}
                />
              ))}
            </section>
          )}

          {closeEntryCards.length > 0 && (
            <section className="space-y-2">
              <SectionTitle
                title="Enter last month's balances"
                description="These accounts have no derived value for this close, so Cairn asks for the balance instead."
              />
              {closeEntryCards.map(({ account, latestBalance }) => (
                // Keyed by the close too: a new close mounts a fresh, empty card.
                <CashBalanceCard
                  key={`${account.id}:${lastMonthClose}`}
                  account={account}
                  latestBalance={latestBalance}
                  asOfDate={lastMonthClose}
                  onSaving={onCloseEntry}
                />
              ))}
            </section>
          )}

          {loanCards.length > 0 && (
            <section className="space-y-2">
              <SectionTitle
                title="Record loan payments"
                description="Each entry follows the loan's amortization schedule. Confirm posts the payment and decrements the balance."
              />
              {loanCards.map(({ loan, nextEntry, alreadyRecorded }) => (
                <LoanPaymentCard
                  key={loan.id}
                  loan={loan}
                  nextEntry={nextEntry}
                  alreadyRecorded={alreadyRecorded}
                />
              ))}
            </section>
          )}

          {cashCards.length > 0 && (
            <section className="space-y-2">
              <SectionTitle
                title="Update cash & manual balances"
                description="Cash, savings, and crypto-wallet balances are entered by hand — there's no ticker to derive from."
              />
              {cashCards.map(({ account, latestBalance }) => (
                <CashBalanceCard
                  key={account.id}
                  account={account}
                  latestBalance={latestBalance}
                />
              ))}
            </section>
          )}

          {assetCards.length > 0 && (
            <section className="space-y-2">
              <SectionTitle
                title="Optional: property & vehicle values"
                description="Update only when the value actually changed — most people refresh these quarterly."
              />
              {assetCards.map(({ kind, entity }) =>
                kind === 'property' ? (
                  <AssetValueCard
                    key={`p-${entity.id}`}
                    name={entity.name}
                    currentValue={entity.currentEstimatedValue}
                    kind="property"
                    onSave={(next) =>
                      updateProperty(entity.id!, { currentEstimatedValue: next })
                    }
                  />
                ) : (
                  <AssetValueCard
                    key={`v-${entity.id}`}
                    name={entity.name}
                    currentValue={entity.currentEstimatedValue}
                    kind="vehicle"
                    onSave={(next) =>
                      updateVehicle(entity.id!, { currentEstimatedValue: next })
                    }
                  />
                ),
              )}
            </section>
          )}

          <div className="flex flex-col items-end gap-2 pt-4">
            {/* Wave A C10: an "All done" in a filtered view must disclose the
                pending items the view is hiding. */}
            {isFiltered && hiddenPendingCount > 0 && (
              <p className="text-sm text-muted-foreground">
                {hiddenPendingCount} household item{hiddenPendingCount === 1 ? '' : 's'} hidden by this
                view {hiddenPendingCount === 1 ? 'is' : 'are'} still unconfirmed.
              </p>
            )}
            <Button onClick={() => navigate('/')} size="lg">
              All done
            </Button>
          </div>
        </>
      )}
    </PageContainer>
  );
}

interface SectionTitleProps {
  title: string;
  description: string;
  action?: ReactNode;
}

function SectionTitle({ title, description, action }: SectionTitleProps) {
  return (
    <Card className="bg-muted/30">
      <CardHeader
        className={cn(
          'pb-3',
          action && 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 space-y-0',
        )}
      >
        <CardTitle className="text-base">{title}</CardTitle>
        <p className={cn('text-sm text-muted-foreground', action && 'col-span-2')}>{description}</p>
        {action && <div className="col-start-2 row-start-1">{action}</div>}
      </CardHeader>
    </Card>
  );
}
