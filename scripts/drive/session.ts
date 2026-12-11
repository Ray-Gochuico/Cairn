import { chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Profile } from './args';
import { appConsole, formatConsole, type ConsoleEntry } from './console-noise';
import { FEATURE_BY_ID } from './feature-map';
import {
  CHOICE_ROLES,
  CLICKABLE_ROLES,
  FIELD_ROLES,
  accessibleName,
  byRoles,
  findOne,
  namesNear,
  scopesOf,
  tiersFor,
  type Found,
} from './locate';
import { DEV_STAMP_PATH } from '../dev-servers';
import { DriveEnvironmentError } from './server';
import { formatRows, queryCopy, readSavedDatabase } from './shim-db';
import { parseStep, type Step } from './steps';
import { DRIVE_TREE, invocationDir, shown } from './tree';

export const EXPECT_TIMEOUT_MS = 5_000;
export const BOOT_TIMEOUT_MS = 90_000;
export const DEFAULT_VIEWPORT = { width: 1280, height: 800 } as const;
const PRINTED_ROWS = 50;
const EXCERPT_LINES = 30;
const QUIET_MS = 300;
const QUIET_CAP_MS = 5_000;
const POLL_MS = 100;
const MUTATIONS = '__cairnDriveMutations';

export interface SessionOptions {
  baseUrl: string;
  out: string;
  profile: Profile;
  clock: Date | null;
  headed: boolean;
  video: boolean;
  timeoutMs: number;
}

export type StepOutcome = { ok: true; summary: string; details?: string[] } | { ok: false; problem: string; next: string };

export interface FailureEvidence {
  at: string;
  where: string;
  excerpt: string[];
  screenshot: string | null;
  snapshotFile: string | null;
}

const pass = (summary: string, details?: string[]): StepOutcome => ({ ok: true, summary, details });
const fail = (problem: string, next: string): StepOutcome => ({ ok: false, problem, next });

const quote = (text: string) => `"${text}"`;
const seconds = (ms: number) => `${Math.round(ms / 100) / 10} s`;

function pad(index: number): string {
  return String(index).padStart(2, '0');
}

function pushRoute(target: string): void {
  const state = window.history.state as { idx?: unknown } | null;
  const idx = state && typeof state.idx === 'number' ? state.idx + 1 : 0;
  window.history.pushState({ usr: null, key: Math.random().toString(36).slice(2, 10), idx }, '', target);
  window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
}

function countMutations(key: string): void {
  let count = 0;
  Object.defineProperty(window, key, { get: () => count, configurable: true });
  new MutationObserver(() => {
    count += 1;
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}

function mutationsSoFar(key: string): number {
  return (window as unknown as Record<string, number | undefined>)[key] ?? 0;
}

async function clearAppStorage(): Promise<void> {
  localStorage.clear();
  sessionStorage.clear();
  const databases = await indexedDB.databases();
  await Promise.all(
    databases.map(
      (database) =>
        new Promise<void>((resolve) => {
          if (!database.name) return resolve();
          const request = indexedDB.deleteDatabase(database.name);
          request.onsuccess = () => resolve();
          request.onerror = () => resolve();
          request.onblocked = () => resolve();
        }),
    ),
  );
}

function settled(): boolean {
  const root = document.getElementById('root');
  return !!root && root.childElementCount > 0 && !document.querySelector('[role="status"][aria-label="Loading page"]');
}

function describeElement(el: Element): string {
  const implicit: Record<string, string> = { a: 'link', button: 'button', select: 'combobox', textarea: 'textbox' };
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute('type') ?? '').toLowerCase();
  const role =
    el.getAttribute('role') ??
    (tag === 'input' ? (type === 'checkbox' || type === 'radio' ? type : 'textbox') : (implicit[tag] ?? tag));
  const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return name ? `${role} "${name}"` : role;
}

function fieldKind(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea' || (el as HTMLElement).isContentEditable) return 'text';
  if (tag === 'select') return 'choice';
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') return 'toggle';
    if (type === 'file') return 'file';
    if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
    return 'text';
  }
  const role = el.getAttribute('role');
  if (role === 'combobox' || role === 'listbox' || role === 'radiogroup' || role === 'tablist') return 'choice';
  return 'other';
}

