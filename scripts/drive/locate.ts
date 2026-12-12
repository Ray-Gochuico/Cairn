import type { Locator, Page } from '@playwright/test';
import { LAYER_ATTR, REGION_ATTR, layerProbe, regionProbe, type LayerResult, type RegionResult } from './page-probes';

export type AriaRole = Parameters<Page['getByRole']>[0];

export interface Scope {
  kind: 'dialog' | 'main' | 'page' | 'region';
  label: string;
  root: Locator;
  modal: boolean;
  controls?: Locator;
}

export function behindNote(scope: Scope): string {
  if (!scope.modal) return '';
  const name = scope.label.match(/^dialog "(.*)"$/)?.[1];
  return ` (modal: the page behind ${name !== undefined ? `"${name}"` : 'it'} was not searched)`;
}

export function searchedIn(scope: Scope): string {
  return `${scope.label}${behindNote(scope)}`;
}

export async function markLayer(page: Page): Promise<LayerResult> {
  return page
    .locator('body')
    .evaluate(layerProbe, LAYER_ATTR)
    .catch((): LayerResult => ({ dialog: false, modal: false, name: '', why: '', popups: 0 }));
}

export interface Tier {
  how: 'exact' | 'any case' | 'start' | 'partial';
  match: string | RegExp;
  exact: boolean;
}

export type Finder = (root: Locator, tier: Tier) => Locator;

export type Found =
  | { kind: 'one'; locator: Locator; where: string; how: Tier['how'] }
  | { kind: 'many'; candidates: string[]; where: string }
  | { kind: 'too-few'; count: number; where: string }
  | { kind: 'none'; where: string; scopes: Scope[] };

export const CLICKABLE_ROLES: readonly AriaRole[] = [
  'button',
  'link',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'checkbox',
  'radio',
  'switch',
  'option',
  'treeitem',
  'combobox',
];

export const CHECKABLE_ROLES: readonly AriaRole[] = ['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio'];

export const FIELD_ROLES: readonly AriaRole[] = ['textbox', 'spinbutton', 'searchbox', 'combobox'];

export const CHOICE_ROLES: readonly AriaRole[] = ['combobox', 'listbox', 'radiogroup', 'tablist'];

export const NAMED_ROLES: ReadonlySet<string> = new Set([...CLICKABLE_ROLES, ...CHECKABLE_ROLES, ...FIELD_ROLES, ...CHOICE_ROLES, 'slider']);

export function controlLines(snapshot: string): string[] {
  return snapshot
    .split('\n')
    .map((line) => line.trim().replace(/^- /, '').replace(/:$/, ''))
    .filter((line) => NAMED_ROLES.has(line.split(/[\s:]/, 1)[0]));
}

const POLL_MS = 200;

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tiersFor(name: string): Tier[] {
  return [
    { how: 'exact', match: name, exact: true },
    { how: 'any case', match: new RegExp(`^\\s*${escapeRegex(name)}\\s*$`, 'i'), exact: false },
    { how: 'start', match: new RegExp(`^\\s*${escapeRegex(name)}`, 'i'), exact: false },
    { how: 'partial', match: name, exact: false },
  ];
}

export function byRoles(root: Locator, roles: readonly AriaRole[], tier: Tier): Locator {
  return roles
    .map((role) => root.getByRole(role, { name: tier.match, exact: tier.exact }))
    .reduce((all, next) => all.or(next));
}

export function summaries(root: Locator, tier: Tier): Locator {
  const text = typeof tier.match === 'string' ? (tier.exact ? new RegExp(`^\\s*${escapeRegex(tier.match)}\\s*$`) : tier.match) : tier.match;
  return root.locator('summary').filter({ hasText: text });
}

export function clickables(root: Locator, tier: Tier): Locator {
  return byRoles(root, CLICKABLE_ROLES, tier).or(summaries(root, tier));
}

