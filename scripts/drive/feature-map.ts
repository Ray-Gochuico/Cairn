import type { Profile } from './args';

export type SidebarGroup = 'Overview' | 'Money' | 'Planning' | 'System';

export interface Feature {
  id: string;
  name: string;
  route: string;
  profile: Profile;
  sidebar: { group: SidebarGroup; link: string } | null;
  reach: readonly string[];
  checks: readonly string[];
  sources: readonly string[];
  aliases?: readonly string[];
}

export const FEATURES: readonly Feature[] = [
  {
    id: 'dashboard',
    name: 'Dashboard',
    route: '/',
    profile: 'seed',
    sidebar: { group: 'Overview', link: 'Dashboard' },
    reach: ['open /net-worth', 'click Dashboard'],
    checks: ['expect-text Hi, Sample Household', 'expect-text Total assets'],
    sources: ['src/pages/Dashboard.tsx', 'src/components/dashboard'],
  },
  {
    id: 'spending',
    name: 'Spending',
    route: '/spending',
    profile: 'seed',
    sidebar: { group: 'Money', link: 'Spending' },
    reach: ['open /spending'],
    checks: ['expect-text Green Basket Market', 'expect-text Top merchants'],
    sources: ['src/pages/Spending.tsx', 'src/components/spending', 'src/domain/transactions.ts'],
  },
];

export const FEATURE_BY_ID: ReadonlyMap<string, Feature> = new Map(FEATURES.map((f) => [f.id, f]));