function choiceKind(el: Element): string {
  if (el.tagName.toLowerCase() === 'select') return 'native';
  const role = el.getAttribute('role');
  if (role === 'radiogroup') return 'radio';
  if (role === 'tablist') return 'tab';
  if (role === 'listbox') return 'listbox';
  return 'popup';
}

function activeDescription(): string {
  const el = document.activeElement;
  if (!el || el === document.body) return 'nothing in particular';
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute('role') ?? (tag === 'a' ? 'link' : tag === 'input' ? 'field' : tag);
  const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
  return name ? `${role} "${name}"` : role;
}

function isDarkNow(): boolean {
  return document.documentElement.classList.contains('dark');
}

function notFound(found: Extract<Found, { kind: 'none' }>, what: string, near: string[]): string {
  const similar = near.length > 0 ? ` Similar names here: ${near.join(', ')}.` : '';
  return `Nothing ${what} ${found.where}.${similar}`;
}

function ambiguous(found: Extract<Found, { kind: 'many' | 'too-few' }>, target: string, step: string): StepOutcome {
  if (found.kind === 'too-few') {
    return fail(
      `Only ${found.count} ${found.count === 1 ? 'thing' : 'things'} in ${found.where} ${found.count === 1 ? 'matches' : 'match'} ${quote(target)}.`,
      `Pick a number from #1 to #${found.count}, or run snapshot to see them.`,
    );
  }
  return fail(
    `Several things in ${found.where} match ${quote(target)}: ${found.candidates.join('; ')}.`,
    `Use the full, exact name, or pick one by its place in page order, such as: ${step} ${quote(target)} #2. Things that share a name are hard to tell apart for screen-reader users too, so the app may want distinct names.`,
  );
}

export class Session {
  readonly options: SessionOptions;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private loaded = false;
  private readonly consoleEntries: ConsoleEntry[] = [];
  private readonly inflight = new Set<unknown>();

  constructor(options: SessionOptions) {
    this.options = options;
  }

  private get p(): Page {
    if (this.page === null) throw new Error('The browser session is not open.');
    return this.page;
  }

  async start(): Promise<void> {
    try {
      this.browser = await chromium.launch({ headless: !this.options.headed });
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
      throw new DriveEnvironmentError(
        `Playwright could not start Chromium: ${message}. Install the browser with: npx playwright install chromium`,
      );
    }
    this.context = await this.browser.newContext({
      viewport: { ...DEFAULT_VIEWPORT },
      colorScheme: 'light',
      ...(this.options.video ? { recordVideo: { dir: path.join(this.options.out, '.video'), size: { ...DEFAULT_VIEWPORT } } } : {}),
    });
    if (this.options.clock !== null) await this.context.clock.install({ time: this.options.clock });
    await this.context.addInitScript(countMutations, MUTATIONS);
    this.page = await this.context.newPage();
    const origin = new URL(this.options.baseUrl).origin;
    this.page.on('request', (request) => {
      if (new URL(request.url()).origin === origin) this.inflight.add(request);
    });
    this.page.on('requestfinished', (request) => this.inflight.delete(request));
    this.page.on('requestfailed', (request) => this.inflight.delete(request));
    this.page.on('console', (message) => {
      const type = message.type();
      if (type !== 'error' && type !== 'warning') return;
      this.consoleEntries.push({ level: type, text: message.text(), url: message.location().url ?? '' });
    });
    this.page.on('pageerror', (error) => {
      this.consoleEntries.push({ level: 'pageerror', text: error.message, url: '' });
    });
  }

  async ensureLoaded(): Promise<void> {
    if (!this.loaded) await this.navigate('/');
  }

  async close(): Promise<string | null> {
    const video = this.page?.video() ?? null;
    await this.context?.close().catch(() => undefined);
    let saved: string | null = null;
    if (video !== null) {
      const target = path.join(this.options.out, 'run.webm');
      await video.saveAs(target);
      await video.delete();
      rmSync(path.join(this.options.out, '.video'), { recursive: true, force: true });
      saved = target;
    }
    await this.browser?.close().catch(() => undefined);
    return saved;
  }

  where(): string {
    const url = new URL(this.p.url());
    return `${url.pathname}${url.search}`;
  }

  private async settle(timeoutMs: number): Promise<void> {
    await this.p.waitForFunction(settled, undefined, { timeout: timeoutMs, polling: POLL_MS });
    await this.quiet(Math.min(timeoutMs, QUIET_CAP_MS));
  }

