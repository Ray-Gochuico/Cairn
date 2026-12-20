import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import PaycheckCalculator from '@/pages/calculators/PaycheckCalculator';
import { PaycheckCard } from '@/pages/calculators/PaycheckCard';
import { computePaycheck, type PaycheckResult } from '@/lib/calculators/paycheck';
import { __resetScenarioAssumptionsForTests } from '@/lib/calculators/use-scenario-assumptions';
import { formatCurrency } from '@/lib/format';
import { useDependentsStore } from '@/stores/dependents-store';
import { useHouseholdStore } from '@/stores/household-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useTaxRulesStore } from '@/stores/tax-rules-store';
import { FilingStatus } from '@/types/enums';
import type { Household, Person, TaxRule } from '@/types/schema';
import { makeDependent, makeHousehold, makePerson } from '../factories';

vi.mock('@/lib/calculators/paycheck', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/calculators/paycheck')>();
  return { ...original, computePaycheck: vi.fn(original.computePaycheck) };
});

const SEEDED_2026_FEDERAL_MFJ = [
  { min: 0, max: 24800, rate: 0.1 },
  { min: 24800, max: 100800, rate: 0.12 },
  { min: 100800, max: 211400, rate: 0.22 },
  { min: 211400, max: 403550, rate: 0.24 },
  { min: 403550, max: 512450, rate: 0.32 },
  { min: 512450, max: 768700, rate: 0.35 },
  { min: 768700, max: null, rate: 0.37 },
];
const SEEDED_2026_CALIFORNIA_MFJ = [
  { min: 0, max: 22158, rate: 0.01 },
  { min: 22158, max: 52528, rate: 0.02 },
  { min: 52528, max: 82904, rate: 0.04 },
  { min: 82904, max: 115084, rate: 0.06 },
  { min: 115084, max: 145448, rate: 0.08 },
  { min: 145448, max: 742958, rate: 0.093 },
  { min: 742958, max: 891542, rate: 0.103 },
  { min: 891542, max: 1000000, rate: 0.113 },
  { min: 1000000, max: 1485906, rate: 0.123 },
  { min: 1485906, max: null, rate: 0.133 },
];

const RULES: TaxRule[] = Object.values(FilingStatus).flatMap((filingStatus, i) => {
  const rule = (
    n: number,
    jurisdictionType: TaxRule['jurisdictionType'],
    jurisdictionCode: string,
    brackets: TaxRule['brackets'],
    standardDeduction: number,
  ): TaxRule => ({ id: i * 10 + n, year: 2026, jurisdictionType, jurisdictionCode, filingStatus, brackets, standardDeduction });
  return [
    rule(1, 'FEDERAL', 'US', SEEDED_2026_FEDERAL_MFJ, 32200),
    rule(2, 'STATE', 'CA', SEEDED_2026_CALIFORNIA_MFJ, 11080),
    rule(3, 'STATE', 'TX', [{ min: 0, max: null, rate: 0 }], 0),
    rule(4, 'STATE', 'NY', [{ min: 0, max: null, rate: 0.055 }], 16050),
    rule(5, 'CITY', 'NY_NYC', [{ min: 0, max: null, rate: 0.03876 }], 0),
  ];
});

interface Profile {
  persons: Person[];
  household?: Partial<Household>;
  children?: number;
  barSalaries?: Record<number, number>;
}

function prime({ persons, household, children = 0, barSalaries = {} }: Profile) {
  useHouseholdStore.setState({
    household: makeHousehold({ filingStatus: FilingStatus.MFJ, ...household }), isLoading: false, error: null,
  });
  usePersonsStore.setState({ persons, isLoading: false, error: null });
  useDependentsStore.setState({
    dependents: Array.from({ length: children }, (_, i) => makeDependent({ id: i + 1 })), isLoading: false, error: null,
  });
  useTaxRulesStore.setState({ year: 2026, items: RULES, isLoading: false, error: null });
  sessionStorage.setItem('calc-scenario:salaries', JSON.stringify(barSalaries));
  __resetScenarioAssumptionsForTests();
}