export async function scopesOf(page: Page): Promise<Scope[]> {
  const main = page.locator('main').filter({ visible: true });
  const pageScopes: Scope[] = [
    ...((await main.count()) > 0 ? [{ kind: 'main' as const, label: 'the main area', root: main.first(), modal: false }] : []),
    { kind: 'page', label: 'the page', root: page.locator('body'), modal: false },
  ];
  const layer = await markLayer(page);
  if (!layer.dialog) return pageScopes;
  const root = page.locator(`[${LAYER_ATTR}="${layer.modal ? 'modal' : 'dialog'}"]`);
  const dialog: Scope = {
    kind: 'dialog',
    label: layer.name ? `dialog "${layer.name}"` : 'the open dialog',
    root,
    modal: layer.modal,
    ...(layer.popups > 0 ? { controls: page.locator(`[${LAYER_ATTR}="modal"], [${LAYER_ATTR}="popup"]`) } : {}),
  };
  return layer.modal ? [dialog] : [dialog, ...pageScopes];
}

export type RegionFound = { ok: true; scope: Scope; note: string; warning: string | null } | { ok: false; problem: string; next: string };

let regionCounter = 0;

export async function resolveRegion(page: Page, name: string, timeoutMs: number): Promise<RegionFound> {
  regionCounter += 1;
  const token = `r${process.pid}-${regionCounter}`;
  const deadline = Date.now() + timeoutMs;
  let last: RegionResult = { status: 'none', near: [] };
  for (;;) {
    await markLayer(page);
    last = await page
      .locator('body')
      .evaluate(regionProbe, { mode: 'mark' as const, name, attr: REGION_ATTR, token, layerAttr: LAYER_ATTR })
      .catch((): RegionResult => ({ status: 'none', near: [] }));
    if (last.status === 'one') {
      const label = `${last.kind} "${last.label}"`;
      const shownLine = last.first.length > 50 ? `${last.first.slice(0, 47)}...` : last.first;
      const warning =
        last.line > 1
          ? `the region "${name}" was found by the ${last.line === 2 ? '2nd' : '3rd'} line of ${label} ("${shownLine}"), not by its first line; the step used that ${last.kind}. If you meant another box, name it by its own first line.`
          : null;
      return {
        ok: true,
        scope: { kind: 'region', label, root: page.locator(`[${REGION_ATTR}="${token}"]`), modal: false },
        note: last.how === 'exact' ? '' : ` (the region name is a ${last.how} match)`,
        warning,
      };
    }
    if (Date.now() >= deadline) break;
    await page.waitForTimeout(POLL_MS);
  }
  if (last.status === 'many') {
    return {
      ok: false,
      problem: `Several regions match "${name}": ${last.candidates.join('; ')}.`,
      next: 'Use a longer region name, as the region shows it, so only one matches. Run snapshot to see the names.',
    };
  }
  const near = last.status === 'none' && last.near.length > 0 ? ` Regions with a similar name: ${last.near.join(', ')}.` : '';
  return {
    ok: false,
    problem: `No card, row, list item, section or dialog is named "${name}" here.${near}`,
    next: 'Name the region by its title or first line as it shows on screen. To check text that holds the word in, quote the whole text instead.',
  };
}

async function describeCandidates(locator: Locator, count: number): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < Math.min(count, 6); i++) {
    const item = locator.nth(i);
    const own =
      (await accessibleName(item)) ??
      (await item
      .evaluate((el) => {
        const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
        const role = el.getAttribute('role') || el.tagName.toLowerCase();
        return `${role} "${clean(el.getAttribute('aria-label') || el.textContent)}"`;
      })
      .catch(() => 'an element that went away'));
    const region = await item.evaluate(regionProbe, { mode: 'describe' as const, name: '', attr: REGION_ATTR, token: '', layerAttr: LAYER_ATTR }).catch(() => null);
    const holder = region !== null && region.status === 'described' ? region.text : null;
    const heading =
      holder === null
        ? await item
            .evaluate((el) => {
              let holderEl = el.parentElement;
              while (holderEl && holderEl !== document.body) {
                const found = Array.from(holderEl.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).find(
                  (h) => !el.contains(h) && !h.contains(el),
                );
                if (found) return (found.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
                holderEl = holderEl.parentElement;
              }
              return null;
            })
            .catch(() => null)
        : null;
    const where = holder !== null ? ` in ${holder}` : heading !== null ? ` under "${heading}"` : '';
    out.push(`#${i + 1} ${own}${where}`);
  }
  if (count > 6) out.push(`and ${count - 6} more`);
  return out;
}