  private async quiet(capMs: number): Promise<void> {
    const deadline = Date.now() + capMs;
    let seen = -1;
    let quietSince = Date.now();
    while (Date.now() < deadline) {
      const now = await this.p.evaluate(mutationsSoFar, MUTATIONS).catch(() => -1);
      if (now !== seen || this.inflight.size > 0) {
        seen = now;
        quietSince = Date.now();
      } else if (Date.now() - quietSince >= QUIET_MS) {
        return;
      }
      await this.p.waitForTimeout(POLL_MS);
    }
  }

  private async afterAction(): Promise<void> {
    await this.settle(this.options.timeoutMs).catch(() => undefined);
  }

  private async resetApp(): Promise<void> {
    if (!this.loaded) return;
    this.inflight.clear();
    await this.p.goto(new URL(DEV_STAMP_PATH, this.options.baseUrl).toString(), { waitUntil: 'domcontentloaded' });
    await this.p.evaluate(clearAppStorage);
    this.loaded = false;
  }

  private async navigate(target: string): Promise<string> {
    if (!this.loaded) {
      this.inflight.clear();
      await this.p.goto(new URL(target, this.options.baseUrl).toString(), {
        waitUntil: 'domcontentloaded',
        timeout: BOOT_TIMEOUT_MS,
      });
      this.loaded = true;
      await this.settle(BOOT_TIMEOUT_MS);
    } else {
      await this.p.evaluate(pushRoute, target);
      await this.settle(this.options.timeoutMs);
    }
    return this.where();
  }

  async run(step: Step, index: number, fileBase: string = invocationDir()): Promise<StepOutcome> {
    try {
      if (step.kind !== 'open') await this.ensureLoaded();
      return await this.dispatch(step, index, fileBase);
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
      if (/Timeout .*exceeded/i.test(message) && /waitForFunction/i.test(message)) {
        return fail(
          `The page did not settle: it still shows the loading skeleton, or the app did not start (at ${this.safeWhere()}).`,
          'Look at the failure screenshot. If the app is slow to start, raise --timeout.',
        );
      }
      return fail(message, 'Look at the failure screenshot and the snapshot below, then adjust the step.');
    }
  }

  private safeWhere(): string {
    try {
      return this.where();
    } catch {
      return 'an unknown address';
    }
  }

  private async dispatch(step: Step, index: number, fileBase: string): Promise<StepOutcome> {
    switch (step.kind) {
      case 'open':
        return this.open(step.target, index);
      case 'click':
        return this.click(step.name, step.nth);
      case 'fill':
        return this.fill(step.label, step.value, step.nth);
      case 'press':
        return this.press(step.key);
      case 'select':
        return this.select(step.label, step.option, step.nth);
      case 'drop':
        return this.drop(step.label, step.files, fileBase, step.nth);
      case 'wait-text':
        return this.expectText(step.text, this.options.timeoutMs, 'wait');
      case 'expect-text':
        return this.expectText(step.text, EXPECT_TIMEOUT_MS, 'expect');
      case 'expect-no-text':
        return this.expectNoText(step.text);
      case 'expect-url':
        return this.expectUrl(step.path);
      case 'snapshot':
        return this.snapshotStep(step.scope, index);
      case 'db':
        return this.db(step.sql, index);
      case 'screenshot':
        return this.screenshot(step.file, step.full);
      case 'resize':
        await this.p.setViewportSize({ width: step.width, height: step.height });
        await this.afterAction();
        return pass(`the window is ${step.width}x${step.height}`);
      case 'theme':
        return this.theme(step.scheme);
      case 'console':
        return this.consoleStep(index);
      case 'reload':
        return this.reload();
    }
  }