const worked = () => vi.mocked(computePaycheck).mock.results.at(-1)!.value as PaycheckResult;

const SHARED = [
  'gross', 'pretax401k', 'pretaxHealth', 'pretaxDcfsa', 'pretaxHsa', 'pretaxTotal', 'federal',
  'ss', 'medicare', 'additionalMedicare', 'fica', 'stateTax', 'cityTax', 'takeHome',
] as const;
const toTheCent = (r: PaycheckResult) => Object.fromEntries(SHARED.map((k) => [k, r[k].toFixed(2)]));

interface Figures { toTheCent: Record<string, string>; shown: Record<string, string> }

async function readCard(period?: 'Annual'): Promise<Figures> {
  render(<MemoryRouter><PaycheckCard /></MemoryRouter>);
  const headline = await screen.findByTestId('paycheck-takehome');
  if (period) {
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Period' }));
    await user.click(await screen.findByRole('option', { name: period }));
  }
  const value = (label: HTMLElement) =>
    label.closest('div.text-muted-foreground')!.nextElementSibling!.textContent!;
  const shown = {
    gross: value(screen.getByText('Gross')),
    federal: value(screen.getByText('Estimated federal tax')),
    state: value(screen.getByText('Estimated state tax')),
    city: value(screen.getByText('Estimated city tax')),
    pretax: formatCurrency(worked().pretaxTotal / (period ? 1 : 12)),
    takeHome: headline.textContent!.split(' ')[0],
  };
  const figures = { toTheCent: toTheCent(worked()), shown };
  cleanup();
  return figures;
}

function pageFigures(): Figures {
  const panel = within(screen.getByText('Estimated take-home pay').parentElement!.parentElement!);
  const value = (label: string) => {
    const text = panel.getByText(label).closest('.grid')!.querySelector('.tabular-nums')!.textContent!;
    return text.startsWith('(no ') ? '$0' : text.replace('–', '');
  };
  return {
    toTheCent: toTheCent(worked()),
    shown: {
      gross: value('Gross pay'),
      federal: value('Estimated federal tax'),
      state: value('State income tax'),
      city: value('Local / city tax'),
      pretax: value('Pre-tax deductions'),
      takeHome: value('Take-home pay'),
    },
  };
}

async function openPage() {
  render(<MemoryRouter><PaycheckCalculator /></MemoryRouter>);
  await screen.findByTestId('paycheck-calc-takehome');
}

const box401k = () => screen.getByRole('spinbutton', { name: 'Pre-tax 401(k) contribution (% of gross)' });
const boxHsa = () => screen.getByRole('spinbutton', { name: 'HSA contribution ($/month)' });

async function type(box: HTMLElement, text: string) {
  const user = userEvent.setup();
  await user.clear(box);
  await user.type(box, text);
}

const AVERY = makePerson({ id: 1, name: 'Avery', annualSalaryPretax: 180_000, pretax401kPct: 0.1 });
const JORDAN = makePerson({ id: 2, name: 'Jordan', annualSalaryPretax: 145_000, pretax401kPct: 0.08 });
const SAMPLE: Profile = { persons: [AVERY, JORDAN], children: 1 };
const ONE_OVER_THE_CAP: Profile = {
  persons: [
    { ...AVERY, annualSalaryPretax: 150_000, pretax401kPct: 0.2 },
    { ...JORDAN, annualSalaryPretax: 90_000, pretax401kPct: 0 },
  ],
  children: 1,
};
const ONE_NOT_ELIGIBLE: Profile = {
  persons: [
    { ...AVERY, pretax401kPct: 0.08, healthInsuranceMonthlyPremium: 250, hsaMonthlyContribution: 300, hsaEligible: true },
    { ...JORDAN, healthInsuranceMonthlyPremium: 125, hsaMonthlyContribution: 200 },
  ],
  children: 1,
};

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(computePaycheck).mockClear();
});

