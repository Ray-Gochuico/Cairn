import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { HoldingSchema, type Holding } from '@/types/schema';
import { Button } from '@/components/ui/button';
import { NumberInput } from '@/components/ui/number-input';
import { humanizeZodMessage, useFormSubmit } from './form-errors';
import { Input } from '@/components/ui/input';
import { fractionToPercent, percentToFraction } from '@/lib/percent-fields';

export type HoldingFormValues = Omit<Holding, 'id'>;

/**
 * Form-shape schema: targetAllocationPct is shown to the user as a whole
 * number percent (0..100) for ergonomics — DB stays at 0..1 fraction.
 * The form converts × 100 on display and ÷ 100 on submit.
 *
 * accountId is not a field of the form (v1.8.0 O1, CR-O-2). No input shows
 * it, and the callers change it from an account picker above the row; held
 * in the form, a new pick reset the row through `values` and wiped what the
 * user had typed. The submit reads it from the current `initial` instead.
 */
const HoldingRowFormSchema = HoldingSchema.omit({ id: true, accountId: true, targetAllocationPct: true }).extend({
  targetAllocationPctPercent: z.number().min(0).max(100).nullable(),
});
type HoldingRowFormValues = z.infer<typeof HoldingRowFormSchema>;

function nullableNumber(v: unknown) {
  if (v === '' || v === null || v === undefined) return null;
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isNaN(n) ? null : (n as number);
}

function toForm(values: HoldingFormValues): HoldingRowFormValues {
  const { targetAllocationPct, accountId: _accountId, ...rest } = values;
  return {
    ...rest,
    targetAllocationPctPercent:
      targetAllocationPct === null ? null : fractionToPercent(targetAllocationPct),
  };
}

function fromForm(values: HoldingRowFormValues, accountId: number): HoldingFormValues {
  const { targetAllocationPctPercent, ...rest } = values;
  return {
    ...rest,
    accountId,
    targetAllocationPct:
      targetAllocationPctPercent === null ? null : percentToFraction(targetAllocationPctPercent),
  };
}

export interface HoldingRowHeaderProps {
  /**
   * If true, append the "(margin allowed — sum can exceed 100%)" hint to the
   * Target % title. The Manage surface ties this to the selected account;
   * the wizard has no margin UI and leaves it off.
   */
  allowMarginHint?: boolean;
  /**
   * Label for the right-aligned actions column (e.g. "Actions" on the Manage
   * surface). Omit where the only action is the row's own submit button.
   */
  actionsLabel?: string;
}

/**
 * Column-title row for HoldingForm's 12-col grid. Shared between the
 * Investments Manage surface (HoldingsPanel) and the SetupWizard's
 * "Add a holding" dialog so the header and the form row can't drift
 * apart (W19: the wizard dialog used to render the row with no titles).
 * Keep the col-spans in lockstep with the form row below.
 */
export function HoldingRowHeader({
  allowMarginHint,
  actionsLabel,
}: HoldingRowHeaderProps) {
  return (
    <div className="grid grid-cols-12 gap-2 text-xs text-muted-foreground uppercase tracking-wider pb-2 border-b">
      <div className="col-span-2">Ticker</div>
      <div className="col-span-2">Shares</div>
      <div className="col-span-2">
        Target %
        {allowMarginHint && (
          <span className="ml-1 normal-case tracking-normal text-[10px] text-muted-foreground/80">
            (margin allowed — sum can exceed 100%)
          </span>
        )}
      </div>
      <div className="col-span-2">Cost basis</div>
      <div className="col-span-4 text-right">{actionsLabel}</div>
    </div>
  );
}

export interface HoldingFormProps {
  initial: HoldingFormValues;
  onSave: (next: HoldingFormValues) => Promise<void>;
  onDelete?: () => Promise<void>;
  saveLabel: string;
  /**
   * Optional async pre-save validator. Receives the about-to-be-persisted
   * Holding-shape values (targetAllocationPct already converted back to
   * 0..1). Return null to proceed; return an error message string to
   * block the save and surface the message inline.
   */
  onValidateSubmit?: (next: HoldingFormValues) => string | null;
  /**
   * If true, render a helper hint indicating that target-allocation sums
   * may exceed 100% (margin account).
   */
  allowMarginHint?: boolean;
}

/**
 * Standalone single-row holding form. Used by the Investments Manage
 * surface (HoldingsPanel) and the
 * SetupWizard Step 5 onboarding flow. Renders as a 12-col grid row;
 * the caller renders <HoldingRowHeader> above it for the column titles.
 */