  private async open(target: string, index: number): Promise<StepOutcome> {
    if (target.startsWith('/')) return pass(`at ${await this.navigate(target)}`);
    const feature = FEATURE_BY_ID.get(target);
    if (feature === undefined) {
      return fail(`No feature has the id ${quote(target)}.`, 'List the ids with: npm run drive -- features');
    }
    const profileNote =
      feature.profile !== this.options.profile
        ? ` This feature is mapped on the ${feature.profile} profile and this run uses ${this.options.profile}; try --profile ${feature.profile}.`
        : '';
    await this.resetApp();
    for (const line of feature.reach) {
      const parsed = parseStep(line);
      if (!parsed.ok) return fail(`The map's way to reach ${feature.name} has a broken step "${line}": ${parsed.error}`, 'Fix the entry in scripts/drive/feature-map.ts.');
      const outcome =
        parsed.step.kind === 'open' ? pass(`at ${await this.navigate(parsed.step.target)}`) : await this.run(parsed.step, index, DRIVE_TREE);
      if (!outcome.ok) {
        return fail(`Reaching ${feature.name}, the step "${line}" failed: ${outcome.problem}${profileNote}`, outcome.next);
      }
    }
    for (const line of feature.checks) {
      const parsed = parseStep(line);
      if (!parsed.ok) return fail(`The map's check for ${feature.name} is broken: "${line}": ${parsed.error}`, 'Fix the entry in scripts/drive/feature-map.ts.');
      const outcome = await this.run(parsed.step, index);
      if (!outcome.ok) {
        return fail(
          `${feature.name} opened at ${this.where()} but does not look right: "${line}" failed. ${outcome.problem}${profileNote}`,
          `If the app changed on purpose, update the checks in scripts/drive/feature-map.ts; if not, this is a regression. See the entry with: npm run drive -- describe ${feature.id}`,
        );
      }
    }
    return pass(`${feature.name} at ${this.where()}; checked ${feature.checks.map((c) => c.replace(/^\S+\s+/, '')).map(quote).join(', ')}`);
  }

  private async click(name: string, nth: number | undefined): Promise<StepOutcome> {
    const found = await findOne(this.p, name, (root, tier) => byRoles(root, CLICKABLE_ROLES, tier), this.options.timeoutMs, { nth });
    if (found.kind === 'many' || found.kind === 'too-few') return ambiguous(found, name, 'click');
    if (found.kind === 'none') {
      const near = await namesNear(found.scopes, CLICKABLE_ROLES, name);
      return fail(
        notFound(found, `clickable is named ${quote(name)} in`, near),
        'Run snapshot to see the names on the page, then use the exact one.',
      );
    }
    const target = (await accessibleName(found.locator)) ?? (await found.locator.evaluate(describeElement));
    await found.locator.click({ timeout: this.options.timeoutMs });
    await this.afterAction();
    return pass(`clicked ${target} in ${found.where}${found.how === 'exact' ? '' : ` (${found.how} match)`}`);
  }

  private async fill(label: string, value: string, nth: number | undefined): Promise<StepOutcome> {
    const found = await findOne(
      this.p,
      label,
      (root, tier) => root.getByLabel(tier.match, { exact: tier.exact }).or(byRoles(root, FIELD_ROLES, tier)),
      this.options.timeoutMs,
      { nth },
    );
    if (found.kind === 'many' || found.kind === 'too-few') return ambiguous(found, label, 'fill');
    if (found.kind === 'none') {
      const near = await namesNear(found.scopes, ['textbox', 'spinbutton', 'searchbox', 'combobox'], label);
      return fail(notFound(found, `you can type in has the label ${quote(label)} in`, near), 'Run snapshot to see the field labels, then use the exact one.');
    }
    const kind = await found.locator.evaluate(fieldKind);
    if (kind === 'choice') return fail(`${quote(label)} is a choice, not a text field.`, `Use: select ${quote(label)} <option>`);
    if (kind === 'toggle') return fail(`${quote(label)} is a checkbox or radio button.`, `Use: click ${quote(label)}`);
    if (kind === 'file') return fail(`${quote(label)} takes files.`, `Use: drop ${quote(label)} <file...>`);
    if (kind !== 'text') return fail(`${quote(label)} is not a text field.`, 'Run snapshot to see what it is, then click it or select in it.');
    await found.locator.fill(value, { timeout: this.options.timeoutMs });
    await this.afterAction();
    const now = await found.locator.inputValue().catch(() => value);
    return pass(`${quote(label)} holds ${quote(now)} in ${found.where}`);
  }

  private async press(key: string): Promise<StepOutcome> {
    try {
      await this.p.keyboard.press(key);
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
      return fail(`The key ${quote(key)} could not be pressed: ${message}`, 'Use key names such as Enter, Escape, Tab, ArrowDown, Shift+Tab or Control+a.');
    }
    await this.afterAction();
    return pass(`pressed ${key}; focus is on ${await this.p.evaluate(activeDescription)}`);
  }