afterEach(() => {
  sessionStorage.clear();
  __resetScenarioAssumptionsForTests();
});

describe('PaycheckCalculator — with nothing edited, every figure it shares with the Paycheck card is the card’s', () => {
  const BY_HAND: Array<[string, Profile, { pretax: string; monthly: string; annual: string }]> = [
    ['two earners at 10% and 8%', SAMPLE, { pretax: '$29,600', monthly: '$16,848', annual: '$202,179' }],
    ['one earner over the 401(k) cap, the other at 0%', ONE_OVER_THE_CAP, { pretax: '$24,500', monthly: '$12,958', annual: '$155,502' }],
    ['one earner at 7.5%', { persons: [{ ...AVERY, pretax401kPct: 0.075 }], children: 1 }, { pretax: '$13,500', monthly: '$10,536', annual: '$126,429' }],
    ['HSA dollars of a person who is not eligible beside one who is', ONE_NOT_ELIGIBLE, { pretax: '$34,100', monthly: '$16,598', annual: '$199,178' }],
    ['a salary changed in the calculators’ bar', { ...SAMPLE, barSalaries: { 2: 320_000 } }, { pretax: '$42,500', monthly: '$25,167', annual: '$301,999' }],
  ];

  it.each(BY_HAND)('%s', async (_name, profile, { pretax, monthly, annual }) => {
    prime(profile);
    const cardMonthly = await readCard();
    const cardAnnual = await readCard('Annual');
    expect(cardMonthly.shown.takeHome).toBe(monthly);
    expect(cardAnnual.shown).toMatchObject({ pretax, takeHome: annual });

    await openPage();
    expect(pageFigures()).toEqual(cardMonthly);
    await userEvent.click(screen.getByRole('button', { name: 'Annual' }));
    expect(pageFigures()).toEqual(cardAnnual);
    expect(screen.getByRole('button', { name: 'Reset to my data' })).toBeDisabled();
  });

  it.each<[string, Profile]>([
    ['dependent-care and HSA dollars over the caps', {
      persons: [
        { ...AVERY, dependentCareFsaMonthly: 500, hsaMonthlyContribution: 500, hsaEligible: true },
        { ...JORDAN, dependentCareFsaMonthly: 400, hsaMonthlyContribution: 600, hsaEligible: true },
      ],
      children: 2,
    }],
    ['HSA dollars and nobody eligible', {
      persons: [{ ...AVERY, hsaMonthlyContribution: 300 }, { ...JORDAN, hsaMonthlyContribution: 200 }],
    }],
    ['an hourly earner with no salary saved', {
      persons: [{ ...AVERY, annualSalaryPretax: 0, pretax401kPct: 0.05, employmentType: 'HOURLY', hourlyRate: 40 }, JORDAN],
    }],
    ['a percentage of three decimals', { persons: [{ ...AVERY, annualSalaryPretax: 123_457, pretax401kPct: 0.07125 }], household: { filingStatus: FilingStatus.SINGLE } }],
    ['married filing separately in New York City', { persons: SAMPLE.persons, household: { filingStatus: FilingStatus.MFS, state: 'NY', city: 'NY_NYC' } }],
    ['a state with no income tax', { persons: SAMPLE.persons, household: { state: 'TX' } }],
  ])('%s', async (_name, profile) => {
    prime(profile);
    const card = await readCard();
    await openPage();
    expect(pageFigures()).toEqual(card);
  });

  it('percentages saved while the page is open, with the same blend', async () => {
    prime(ONE_OVER_THE_CAP);
    await openPage();
    expect(worked().pretax401k).toBe(24_500);
    act(() => usePersonsStore.setState({ persons: ONE_OVER_THE_CAP.persons.map((p) => ({ ...p, pretax401kPct: 0.125 })) }));
    expect(box401k()).toHaveValue(12.5);
    expect(worked().pretax401k).toBe(30_000);
    const page = pageFigures();
    cleanup();
    expect(page).toEqual(await readCard());
  });

  it('forty households made up of odd salaries, percentages and dollars', async () => {
    let seed = 15;
    const upTo = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % (n + 1);
    };
    const pick = <T,>(of: readonly T[]) => of[upTo(of.length - 1)];
    for (let i = 0; i < 40; i++) {
      const profile: Profile = {
        persons: [AVERY, JORDAN].slice(0, 1 + upTo(1)).map((p) => ({
          ...p,
          annualSalaryPretax: upTo(400_000),
          pretax401kPct: upTo(300) / 1000,
          healthInsuranceMonthlyPremium: upTo(900),
          dependentCareFsaMonthly: pick([0, 0, 250, 500]),
          hsaMonthlyContribution: upTo(600),
          hsaEligible: upTo(1) === 1,
        })),
        household: { filingStatus: pick(Object.values(FilingStatus)), state: pick(['CA', 'TX', 'NY']), city: null },
        children: upTo(2),
      };
      prime(profile);
      const card = await readCard();
      await openPage();
      expect(pageFigures(), JSON.stringify(profile)).toEqual(card);
      cleanup();
    }
  }, 60_000);
});