export default function HoldingForm({
  initial,
  onSave,
  onDelete,
  saveLabel,
  onValidateSubmit,
  allowMarginHint,
}: HoldingFormProps) {
  // Memoize on the primitive fields of `initial` so the `values` reference
  // only changes when the underlying data actually changes — parent renders
  // pass a fresh object literal each time, but RHF's `values` prop is
  // reference-compared. Per the conventions doc (Form sync with store):
  // `values` is the idiomatic way to keep RHF in lockstep with a store-
  // backed source and makes `isDirty` track "current vs. persisted",
  // which is what the Save button gates on. initial.accountId is left out on
  // purpose: it is not a form field (see HoldingRowFormSchema), so an account
  // pick never resets the row (v1.8.0 O1).
  const memoValues = useMemo<HoldingRowFormValues>(
    () => toForm(initial),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initial.ticker, initial.shareCount, initial.targetAllocationPct, initial.costBasis],
  );

  const form = useForm<HoldingRowFormValues>({
    resolver: zodResolver(HoldingRowFormSchema),
    defaultValues: memoValues,
    values: memoValues,
  });

  // W10 M44: a rejected onSave used to escape as an unhandled rejection.
  const { onValid, submitting, submitError } = useFormSubmit(
    async (values: HoldingRowFormValues) => {
      const dbValues = fromForm(values, initial.accountId);
      if (onValidateSubmit) {
        const err = onValidateSubmit(dbValues);
        if (err) {
          form.setError('targetAllocationPctPercent', { type: 'manual', message: err });
          return;
        }
      }
      await onSave(dbValues);
      form.reset(values);
    },
  );

  // The target check's message is about the account it ran against. The row
  // now stays mounted through an account pick (v1.8.0 O1), so that message
  // goes when the account changes; what the user typed stays, and the next
  // submit checks it against the account the picker shows.
  useEffect(() => {
    form.clearErrors('targetAllocationPctPercent');
  }, [form, initial.accountId]);

  return (
    <form
      onSubmit={form.handleSubmit(onValid)}
      className="grid grid-cols-12 gap-2 items-center py-2 border-b last:border-b-0"
    >
      <div className="col-span-2">
        <Input
          aria-label="ticker"
          placeholder="VTI"
          {...form.register('ticker', {
            setValueAs: (v) => (typeof v === 'string' ? v.toUpperCase() : v),
          })}
        />
      </div>
      <div className="col-span-2">
        <NumberInput
          aria-label="shares"
          step="any"
          placeholder="shares"
          className="tabular-nums"
          {...form.register('shareCount', { valueAsNumber: true })}
        />
      </div>
      <div className="col-span-2">
        <NumberInput
          aria-label={
            allowMarginHint
              ? 'target allocation (%) — margin allowed, sum can exceed 100%'
              : 'target allocation (%)'
          }
          step="any"
          // "%" not "30": with a visible Target % title above the column, a
          // numeric placeholder reads like a prefilled value (W19 polish).
          placeholder="%"
          className="tabular-nums"
          {...form.register('targetAllocationPctPercent', { setValueAs: nullableNumber })}
        />
      </div>
      <div className="col-span-2">
        <NumberInput
          aria-label="cost basis"
          step="any"
          placeholder="cost basis"
          className="tabular-nums"
          {...form.register('costBasis', { setValueAs: nullableNumber })}
        />
      </div>
      <div className="col-span-4 flex justify-end gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={submitting || !form.formState.isDirty}
        >
          {saveLabel}
        </Button>
        {onDelete && (
          <Button type="button" size="sm" variant="destructive" onClick={onDelete}>
            Delete
          </Button>
        )}
      </div>
      {(Object.keys(form.formState.errors).length > 0 || submitError) && (
        <div
          role="alert"
          className="col-span-12 mt-1 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive-soft-foreground"
        >
          {submitError ? (
            <div>Couldn’t save — {submitError}. Your changes are still on this row; try again.</div>
          ) : (
            // W10 M44: humanized messages (custom ones — like the >100% margin
            // guard — pass through), no raw RHF keys in a monospace pane.
            <ul className="list-disc pl-5">
              {Object.entries(form.formState.errors).map(([field, err]) => (
                <li key={field}>
                  {humanizeZodMessage((err as { message?: string })?.message)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