  private async optionIn(container: Page | Locator, role: 'option' | 'radio' | 'tab', option: string): Promise<Locator | string[]> {
    for (const tier of tiersFor(option)) {
      const matches = container.getByRole(role, { name: tier.match, exact: tier.exact }).filter({ visible: true });
      if ((await matches.count()) === 1) return matches.first();
    }
    const all = container.getByRole(role).filter({ visible: true });
    const names = (await all.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t !== '');
    return names;
  }

  private async select(label: string, option: string, nth: number | undefined): Promise<StepOutcome> {
    const found = await findOne(
      this.p,
      label,
      (root, tier) => root.getByLabel(tier.match, { exact: tier.exact }).or(byRoles(root, CHOICE_ROLES, tier)),
      this.options.timeoutMs,
      { nth },
    );
    if (found.kind === 'many' || found.kind === 'too-few') return ambiguous(found, label, 'select');
    if (found.kind === 'none') {
      const near = await namesNear(found.scopes, ['combobox', 'listbox', 'radiogroup', 'tablist'], label);
      return fail(notFound(found, `you can choose in has the label ${quote(label)} in`, near), 'Run snapshot to see the labels, then use the exact one.');
    }
    const kind = await found.locator.evaluate(choiceKind);
    const noOption = (names: string[]) =>
      fail(
        `${quote(label)} has no option ${quote(option)}.${names.length > 0 ? ` Its options: ${names.slice(0, 20).join(', ')}.` : ''}`,
        'Use one of the options as written.',
      );
    if (kind === 'native') {
      const names = (await found.locator.locator('option').allInnerTexts()).map((t) => t.trim());
      const chosen =
        names.find((n) => n === option) ??
        names.find((n) => n.toLowerCase() === option.toLowerCase()) ??
        (names.filter((n) => n.toLowerCase().includes(option.toLowerCase())).length === 1
          ? names.find((n) => n.toLowerCase().includes(option.toLowerCase()))
          : undefined);
      if (chosen === undefined) return noOption(names);
      await found.locator.selectOption({ label: chosen }, { timeout: this.options.timeoutMs });
      await this.afterAction();
      return pass(`chose ${quote(chosen)} in ${quote(label)}`);
    }
    if (kind === 'radio' || kind === 'tab' || kind === 'listbox') {
      const role = kind === 'listbox' ? 'option' : kind;
      const target = await this.optionIn(found.locator, role, option);
      if (Array.isArray(target)) return noOption(target);
      const name = (await accessibleName(target)) ?? (await target.evaluate(describeElement));
      await target.click({ timeout: this.options.timeoutMs });
      await this.afterAction();
      return pass(`chose ${name} in ${quote(label)}`);
    }
    await found.locator.click({ timeout: this.options.timeoutMs });
    await this.p.getByRole('option').filter({ visible: true }).first().waitFor({ timeout: this.options.timeoutMs }).catch(() => undefined);
    const target = await this.optionIn(this.p, 'option', option);
    if (Array.isArray(target)) {
      await this.p.keyboard.press('Escape');
      return noOption(target);
    }
    const name = (await accessibleName(target)) ?? (await target.evaluate(describeElement));
    await target.click({ timeout: this.options.timeoutMs });
    await this.afterAction();
    return pass(`chose ${name} in ${quote(label)}`);
  }