describe('PaycheckCalculator — its one household 401(k) box', () => {
  it.each([
    [[0.1, 0.08], 9.11],
    [[0.08, 0.08], 8],
    [[0.075], 7.5],
    [[0.07333], 7.33],
    [[0, 0], 0],
  ])('earners at %j: it shows the blend, %d, in at most two decimals', async (percents, shown) => {
    prime({ persons: percents.map((pretax401kPct, i) => ({ ...[AVERY, JORDAN][i], pretax401kPct })) });
    await openPage();
    expect(box401k()).toHaveValue(shown);
  });

  it.each<[string, string, Profile, string, string, number]>([
    ['the gross', 'Gross pay ($/yr)', SAMPLE, '400000', '$36,431', 36_430.77],
    ['the gross, with one earner over the cap', 'Gross pay ($/yr)', ONE_OVER_THE_CAP, '480000', '$24,500', 24_500],
    ['the gross, with one earner no longer over it', 'Gross pay ($/yr)', ONE_OVER_THE_CAP, '120000', '$15,000', 15_000],
    ['the state', 'State', SAMPLE, 'TX', '$29,600', 29_600],
    ['the health premium', 'Health premium ($/mo)', SAMPLE, '500', '$35,600', 35_600],
    ['the dependents', 'Dependents', SAMPLE, '3', '$29,600', 29_600],
  ])('%s edited: each earner’s own percentage applies to their share of the gross, each capped', async (_box, label, profile, text, shown, pretax) => {
    prime(profile);
    await openPage();
    await type(screen.getByLabelText(label), text);
    await userEvent.click(screen.getByRole('button', { name: 'Annual' }));
    expect(pageFigures().shown.pretax).toBe(shown);
    expect(worked().pretaxTotal).toBeCloseTo(pretax, 2);
  });

  it.each<[string, Profile, string, number]>([
    ['20', SAMPLE, '$49,000', 49_000],
    ['10', ONE_OVER_THE_CAP, '$24,000', 24_000],
    ['5.5', SAMPLE, '$17,875', 17_875],
    ['0', SAMPLE, '$0', 0],
  ])('%s percent typed into it applies to every earner, each capped', async (text, profile, shown, pretax) => {
    prime(profile);
    await openPage();
    await type(box401k(), text);
    await userEvent.click(screen.getByRole('button', { name: 'Annual' }));
    expect(pageFigures().shown.pretax).toBe(shown);
    expect(worked().pretax401k).toBeCloseTo(pretax, 2);
  });

  it('a typed percentage still applies after another box is edited', async () => {
    prime(SAMPLE);
    await openPage();
    await type(box401k(), '5');
    await type(screen.getByLabelText('Gross pay ($/yr)'), '400000');
    expect(worked().pretax401k).toBeCloseTo(20_000, 2);
  });

  it('"Reset to my data", and the shown percentage typed back, return to the card’s figures', async () => {
    prime(SAMPLE);
    const card = await readCard();
    await openPage();
    await type(box401k(), '20');
    expect(pageFigures()).not.toEqual(card);
    await userEvent.click(screen.getByRole('button', { name: 'Reset to my data' }));
    expect(box401k()).toHaveValue(9.11);
    expect(pageFigures()).toEqual(card);

    await type(box401k(), '20');
    await type(box401k(), '9.11');
    expect(screen.getByRole('button', { name: 'Reset to my data' })).toBeDisabled();
    expect(pageFigures()).toEqual(card);
  });

  it('with no salary saved, a gross typed in is one earner’s, at the first person’s percentage', async () => {
    prime({ persons: [{ ...AVERY, annualSalaryPretax: 0 }, { ...JORDAN, annualSalaryPretax: 0 }] });
    await openPage();
    expect(box401k()).toHaveValue(10);
    await type(screen.getByLabelText('Gross pay ($/yr)'), '100000');
    expect(worked()).toMatchObject({ gross: 100_000, pretax401k: 10_000, ss: 6_200 });
  });
});

