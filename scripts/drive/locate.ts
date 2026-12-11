import type { Locator, Page } from '@playwright/test';

export type AriaRole = Parameters<Page['getByRole']>[0];

export interface Scope {
  kind: 'dialog' | 'main' | 'page';
  label: string;
  root: Locator;
  modal: boolean;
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

export const FIELD_ROLES: readonly AriaRole[] = ['textbox', 'spinbutton', 'searchbox', 'combobox'];

export const CHOICE_ROLES: readonly AriaRole[] = ['combobox', 'listbox', 'radiogroup', 'tablist'];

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

export async function scopesOf(page: Page): Promise<Scope[]> {
  const main = page.locator('main').filter({ visible: true });
  const pageScopes: Scope[] = [
    ...((await main.count()) > 0 ? [{ kind: 'main' as const, label: 'the main area', root: main.first(), modal: false }] : []),
    { kind: 'page', label: 'the page', root: page.locator('body'), modal: false },
  ];
  const dialogs = page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true });
  const count = await dialogs.count();
  if (count === 0) return pageScopes;
  const top = dialogs.nth(count - 1);
  const facts = await top
    .evaluate((el) => {
      const labelledBy = el.getAttribute('aria-labelledby');
      const byId = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .join(' ')
        : '';
      const heading = el.querySelector('h1, h2, h3, [role="heading"]')?.textContent ?? '';
      const name = (el.getAttribute('aria-label') || byId || heading).replace(/\s+/g, ' ').trim();
      return { name, modal: el.getAttribute('aria-modal') === 'true' };
    })
    .catch(() => ({ name: '', modal: false }));
  const dialog: Scope = {
    kind: 'dialog',
    label: facts.name ? `dialog "${facts.name}"` : 'the open dialog',
    root: top,
    modal: facts.modal,
  };
  return facts.modal ? [dialog] : [dialog, ...pageScopes];
}

async function describeCandidates(locator: Locator, count: number): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < Math.min(count, 6); i++) {
    const text = await locator
      .nth(i)
      .evaluate((el) => {
        const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
        const role = el.getAttribute('role') || el.tagName.toLowerCase();
        const name = clean(el.getAttribute('aria-label') || el.textContent);
        const row = el.parentElement?.closest('[role="row"], tr, li, [role="listitem"]');
        if (row) return `${role} "${name}" in the row "${clean(row.textContent)}"`;
        let holder = el.parentElement;
        while (holder && holder !== document.body) {
          const heading = Array.from(holder.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).find(
            (h) => !el.contains(h) && !h.contains(el),
          );
          if (heading) return `${role} "${name}" under "${clean(heading.textContent)}"`;
          holder = holder.parentElement;
        }
        return `${role} "${name}"`;
      })
      .catch(() => 'an element that went away');
    out.push(`#${i + 1} ${text}`);
  }
  if (count > 6) out.push(`and ${count - 6} more`);
  return out;
}

export async function findOne(
  page: Page,
  name: string,
  finder: Finder,
  timeoutMs: number,
  options: { visibleOnly?: boolean; nth?: number } = {},
): Promise<Found> {
  const visibleOnly = options.visibleOnly ?? true;
  const deadline = Date.now() + timeoutMs;
  let last: Found = { kind: 'none', where: 'the page', scopes: [] };
  for (;;) {
    last = await findOnce(page, name, finder, visibleOnly, options.nth);
    if (last.kind === 'one' || Date.now() >= deadline) return last;
    await page.waitForTimeout(POLL_MS);
  }
}

async function findOnce(
  page: Page,
  name: string,
  finder: Finder,
  visibleOnly: boolean,
  nth: number | undefined,
): Promise<Found> {
  const scopes = await scopesOf(page);
  for (const tier of tiersFor(name)) {
    for (const scope of scopes) {
      const matched = finder(scope.root, tier);
      const locator = visibleOnly ? matched.filter({ visible: true }) : matched;
      const count = await locator.count();
      if (count > 0 && nth !== undefined) {
        if (nth > count) return { kind: 'too-few', count, where: scope.label };
        return { kind: 'one', locator: locator.nth(nth - 1), where: scope.label, how: tier.how };
      }
      if (count === 1) return { kind: 'one', locator: locator.first(), where: scope.label, how: tier.how };
      if (count > 1) return { kind: 'many', candidates: await describeCandidates(locator, count), where: scope.label };
    }
  }
  return { kind: 'none', where: scopes[0].modal ? scopes[0].label : 'the page', scopes };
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