  private async drop(label: string, files: readonly string[], fileBase: string, nth: number | undefined): Promise<StepOutcome> {
    const paths = files.map((f) => path.resolve(fileBase, f));
    const names = paths.map((f) => path.basename(f)).join(', ');
    const direct = await findOne(
      this.p,
      label,
      (root, tier) => root.getByLabel(tier.match, { exact: tier.exact }).and(root.locator('input[type="file"]')),
      0,
      { visibleOnly: false, nth },
    );
    if (direct.kind === 'one') {
      await direct.locator.setInputFiles(paths, { timeout: this.options.timeoutMs });
      await this.afterAction();
      return pass(`handed ${names} to the file input ${quote(label)}`);
    }
    const named = await findOne(
      this.p,
      label,
      (root, tier) =>
        byRoles(root, ['button', 'link', 'region', 'group'], tier).or(root.getByText(tier.match, { exact: tier.exact })),
      this.options.timeoutMs,
      { nth },
    );
    if (named.kind === 'one') {
      const nearby = named.locator.locator('xpath=ancestor-or-self::*[.//input[@type="file"]][1]').locator('input[type="file"]');
      if ((await nearby.count()) > 0) {
        await nearby.first().setInputFiles(paths, { timeout: this.options.timeoutMs });
        await this.afterAction();
        return pass(`handed ${names} to the file input beside ${quote(label)}`);
      }
      const chooser = this.p.waitForEvent('filechooser', { timeout: 3_000 }).catch(() => null);
      await named.locator.click({ timeout: this.options.timeoutMs });
      const opened = await chooser;
      if (opened !== null) {
        await opened.setFiles(paths);
        await this.afterAction();
        return pass(`handed ${names} to the file picker ${quote(label)} opened`);
      }
      return fail(`${quote(label)} has no file input beside it and opened no file picker.`, 'Run snapshot to find the browse button or drop area, then use its name.');
    }
    const inputs = this.p.locator('input[type="file"]');
    if ((await inputs.count()) === 1) {
      await inputs.setInputFiles(paths, { timeout: this.options.timeoutMs });
      await this.afterAction();
      return pass(`handed ${names} to the only file input on the page (nothing is named ${quote(label)})`);
    }
    if (named.kind === 'many' || named.kind === 'too-few') return ambiguous(named, label, 'drop');
    return fail(
      `Nothing that takes files is named ${quote(label)} in ${named.where}.`,
      'Run snapshot to find the browse button or drop area, then use its name.',
    );
  }

  private textOnPage(text: string): Locator {
    return this.p.getByText(text).or(this.p.getByLabel(text)).filter({ visible: true }).first();
  }

  private async expectText(text: string, timeoutMs: number, mode: 'wait' | 'expect'): Promise<StepOutcome> {
    const target = this.textOnPage(text);
    try {
      await target.waitFor({ state: 'visible', timeout: timeoutMs });
    } catch {
      return fail(
        `${quote(text)} is not on the page after ${seconds(timeoutMs)} (at ${this.where()}).`,
        mode === 'wait'
          ? 'Check the wording in the snapshot below, or raise --timeout if the page is slow.'
          : 'Check the wording in the snapshot below. If the text arrives later, use wait-text.',
      );
    }
    return pass(`found ${quote(text)}`);
  }

  private async expectNoText(text: string): Promise<StepOutcome> {
    const target = this.textOnPage(text);
    try {
      await target.waitFor({ state: 'hidden', timeout: EXPECT_TIMEOUT_MS });
    } catch {
      const shownText = await target.innerText().catch(() => text);
      return fail(
        `${quote(text)} is still on the page after ${seconds(EXPECT_TIMEOUT_MS)}, in ${quote(shownText.replace(/\s+/g, ' ').trim().slice(0, 80))} (at ${this.where()}).`,
        'If the page is right to show it, change the step; if not, this is a real finding.',
      );
    }
    return pass(`${quote(text)} is not on the page`);
  }

  private async expectUrl(expected: string): Promise<StepOutcome> {
    const wantsSearch = expected.includes('?');
    const deadline = Date.now() + EXPECT_TIMEOUT_MS;
    let now = this.where();
    for (;;) {
      const url = new URL(this.p.url());
      now = wantsSearch ? `${url.pathname}${url.search}` : url.pathname;
      if (now === expected || now === expected.replace(/\/$/, '') || `${now}/` === expected) return pass(`at ${now}`);
      if (Date.now() >= deadline) break;
      await this.p.waitForTimeout(150);
    }
    return fail(`The address is ${now}, not ${expected}, after ${seconds(EXPECT_TIMEOUT_MS)}.`, 'Check where the last click leads, or open the route directly.');
  }

  async snapshotText(scope: 'focus' | 'full'): Promise<{ where: string; text: string }> {
    if (scope === 'full') return { where: 'the whole page', text: await this.p.locator('body').ariaSnapshot() };
    const [first] = await scopesOf(this.p);
    return { where: first.kind === 'page' ? 'the whole page' : first.label, text: await first.root.ariaSnapshot() };
  }

  private async snapshotStep(scope: 'focus' | 'full', index: number): Promise<StepOutcome> {
    await this.quiet(QUIET_CAP_MS);
    const { where, text } = await this.snapshotText(scope);
    const file = path.join(this.options.out, `${pad(index)}-snapshot.txt`);
    writeFileSync(file, `${text}\n`);
    const lines = text.split('\n');
    return pass(`${where} at ${this.where()}, ${lines.length} lines, saved ${shown(file)}`, lines);
  }