describe('PaycheckCalculator — its HSA box', () => {
  it('starts from the dollars of the persons who are eligible, and what is typed counts for the household', async () => {
    prime(ONE_NOT_ELIGIBLE);
    await openPage();
    expect(boxHsa()).toHaveValue(300);
    expect(worked().pretaxHsa).toBe(3_600);
    await type(boxHsa(), '500');
    expect(worked().pretaxHsa).toBe(6_000);
  });

  it('starts at 0 when nobody is eligible, and dollars typed in still deduct nothing', async () => {
    prime({ persons: [{ ...AVERY, hsaMonthlyContribution: 300 }, JORDAN] });
    await openPage();
    expect(boxHsa()).toHaveValue(0);
    await type(boxHsa(), '500');
    expect(worked().pretaxHsa).toBe(0);
  });
});

describe('PaycheckCalculator — the boxes whose sums now go through the card’s function do what they did', () => {
  const pretax = () => worked().pretaxTotal;

  it('a dependent typed in lifts the HSA limit from one person’s to a family’s', async () => {
    prime({ persons: [{ ...AVERY, pretax401kPct: 0, hsaMonthlyContribution: 500, hsaEligible: true }] });
    await openPage();
    expect(pretax()).toBe(4_400);
    await type(screen.getByLabelText('Dependents'), '1');
    expect(pretax()).toBe(6_000);
  });

  it('a filing status picked moves the limit on the dependent-care dollars saved for both earners', async () => {
    prime({ persons: [AVERY, JORDAN].map((p) => ({ ...p, pretax401kPct: 0, dependentCareFsaMonthly: 500 })) });
    await openPage();
    expect(pretax()).toBe(7_500);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Filing status' }));
    await user.click(await screen.findByRole('option', { name: 'Married filing separately' }));
    expect(pretax()).toBe(3_750);
  });

  it('health FSA dollars typed in come on top of the health premium, up to their own limit', async () => {
    prime({ persons: [{ ...AVERY, pretax401kPct: 0, healthInsuranceMonthlyPremium: 100 }] });
    await openPage();
    const fsa = screen.getByRole('spinbutton', { name: 'Health FSA contribution ($/month)' });
    await type(fsa, '200');
    expect(pretax()).toBe(3_600);
    await type(fsa, '400');
    expect(pretax()).toBe(4_600);
  });
});