export interface FindOptions {
  visibleOnly?: boolean;
  nth?: number;
  scopes?: Scope[];
  wholeName?: boolean;
}

export async function findOne(page: Page, name: string, finder: Finder, timeoutMs: number, options: FindOptions = {}): Promise<Found> {
  const visibleOnly = options.visibleOnly ?? true;
  const deadline = Date.now() + timeoutMs;
  let last: Found = { kind: 'none', where: 'the page', scopes: [] };
  for (;;) {
    last = await findOnce(page, name, finder, visibleOnly, options.nth, options.scopes, options.wholeName ?? false);
    if (last.kind === 'one' || Date.now() >= deadline) return last;
    await page.waitForTimeout(POLL_MS);
  }
}

export async function partialCandidates(page: Page, name: string, finder: Finder, scopes: Scope[] | undefined): Promise<string[]> {
  const loose = await findOnce(page, name, finder, true, undefined, scopes, false);
  if (loose.kind === 'one') return (await describeCandidates(loose.locator, 1)).map((c) => c.replace(/^#1 /, ''));
  if (loose.kind === 'many') return loose.candidates;
  return [];
}

async function findOnce(
  page: Page,
  name: string,
  finder: Finder,
  visibleOnly: boolean,
  nth: number | undefined,
  fixed: Scope[] | undefined,
  wholeName: boolean,
): Promise<Found> {
  const scopes = fixed ?? (await scopesOf(page));
  for (const tier of tiersFor(name).filter((t) => !wholeName || t.how === 'exact' || t.how === 'any case')) {
    for (const scope of scopes) {
      const matched = finder(scope.controls ?? scope.root, tier);
      const locator = visibleOnly ? matched.filter({ visible: true }) : matched;
      const count = await locator.count();
      const where = searchedIn(scope);
      if (count > 0 && nth !== undefined) {
        if (nth > count) return { kind: 'too-few', count, where };
        return { kind: 'one', locator: locator.nth(nth - 1), where, how: tier.how };
      }
      if (count === 1) return { kind: 'one', locator: locator.first(), where, how: tier.how };
      if (count > 1) return { kind: 'many', candidates: await describeCandidates(locator, count), where };
    }
  }
  return { kind: 'none', where: scopes[0].modal || scopes[0].kind === 'region' ? searchedIn(scopes[0]) : 'the page', scopes };
}

const SNAPSHOT_LINE = /^\s*- (\w+) "((?:[^"\\]|\\.)*)"/;

export async function accessibleName(locator: Locator): Promise<string | null> {
  const text = await locator.ariaSnapshot({ timeout: 1000 }).catch(() => '');
  const first = text.split('\n')[0] ?? '';
  const match = first.replace(/^- '?/, '- ').match(SNAPSHOT_LINE);
  return match ? `${match[1]} "${match[2]}"` : null;
}

export async function namesNear(scopes: readonly Scope[], roles: readonly string[], target: string): Promise<string[]> {
  const words = target
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length > 2);
  const found: string[] = [];
  for (const scope of scopes.slice(-1)) {
    const text = await scope.root.ariaSnapshot({ timeout: 2000 }).catch(() => '');
    for (const line of text.split('\n')) {
      const match = line.match(SNAPSHOT_LINE);
      if (!match || !roles.includes(match[1])) continue;
      const name = match[2];
      const lower = name.toLowerCase();
      if (words.some((w) => lower.includes(w)) || lower.includes(target.toLowerCase())) {
        const entry = `${match[1]} "${name}"`;
        if (!found.includes(entry)) found.push(entry);
      }
    }
  }
  return found.slice(0, 8);
}