  private async db(sql: string, index: number): Promise<StepOutcome> {
    const saved = await readSavedDatabase(this.p);
    if (!saved.ok) return fail(saved.reason, 'Query again once the page has settled.');
    const result = await queryCopy(saved.bytes, sql);
    if (!result.ok) return fail(result.reason, 'Fix the query and run again.');
    const file = path.join(this.options.out, `${pad(index)}-db.json`);
    writeFileSync(file, `${JSON.stringify(result.rows, null, 2)}\n`);
    const count = result.rows.length;
    return pass(`${count} ${count === 1 ? 'row' : 'rows'}, saved ${shown(file)}`, formatRows(result.rows, PRINTED_ROWS));
  }

  private async screenshot(file: string, full: boolean): Promise<StepOutcome> {
    const target = path.isAbsolute(file) ? file : path.join(this.options.out, file);
    mkdirSync(path.dirname(target), { recursive: true });
    await this.quiet(QUIET_CAP_MS);
    await this.p.screenshot({ path: target, fullPage: full });
    const size = statSync(target).size;
    return pass(`saved ${shown(target)} (${Math.max(1, Math.round(size / 1024))} KB${full ? ', whole page' : ''})`);
  }

  private async theme(scheme: 'light' | 'dark'): Promise<StepOutcome> {
    await this.p.emulateMedia({ colorScheme: scheme });
    const wantDark = scheme === 'dark';
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      if ((await this.p.evaluate(isDarkNow)) === wantDark) {
        await this.afterAction();
        return pass(`the app follows the ${scheme} color scheme`);
      }
      await this.p.waitForTimeout(100);
    }
    return fail(
      `The system scheme is ${scheme}, but the app stayed ${wantDark ? 'light' : 'dark'}: its own theme setting is not System.`,
      'Choose System under Settings, Appearance (open settings, then click System), or click the theme you want there.',
    );
  }

  private async consoleStep(index: number): Promise<StepOutcome> {
    const left = appConsole(this.consoleEntries);
    const lines = formatConsole(left);
    const file = path.join(this.options.out, `${pad(index)}-console.txt`);
    writeFileSync(file, lines.length > 0 ? `${lines.join('\n')}\n` : '');
    const errors = left.filter((e) => e.level !== 'warning').length;
    const warnings = left.length - errors;
    if (left.length === 0) return pass('no app errors or warnings so far (known shim noise left out)');
    return pass(`${errors} ${errors === 1 ? 'error' : 'errors'} and ${warnings} ${warnings === 1 ? 'warning' : 'warnings'} so far, saved ${shown(file)}`, lines);
  }

  private async reload(): Promise<StepOutcome> {
    await readSavedDatabase(this.p);
    this.inflight.clear();
    await this.p.reload({ waitUntil: 'domcontentloaded', timeout: BOOT_TIMEOUT_MS });
    await this.settle(BOOT_TIMEOUT_MS);
    return pass(`reloaded at ${this.where()} after pending saves settled`);
  }

  async failureEvidence(index: number): Promise<FailureEvidence> {
    const at = this.safeWhere();
    const screenshot = path.join(this.options.out, `failure-step-${pad(index)}.png`);
    const snapshotFile = path.join(this.options.out, `failure-step-${pad(index)}.txt`);
    let shot: string | null = null;
    let excerpt: string[] = [];
    let where = 'the page';
    let savedSnapshot: string | null = null;
    try {
      await this.p.screenshot({ path: screenshot });
      shot = screenshot;
    } catch {
      shot = null;
    }
    try {
      const snap = await this.snapshotText('focus');
      where = snap.where;
      const lines = snap.text.split('\n');
      writeFileSync(snapshotFile, `${snap.text}\n`);
      savedSnapshot = snapshotFile;
      excerpt = lines.length > EXCERPT_LINES ? [...lines.slice(0, EXCERPT_LINES), `... ${lines.length - EXCERPT_LINES} more lines in ${shown(snapshotFile)}`] : lines;
    } catch {
      excerpt = ['(the page could not be read)'];
    }
    return { at, where, excerpt, screenshot: shot, snapshotFile: savedSnapshot };
  }
}
