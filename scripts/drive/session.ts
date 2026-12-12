import { chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Profile } from './args';
import { appConsole, formatConsole, type ConsoleEntry } from './console-noise';
import { findFeature } from './feature-format';
import { imageSize } from './image-size';
import {
  CHECKABLE_ROLES,
  CHOICE_ROLES,
  CLICKABLE_ROLES,
  FIELD_ROLES,
  accessibleName,
  byRoles,
  clickables,
  findOne,
  namesNear,
  resolveRegion,
  scopesOf,
  tiersFor,
  type Finder,
  type Found,
  type Scope,
} from './locate';
import {
  CLICKS_KEY,
  armClicks,
  caretToEnd,
  contrastProbe,
  coverProbe,
  detailsState,
  dragDrop,
  extentProbe,
  fieldValue,
  readClicks,
  selectAllIn,
  sidewaysProbe,
  type ContrastPiece,
  type Extent,
} from './page-probes';
import { DEV_STAMP_PATH } from '../dev-servers';
import { DriveEnvironmentError } from './server';
import { formatRows, queryCopy, readSavedDatabase } from './shim-db';
import { collapseChoices, snapshotLinesWith } from './snapshot-text';
import { parseStep, type StateCheck, type Step } from './steps';
import { DRIVE_TREE, invocationDir, shown } from './tree';

export const EXPECT_TIMEOUT_MS = 5_000;
export const BOOT_TIMEOUT_MS = 90_000;
export const DEFAULT_VIEWPORT = { width: 1280, height: 800 } as const;
export const MAX_SHOT_HEIGHT = 16_000;
export const MAX_DROP_BYTES = 25 * 1024 * 1024;
const PRINTED_ROWS = 50;
const EXCERPT_LINES = 30;
const QUIET_MS = 300;
const QUIET_CAP_MS = 5_000;
const POLL_MS = 100;
const TEXT_POLL_MS = 200;
const MUTATIONS = '__cairnDriveMutations';
const FORCE_STYLE = 'cairn-drive-pointer-events';

export interface SessionOptions {
  baseUrl: string;
  out: string;
  profile: Profile;
  clock: Date | null;
  headed: boolean;
  video: boolean;
  timeoutMs: number;
  expectMs?: number;
  bootMs?: number;
}

export type StepOutcome =
  | { ok: true; summary: string; details?: string[]; files?: string[] }
  | { ok: false; problem: string; next: string; files?: string[] };

export interface FailureEvidence {
  at: string;
  where: string;
  excerpt: string[];
  screenshot: string | null;
  snapshotFile: string | null;
}

const pass = (summary: string, details?: string[], files?: string[]): StepOutcome => ({ ok: true, summary, details, files });
const fail = (problem: string, next: string, files?: string[]): StepOutcome => ({ ok: false, problem, next, files });

const quote = (text: string) => `"${text}"`;
const seconds = (ms: number) => `${Math.round(ms / 100) / 10} s`;
const grouped = (n: number) => n.toLocaleString('en-US');

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ofx': 'application/x-ofx',
  '.qfx': 'application/x-qfx',
};

function pad(index: number): string {
  return String(index).padStart(2, '0');
}

function pushRoute(target: string): void {
  const state = window.history.state as { idx?: unknown } | null;
  const idx = state && typeof state.idx === 'number' ? state.idx + 1 : 0;
  window.history.pushState({ usr: null, key: Math.random().toString(36).slice(2, 10), idx }, '', target);
  window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
}

export function countMutations(key: string): void {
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
  const implicit: Record<string, string> = { a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', summary: 'details row' };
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

function checkedState(el: Element): 'checked' | 'unchecked' | 'mixed' | 'not checkable' {
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    if (el.indeterminate) return 'mixed';
    return el.checked ? 'checked' : 'unchecked';
  }
  const aria = el.getAttribute('aria-checked');
  if (aria === 'true') return 'checked';
  if (aria === 'false') return 'unchecked';
  if (aria === 'mixed') return 'mixed';
  return 'not checkable';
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
    `Point inside one of them with in, such as: ${step} ${quote(target)} in "<card or row name>", or pick one by its place in page order: ${step} ${quote(target)} #2. Things that share a name are hard to tell apart for screen-reader users too, so the app may want distinct names.`,
  );
}

const fieldFinder: Finder = (root, tier) => root.getByLabel(tier.match, { exact: tier.exact }).or(byRoles(root, FIELD_ROLES, tier));
const choiceFinder: Finder = (root, tier) => root.getByLabel(tier.match, { exact: tier.exact }).or(byRoles(root, CHOICE_ROLES, tier));
const checkableFinder: Finder = (root, tier) => byRoles(root, CHECKABLE_ROLES, tier);
const controlFinder: Finder = (root, tier) =>
  clickables(root, tier).or(byRoles(root, FIELD_ROLES, tier)).or(root.getByLabel(tier.match, { exact: tier.exact }));

type Scoping = { ok: true; scopes: Scope[] | undefined; inText: string; note: string } | { ok: false; outcome: StepOutcome };

type TextSeen = { state: 'element' | 'line' | 'absent' | 'unreadable'; sample: string; reason: string };

function pieceText(piece: ContrastPiece): string {
  const shownRatio = Math.floor(piece.ratio * 100) / 100;
  return `${shownRatio.toFixed(2)}:1 for "${piece.text}" (${piece.fg} on ${piece.bg}, ${Math.round(piece.fontPx * 10) / 10} px weight ${piece.weight}, ${piece.large ? 'large' : 'normal'} text, needs ${piece.needed})`;
}

function mergePieces(pieces: readonly ContrastPiece[]): ContrastPiece[] {
  const merged = new Map<string, ContrastPiece>();
  for (const piece of pieces) {
    const key = [piece.fg, piece.bg, piece.fontPx, piece.weight, piece.needed].join('|');
    const seen = merged.get(key);
    merged.set(key, seen === undefined ? { ...piece } : { ...seen, text: `${seen.text} ${piece.text}`.slice(0, 60) });
  }
  return [...merged.values()];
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

  static attach(page: Page, options: SessionOptions): Session {
    const session = new Session(options);
    session.page = page;
    session.loaded = true;
    session.listen(page);
    return session;
  }

  private get p(): Page {
    if (this.page === null) throw new Error('The browser session is not open.');
    return this.page;
  }

  private get expectMs(): number {
    return this.options.expectMs ?? EXPECT_TIMEOUT_MS;
  }

  private get bootMs(): number {
    return this.options.bootMs ?? BOOT_TIMEOUT_MS;
  }

  private listen(page: Page): void {
    const origin = new URL(this.options.baseUrl).origin;
    page.on('request', (request) => {
      if (new URL(request.url()).origin === origin) this.inflight.add(request);
    });
    page.on('requestfinished', (request) => this.inflight.delete(request));
    page.on('requestfailed', (request) => this.inflight.delete(request));
    page.on('console', (message) => {
      const type = message.type();
      if (type !== 'error' && type !== 'warning') return;
      this.consoleEntries.push({ level: type, text: message.text(), url: message.location().url ?? '' });
    });
    page.on('pageerror', (error) => {
      this.consoleEntries.push({ level: 'pageerror', text: error.message, url: '' });
    });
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
    this.listen(this.page);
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
        timeout: this.bootMs,
      });
      this.loaded = true;
      await this.settle(this.bootMs);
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
        return this.click(step.name, step.nth, step.times ?? 1, step.region);
      case 'fill':
        return this.fill(step.label, step.value, step.nth, step.region);
      case 'type':
        return this.typeInto(step.label, step.text, step.nth, step.region);
      case 'clear':
        return this.clearField(step.label, step.nth, step.region);
      case 'press':
        return this.press(step.key);
      case 'select':
        return this.select(step.label, step.option, step.nth, step.region);
      case 'drop':
        return step.drag
          ? this.dragFiles(step.label, step.files, fileBase, step.nth, step.region)
          : this.drop(step.label, step.files, fileBase, step.nth, step.region);
      case 'wait-text':
        return this.expectText(step.text, this.options.timeoutMs, 'wait', step.region);
      case 'expect-text':
        return this.expectText(step.text, this.expectMs, 'expect', step.region);
      case 'expect-no-text':
        return this.expectNoText(step.text, step.region);
      case 'expect-url':
        return this.expectUrl(step.path);
      case 'expect-checked':
      case 'expect-unchecked':
      case 'expect-disabled':
      case 'expect-enabled':
        return this.expectState(step.kind, step.name, step.nth, step.region);
      case 'expect-value':
        return this.expectValue(step.label, step.value, step.nth, step.region);
      case 'expect-empty':
        return this.expectEmpty(step.label, step.nth, step.region);
      case 'expect-contrast':
        return this.expectContrast(step.text, step.ratio ?? null, step.region);
      case 'expect-no-sideways-scroll':
        return this.expectNoSidewaysScroll();
      case 'snapshot':
        return this.snapshotStep(step.scope, index, step.region);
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

  private async scoping(region: string | undefined, timeoutMs: number): Promise<Scoping> {
    if (region === undefined) return { ok: true, scopes: undefined, inText: '', note: '' };
    const found = await resolveRegion(this.p, region, timeoutMs);
    if (!found.ok) return { ok: false, outcome: fail(found.problem, found.next) };
    return { ok: true, scopes: [found.scope], inText: ` in ${found.scope.label}`, note: found.note };
  }

  private async open(target: string, index: number): Promise<StepOutcome> {
    if (target.startsWith('/')) return pass(`at ${await this.navigate(target)}`);
    const lookup = findFeature(target);
    if (!lookup.ok) return fail(lookup.error, 'List the features with: npm run drive -- features');
    const feature = lookup.feature;
    const profileNote =
      feature.profile !== this.options.profile
        ? ` This feature is mapped on the ${feature.profile} profile and this run uses ${this.options.profile}; try --profile ${feature.profile}.`
        : '';
    await this.resetApp();
    let reachBase = DRIVE_TREE;
    if (feature.files && feature.files.length > 0) {
      reachBase = path.join(this.options.out, 'files', feature.id);
      mkdirSync(reachBase, { recursive: true });
      for (const file of feature.files) writeFileSync(path.join(reachBase, file.name), file.bytes());
    }
    for (const line of feature.reach) {
      const parsed = parseStep(line);
      if (!parsed.ok) return fail(`The map's way to reach ${feature.name} has a broken step "${line}": ${parsed.error}`, 'Fix the entry in scripts/drive/feature-map.ts.');
      const outcome =
        parsed.step.kind === 'open' ? pass(`at ${await this.navigate(parsed.step.target)}`) : await this.run(parsed.step, index, reachBase);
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
    const made = feature.files && feature.files.length > 0 ? `; handed it ${feature.files.map((f) => f.name).join(', ')}, built by the driver` : '';
    return pass(
      `${feature.name} at ${this.where()}${made}; checked ${feature.checks.map((c) => c.replace(/^\S+\s+/, '')).map((c) => (c.includes('"') ? c : quote(c))).join(', ')}`,
      undefined,
      feature.files?.map((f) => path.join(this.options.out, 'files', feature.id, f.name)),
    );
  }

  private async click(name: string, nth: number | undefined, times: number, region: string | undefined): Promise<StepOutcome> {
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped.outcome;
    const found = await findOne(this.p, name, clickables, this.options.timeoutMs, { nth, scopes: scoped.scopes });
    if (found.kind === 'many' || found.kind === 'too-few') return ambiguous(found, name, 'click');
    if (found.kind === 'none') {
      const near = await namesNear(found.scopes, CLICKABLE_ROLES, name);
      const inHint = region === undefined && / in /.test(name) ? ` To point inside a region, quote its name: click ${name.replace(/ in (.+)$/, ' in "$1"')}.` : '';
      return fail(notFound(found, `clickable is named ${quote(name)} in`, near), `Run snapshot to see the names on the page, then use the exact one.${inHint}`);
    }
    const target = (await accessibleName(found.locator)) ?? (await found.locator.evaluate(describeElement));
    const how = found.how === 'exact' ? '' : ` (${found.how} match)`;
    if (times > 1) return this.clickFast(found.locator, target, times, `${found.where}${how}${scoped.note}`);
    await found.locator.click({ timeout: this.options.timeoutMs });
    const details = await found.locator.evaluate(detailsState).catch(() => ({ isSummary: false, open: false }));
    await this.afterAction();
    if (details.isSummary) {
      const now = await found.locator.evaluate(detailsState).catch(() => details);
      return pass(`${now.open ? 'opened' : 'closed'} the details row ${target} in ${found.where}${how}${scoped.note}`);
    }
    return pass(`clicked ${target} in ${found.where}${how}${scoped.note}`);
  }

  private async clickFast(locator: Locator, target: string, times: number, where: string): Promise<StepOutcome> {
    await locator.scrollIntoViewIfNeeded({ timeout: this.options.timeoutMs });
    const box = await locator.boundingBox();
    if (box === null) return fail(`${target} takes up no space on screen, so it cannot be clicked.`, 'Run snapshot and screenshot to see what is shown.');
    const covered = await locator.evaluate(coverProbe);
    if (covered !== null) {
      return fail(`${target} is covered by ${covered}, so a click would not reach it.`, 'Close what covers it first, or look at the failure screenshot.');
    }
    await locator.evaluate(armClicks, CLICKS_KEY);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    for (let i = 0; i < times; i++) await this.p.mouse.click(x, y);
    const record = await this.p.evaluate(readClicks, CLICKS_KEY).catch(() => null);
    await this.afterAction();
    if (record === null) {
      return fail(`Sent ${times} clicks to ${target}, but the page reloaded before the driver could read what they did.`, 'Check the result with snapshot or db.');
    }
    const missed = times - record.landed;
    const reasons = [
      ...(record.refused > 0 ? [`${record.refused} found it disabled`] : []),
      ...(record.elsewhere.length > 0 ? [`${record.elsewhere.length} landed on ${record.elsewhere.join(' and ')} instead`] : []),
      ...(record.gone ? ['the control was gone straight after'] : []),
      ...(record.covered !== null ? [`something (${record.covered}) was over it straight after`] : []),
      ...(record.disabledNow ? ['it was disabled straight after the first'] : []),
    ];
    const why = reasons.length > 0 ? reasons.join('; ') : 'they did not reach it';
    const summary = `sent ${times} clicks to ${target} in ${where} with no wait between them: ${record.landed} landed on the enabled control${missed > 0 ? `, ${missed} did not (${why})` : ''}`;
    if (record.landed === 0) {
      return fail(`${summary}.`, 'Nothing was clicked. Check that the control is enabled with expect-enabled, or look at the failure screenshot.');
    }
    return pass(summary);
  }

  private async findField(label: string, nth: number | undefined, region: string | undefined, step: string): Promise<{ ok: true; locator: Locator; where: string } | { ok: false; outcome: StepOutcome }> {
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped;
    const found = await findOne(this.p, label, fieldFinder, this.options.timeoutMs, { nth, scopes: scoped.scopes });
    if (found.kind === 'many' || found.kind === 'too-few') return { ok: false, outcome: ambiguous(found, label, step) };
    if (found.kind === 'none') {
      const near = await namesNear(found.scopes, ['textbox', 'spinbutton', 'searchbox', 'combobox'], label);
      return {
        ok: false,
        outcome: fail(notFound(found, `you can type in has the label ${quote(label)} in`, near), 'Run snapshot to see the field labels, then use the exact one.'),
      };
    }
    return { ok: true, locator: found.locator, where: `${found.where}${scoped.note}` };
  }

  private async textFieldProblem(locator: Locator, label: string): Promise<StepOutcome | null> {
    const kind = await locator.evaluate(fieldKind);
    if (kind === 'choice') return fail(`${quote(label)} is a choice, not a text field.`, `Use: select ${quote(label)} <option>`);
    if (kind === 'toggle') return fail(`${quote(label)} is a checkbox or radio button.`, `Use: click ${quote(label)}`);
    if (kind === 'file') return fail(`${quote(label)} takes files.`, `Use: drop ${quote(label)} <file...>`);
    if (kind !== 'text') return fail(`${quote(label)} is not a text field.`, 'Run snapshot to see what it is, then click it or select in it.');
    return null;
  }

  private async fill(label: string, value: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findField(label, nth, region, 'fill');
    if (!field.ok) return field.outcome;
    const problem = await this.textFieldProblem(field.locator, label);
    if (problem !== null) return problem;
    await field.locator.fill(value, { timeout: this.options.timeoutMs });
    await this.afterAction();
    const now = await field.locator.inputValue().catch(() => value);
    return pass(`${quote(label)} holds ${quote(now)} in ${field.where}`);
  }

  private async typeInto(label: string, text: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findField(label, nth, region, 'type');
    if (!field.ok) return field.outcome;
    const problem = await this.textFieldProblem(field.locator, label);
    if (problem !== null) return problem;
    const before = await field.locator.inputValue().catch(() => '');
    await field.locator.focus({ timeout: this.options.timeoutMs });
    if (!(await field.locator.evaluate(caretToEnd))) await this.p.keyboard.press('End');
    await this.p.keyboard.type(text);
    await this.afterAction();
    const now = await field.locator.inputValue().catch(() => '');
    return pass(`typed ${quote(text)} into ${quote(label)} in ${field.where}, key by key; it held ${quote(before)} and now holds ${quote(now)}`);
  }

  private async clearField(label: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findField(label, nth, region, 'clear');
    if (!field.ok) return field.outcome;
    const problem = await this.textFieldProblem(field.locator, label);
    if (problem !== null) return problem;
    const before = await field.locator.inputValue().catch(() => '');
    await field.locator.focus({ timeout: this.options.timeoutMs });
    await field.locator.evaluate(selectAllIn);
    await this.p.keyboard.press('Backspace');
    await this.afterAction();
    const read = await field.locator.evaluate(fieldValue).catch(() => null);
    const now = read === null || read.unreadable ? null : read.value;
    if (now !== '') {
      return fail(
        `Selecting everything in ${quote(label)} and pressing Backspace left it holding ${quote(now ?? 'something the driver cannot read')}.`,
        'The field may put text back on its own. Look at the failure screenshot.',
      );
    }
    return pass(`emptied ${quote(label)} in ${field.where} with select-all and Backspace; it held ${quote(before)}`);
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

  private async select(label: string, option: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped.outcome;
    const found = await findOne(this.p, label, choiceFinder, this.options.timeoutMs, { nth, scopes: scoped.scopes });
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
      return pass(`chose ${quote(chosen)} in ${quote(label)}${scoped.inText}`);
    }
    if (kind === 'radio' || kind === 'tab' || kind === 'listbox') {
      const role = kind === 'listbox' ? 'option' : kind;
      const target = await this.optionIn(found.locator, role, option);
      if (Array.isArray(target)) return noOption(target);
      const name = (await accessibleName(target)) ?? (await target.evaluate(describeElement));
      await target.click({ timeout: this.options.timeoutMs });
      await this.afterAction();
      return pass(`chose ${name} in ${quote(label)}${scoped.inText}`);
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
    return pass(`chose ${name} in ${quote(label)}${scoped.inText}`);
  }

  private async drop(label: string, files: readonly string[], fileBase: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const paths = files.map((f) => path.resolve(fileBase, f));
    const names = paths.map((f) => path.basename(f)).join(', ');
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped.outcome;
    const via = '(a file input, not drag-and-drop)';
    const direct = await findOne(
      this.p,
      label,
      (root, tier) => root.getByLabel(tier.match, { exact: tier.exact }).and(root.locator('input[type="file"]')),
      0,
      { visibleOnly: false, nth, scopes: scoped.scopes },
    );
    if (direct.kind === 'one') {
      await direct.locator.setInputFiles(paths, { timeout: this.options.timeoutMs });
      await this.afterAction();
      return pass(`handed ${names} to the file input ${quote(label)}${scoped.inText} ${via}`);
    }
    const named = await findOne(
      this.p,
      label,
      (root, tier) => byRoles(root, ['button', 'link', 'region', 'group'], tier).or(root.getByText(tier.match, { exact: tier.exact })),
      this.options.timeoutMs,
      { nth, scopes: scoped.scopes },
    );
    if (named.kind === 'one') {
      const nearby = named.locator.locator('xpath=ancestor-or-self::*[.//input[@type="file"]][1]').locator('input[type="file"]');
      if ((await nearby.count()) > 0) {
        await nearby.first().setInputFiles(paths, { timeout: this.options.timeoutMs });
        await this.afterAction();
        return pass(`handed ${names} to the file input beside ${quote(label)}${scoped.inText} ${via}`);
      }
      const chooser = this.p.waitForEvent('filechooser', { timeout: 3_000 }).catch(() => null);
      await named.locator.click({ timeout: this.options.timeoutMs });
      const opened = await chooser;
      if (opened !== null) {
        await opened.setFiles(paths);
        await this.afterAction();
        return pass(`handed ${names} to the file picker ${quote(label)} opened${scoped.inText} (a file picker, not drag-and-drop)`);
      }
      return fail(`${quote(label)} has no file input beside it and opened no file picker.`, 'Run snapshot to find the browse button or drop area, then use its name.');
    }
    if (region === undefined) {
      const inputs = this.p.locator('input[type="file"]');
      if ((await inputs.count()) === 1) {
        await inputs.setInputFiles(paths, { timeout: this.options.timeoutMs });
        await this.afterAction();
        return pass(`handed ${names} to the only file input on the page (nothing is named ${quote(label)}) ${via}`);
      }
    }
    if (named.kind === 'many' || named.kind === 'too-few') return ambiguous(named, label, 'drop');
    return fail(
      `Nothing that takes files is named ${quote(label)} in ${named.where}.`,
      'Run snapshot to find the browse button or drop area, then use its name.',
    );
  }

  private async dragFiles(label: string, files: readonly string[], fileBase: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const paths = files.map((f) => path.resolve(fileBase, f));
    const total = paths.reduce((sum, file) => sum + statSync(file).size, 0);
    if (total > MAX_DROP_BYTES) {
      return fail(
        `The files add up to ${grouped(Math.round(total / 1024))} KB, more than the ${MAX_DROP_BYTES / 1024 / 1024} MB drag-and-drop can carry into the page.`,
        'Drop smaller files, or use drop without --drag to hand them to the file input.',
      );
    }
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped.outcome;
    const found = await findOne(
      this.p,
      label,
      (root, tier) => byRoles(root, ['button', 'region', 'group', 'link'], tier).or(root.getByText(tier.match, { exact: tier.exact })),
      this.options.timeoutMs,
      { nth, scopes: scoped.scopes },
    );
    if (found.kind === 'many' || found.kind === 'too-few') return ambiguous(found, label, 'drop --drag');
    if (found.kind === 'none') {
      return fail(`Nothing named ${quote(label)} is shown ${found.where === 'the page' ? 'on the page' : `in ${found.where}`} to drop files on.`, 'Run snapshot to find the drop area, then use its name.');
    }
    const area = (await accessibleName(found.locator)) ?? (await found.locator.evaluate(describeElement));
    await found.locator.scrollIntoViewIfNeeded({ timeout: this.options.timeoutMs });
    const payload = paths.map((file) => ({
      name: path.basename(file),
      type: MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      base64: readFileSync(file).toString('base64'),
    }));
    const result = await found.locator.evaluate(dragDrop, payload);
    const names = payload.map((f) => f.name).join(', ');
    if (!result.accepted) {
      return fail(
        `${area} did not accept the drop: its dragover handler did not call preventDefault, so a person dropping ${names} there would see the browser open the file instead.`,
        'Check that this is the drop area, or use drop without --drag to hand the files to the file input.',
      );
    }
    if (!result.handled) {
      return fail(
        `${area} let the files be dragged over it but its drop handler did not call preventDefault, so a real drop would also open ${names} in the browser.`,
        'This is a finding in the app: its drop handler should call preventDefault.',
      );
    }
    await this.afterAction();
    return pass(`dropped ${names} on ${area}${scoped.inText} with drag-and-drop events (dragenter, dragover accepted, drop handled), so the app's own drop handler ran`);
  }

  private async textSeen(text: string, scope: Scope | null): Promise<TextSeen> {
    const root = scope?.root ?? this.p.locator('body');
    if (scope !== null && (await root.count().catch(() => 0)) === 0) {
      return { state: 'unreadable', sample: '', reason: `${scope.label} went away (the page drew it again)` };
    }
    const element = root.getByText(text).or(root.getByLabel(text)).filter({ visible: true }).and(root.locator(':not(option):not(select)'));
    const count = await element.count().catch(() => null);
    if (count === null) return { state: 'unreadable', sample: '', reason: 'the page could not be searched' };
    if (count > 0) {
      const sample = await element.first().innerText({ timeout: 1000 }).catch(() => text);
      return { state: 'element', sample: sample.replace(/\s+/g, ' ').trim().slice(0, 80), reason: '' };
    }
    const raw = await root.ariaSnapshot({ timeout: 2000 }).catch(() => null);
    if (raw === null) return { state: 'unreadable', sample: '', reason: 'the page could not be read as a snapshot' };
    const lines = snapshotLinesWith(collapseChoices(raw), text);
    if (lines.length > 0) return { state: 'line', sample: lines[0].slice(0, 120), reason: '' };
    return { state: 'absent', sample: '', reason: '' };
  }

  private async watchText(text: string, region: string | undefined, timeoutMs: number, done: (seen: TextSeen) => boolean): Promise<{ ok: true; seen: TextSeen; scoped: Extract<Scoping, { ok: true }> } | { ok: false; outcome: StepOutcome }> {
    let scoped = await this.scoping(region, timeoutMs);
    if (!scoped.ok) return scoped;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const seen = await this.textSeen(text, scoped.scopes?.[0] ?? null);
      if (done(seen) || Date.now() >= deadline) return { ok: true, seen, scoped };
      await this.p.waitForTimeout(TEXT_POLL_MS);
      if (seen.state === 'unreadable' && region !== undefined) {
        const again = await this.scoping(region, Math.max(0, deadline - Date.now()));
        if (!again.ok) return again;
        scoped = again;
      }
    }
  }

  private async expectText(text: string, timeoutMs: number, mode: 'wait' | 'expect', region: string | undefined): Promise<StepOutcome> {
    const watched = await this.watchText(text, region, timeoutMs, (seen) => seen.state === 'element' || seen.state === 'line');
    if (!watched.ok) return watched.outcome;
    const { seen, scoped } = watched;
    if (seen.state === 'element' || seen.state === 'line') {
      const line = seen.state === 'line' ? `, on the printed line: ${seen.sample}` : '';
      return pass(`found ${quote(text)}${scoped.inText}${scoped.note}${line}`);
    }
    const why = seen.state === 'unreadable' ? ` The driver could not look: ${seen.reason}.` : '';
    return fail(
      `${quote(text)} is not shown${scoped.inText} after ${seconds(timeoutMs)} (at ${this.where()}).${why}`,
      mode === 'wait'
        ? 'Check the wording in the snapshot below, or raise --timeout if the page is slow.'
        : 'Check the wording in the snapshot below. If the text arrives later, use wait-text.',
    );
  }

  private async expectNoText(text: string, region: string | undefined): Promise<StepOutcome> {
    const watched = await this.watchText(text, region, this.expectMs, (seen) => seen.state === 'absent');
    if (!watched.ok) return watched.outcome;
    const { seen, scoped } = watched;
    if (seen.state === 'absent') return pass(`${quote(text)} is not shown${scoped.inText}${scoped.note}`);
    if (seen.state === 'unreadable') {
      return fail(
        `The driver cannot say ${quote(text)} is gone${scoped.inText}: ${seen.reason}, for ${seconds(this.expectMs)}.`,
        'Run the step again once the page has settled, or check with snapshot.',
      );
    }
    return fail(
      `${quote(text)} is still shown${scoped.inText} after ${seconds(this.expectMs)}, in ${quote(seen.sample)} (at ${this.where()}).`,
      'If the page is right to show it, change the step; if not, this is a real finding.',
    );
  }

  private async expectUrl(expected: string): Promise<StepOutcome> {
    const wantsSearch = expected.includes('?');
    const deadline = Date.now() + this.expectMs;
    let now = this.where();
    for (;;) {
      const url = new URL(this.p.url());
      now = wantsSearch ? `${url.pathname}${url.search}` : url.pathname;
      if (now === expected || now === expected.replace(/\/$/, '') || `${now}/` === expected) return pass(`at ${now}`);
      if (Date.now() >= deadline) break;
      await this.p.waitForTimeout(150);
    }
    return fail(`The address is ${now}, not ${expected}, after ${seconds(this.expectMs)}.`, 'Check where the last click leads, or open the route directly.');
  }

  private async expectState(kind: StateCheck, name: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const scoped = await this.scoping(region, this.expectMs);
    if (!scoped.ok) return scoped.outcome;
    const checkable = kind === 'expect-checked' || kind === 'expect-unchecked';
    const found = await findOne(this.p, name, checkable ? checkableFinder : controlFinder, this.expectMs, { nth, scopes: scoped.scopes });
    if (found.kind === 'many' || found.kind === 'too-few') return ambiguous(found, name, kind);
    if (found.kind === 'none') {
      const roles = checkable ? ['checkbox', 'radio', 'switch'] : [...CLICKABLE_ROLES, ...FIELD_ROLES];
      const near = await namesNear(found.scopes, roles, name);
      return fail(
        notFound(found, `${checkable ? 'that can be ticked' : 'you can use'} is named ${quote(name)} in`, near),
        'Run snapshot to see the names and states, then use the exact name.',
      );
    }
    const target = (await accessibleName(found.locator)) ?? (await found.locator.evaluate(describeElement));
    const where = `${found.where}${scoped.note}`;
    const want = kind === 'expect-checked' ? 'checked' : kind === 'expect-unchecked' ? 'unchecked' : kind === 'expect-disabled' ? 'disabled' : 'enabled';
    const read = async (): Promise<string> => {
      if (checkable) return found.locator.evaluate(checkedState);
      return (await found.locator.isDisabled({ timeout: 1000 })) ? 'disabled' : 'enabled';
    };
    const deadline = Date.now() + this.expectMs;
    let state = await read();
    while (state !== want && state !== 'not checkable' && Date.now() < deadline) {
      await this.p.waitForTimeout(POLL_MS);
      state = await read();
    }
    if (state === 'not checkable') return fail(`${target} in ${where} cannot be ticked or unticked.`, 'Use expect-value or expect-text for this control.');
    if (state !== want) {
      return fail(`${target} in ${where} is ${state}, not ${want}, after ${seconds(this.expectMs)}.`, 'If the app is right, change the step; if not, this is a real finding.');
    }
    return pass(`${target} is ${want} in ${where}`);
  }

  private async findValueField(label: string, nth: number | undefined, region: string | undefined, step: string): Promise<{ ok: true; locator: Locator; where: string } | { ok: false; outcome: StepOutcome }> {
    const scoped = await this.scoping(region, this.expectMs);
    if (!scoped.ok) return scoped;
    const finder: Finder = (root, tier) => fieldFinder(root, tier).or(byRoles(root, CHOICE_ROLES, tier));
    const found = await findOne(this.p, label, finder, this.expectMs, { nth, scopes: scoped.scopes });
    if (found.kind === 'many' || found.kind === 'too-few') return { ok: false, outcome: ambiguous(found, label, step) };
    if (found.kind === 'none') {
      const near = await namesNear(found.scopes, ['textbox', 'spinbutton', 'searchbox', 'combobox'], label);
      return { ok: false, outcome: fail(notFound(found, `with a value has the label ${quote(label)} in`, near), 'Run snapshot to see the field labels, then use the exact one.') };
    }
    return { ok: true, locator: found.locator, where: `${found.where}${scoped.note}` };
  }

  private async expectValue(label: string, value: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findValueField(label, nth, region, 'expect-value');
    if (!field.ok) return field.outcome;
    const deadline = Date.now() + this.expectMs;
    let now = await field.locator.evaluate(fieldValue);
    const matches = (read: typeof now) => (read.kind === 'field' ? read.value === value : read.label === value.replace(/\s+/g, ' ').trim());
    while (!matches(now) && Date.now() < deadline) {
      await this.p.waitForTimeout(POLL_MS);
      now = await field.locator.evaluate(fieldValue);
    }
    const shownValue = now.kind === 'select' ? `${quote(now.label)} (option value ${quote(now.value)})` : quote(now.value);
    if (now.unreadable) {
      return fail(`${quote(label)} in ${field.where} shows something that is not a number, which the browser does not give as its value.`, 'Look at the failure screenshot to see what the box shows.');
    }
    if (!matches(now)) {
      return fail(`${quote(label)} in ${field.where} holds ${shownValue}, not ${quote(value)}, after ${seconds(this.expectMs)}.`, 'If the app is right, change the step; if not, this is a real finding.');
    }
    return pass(`${quote(label)} holds ${shownValue} in ${field.where}`);
  }

  private async expectEmpty(label: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findValueField(label, nth, region, 'expect-empty');
    if (!field.ok) return field.outcome;
    let now = await field.locator.evaluate(fieldValue);
    if (now.kind === 'other') {
      return fail(`${quote(label)} in ${field.where} is not a text field or a native choice box, so the driver cannot tell whether it is empty.`, `Check what it shows with: expect-value ${quote(label)} <text>`);
    }
    const deadline = Date.now() + this.expectMs;
    while ((now.value !== '' || now.unreadable) && Date.now() < deadline) {
      await this.p.waitForTimeout(POLL_MS);
      now = await field.locator.evaluate(fieldValue);
    }
    if (now.unreadable) {
      return fail(`${quote(label)} in ${field.where} is not empty: it shows something that is not a number, which the browser does not give as its value.`, 'Look at the failure screenshot to see what the box shows.');
    }
    if (now.value !== '') {
      return fail(`${quote(label)} in ${field.where} holds ${quote(now.kind === 'select' ? now.label : now.value)}, not nothing, after ${seconds(this.expectMs)}.`, 'If the app is right, change the step; if not, this is a real finding.');
    }
    return pass(`${quote(label)} is empty in ${field.where}`);
  }

  private async expectContrast(text: string, ratio: number | null, region: string | undefined): Promise<StepOutcome> {
    const scoped = await this.scoping(region, this.expectMs);
    if (!scoped.ok) return scoped.outcome;
    const scopes = scoped.scopes ?? (await scopesOf(this.p));
    const finder: Finder = (root, tier) => root.getByText(tier.match, { exact: tier.exact }).and(root.locator(':not(option):not(select)'));
    const found = await findOne(this.p, text, finder, this.expectMs, { scopes });
    if (found.kind === 'many' || found.kind === 'too-few') return ambiguous(found, text, 'expect-contrast');
    if (found.kind === 'none') {
      return fail(`${quote(text)} is not shown as text${scoped.inText} after ${seconds(this.expectMs)} (at ${this.where()}).`, 'Check the wording in the snapshot below.');
    }
    await found.locator.scrollIntoViewIfNeeded({ timeout: this.expectMs }).catch(() => undefined);
    const result = await found.locator.evaluate(contrastProbe, { needle: text, ratio, styleId: FORCE_STYLE });
    if (result.status === 'unmeasurable') {
      return fail(`Could not measure the contrast of ${quote(text)} in ${found.where}: ${result.reason}.`, 'Check this text by eye in a screenshot, or measure text that is drawn on a plain colour.');
    }
    const pieces = mergePieces(result.pieces);
    const worst = pieces.reduce((low, piece) => (piece.ratio / piece.needed < low.ratio / low.needed ? piece : low));
    const details = pieces.length > 1 ? pieces.map(pieceText) : undefined;
    const ok = pieces.every((piece) => piece.ratio >= piece.needed);
    if (!ok) {
      return fail(
        `${quote(text)} in ${found.where}${scoped.note} has contrast ${pieceText(worst)}, below the ${worst.needed}:1 it needs.`,
        'Darken the text or lighten what is behind it (or the reverse in dark mode), then check again.',
      );
    }
    return pass(`${quote(text)} in ${found.where}${scoped.note} has contrast ${pieceText(worst)}`, details);
  }

  private async expectNoSidewaysScroll(): Promise<StepOutcome> {
    await this.quiet(QUIET_CAP_MS);
    const result = await this.p.evaluate(sidewaysProbe);
    const size = `${result.width} px wide`;
    const details: string[] = [];
    for (const scroller of result.scrollers) {
      details.push(
        `${scroller.where} can scroll sideways by ${scroller.px} px${scroller.worst ? `; the widest thing in it is ${scroller.worst.what}, ${scroller.worst.px} px past its right edge` : ''}`,
      );
    }
    for (const cut of result.cutOff.slice(0, 12)) details.push(`${cut.what} is cut off by the right edge of the window by ${cut.px} px`);
    if (result.cutOff.length > 12) details.push(`and ${result.cutOff.length - 12} more things are cut off`);
    const inner = result.inner.map((box) => `${box.what} scrolls sideways inside its own box by ${box.px} px (allowed: a box meant to scroll, and it fits in the window)`);
    if (result.scrollers.length > 0 || result.cutOff.length > 0) {
      const first = result.scrollers[0];
      const headline = first
        ? `${first.where} can scroll sideways by ${first.px} px at ${size}${first.worst ? `; the worst offender is ${first.worst.what}, ${first.worst.px} px past the edge` : ''}`
        : `${result.cutOff[0].what} is cut off by the right edge of the window by ${result.cutOff[0].px} px at ${size}`;
      const more = details.length > 1 ? ` (${details.length - 1} more listed below)` : '';
      return fail(`${headline}${more}.`, 'Make the offender wrap or shrink, or put it in a box that scrolls sideways on its own.', undefined);
    }
    const innerNote = inner.length > 0 ? `; ${inner.length} ${inner.length === 1 ? 'box scrolls' : 'boxes scroll'} sideways inside ${inner.length === 1 ? 'itself' : 'themselves'}, listed below` : '';
    return pass(`nothing scrolls sideways at ${size}: ${result.checked.join(', ')} fit, and nothing shown passes the right edge${innerNote}`, inner.length > 0 ? inner : undefined);
  }

  async snapshotText(scope: 'focus' | 'full', region?: Scope): Promise<{ where: string; text: string }> {
    if (region !== undefined) return { where: region.label, text: collapseChoices(await region.root.ariaSnapshot()) };
    if (scope === 'full') return { where: 'the whole page', text: collapseChoices(await this.p.locator('body').ariaSnapshot()) };
    const [first] = await scopesOf(this.p);
    return { where: first.kind === 'page' ? 'the whole page' : first.label, text: collapseChoices(await first.root.ariaSnapshot()) };
  }

  private async snapshotStep(scope: 'focus' | 'full', index: number, region: string | undefined): Promise<StepOutcome> {
    await this.quiet(QUIET_CAP_MS);
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped.outcome;
    const { where, text } = await this.snapshotText(scope, scoped.scopes?.[0]);
    const file = path.join(this.options.out, `${pad(index)}-snapshot.txt`);
    writeFileSync(file, `${text}\n`);
    const lines = text.split('\n');
    return pass(`${where} at ${this.where()}${scoped.note}, ${lines.length} lines, saved ${shown(file)}`, lines, [file]);
  }

  private async db(sql: string, index: number): Promise<StepOutcome> {
    const saved = await readSavedDatabase(this.p);
    if (!saved.ok) return fail(saved.reason, 'Query again once the page has settled.');
    const result = await queryCopy(saved.bytes, sql);
    if (!result.ok) return fail(result.reason, 'Fix the query and run again.');
    const file = path.join(this.options.out, `${pad(index)}-db.json`);
    writeFileSync(file, `${JSON.stringify(result.rows, null, 2)}\n`);
    const count = result.rows.length;
    return pass(`${count} ${count === 1 ? 'row' : 'rows'}, saved ${shown(file)}`, formatRows(result.rows, PRINTED_ROWS), [file]);
  }

  private async extent(): Promise<Extent> {
    return this.p.evaluate(extentProbe);
  }

  private async screenshot(file: string, full: boolean): Promise<StepOutcome> {
    const target = path.isAbsolute(file) ? file : path.join(this.options.out, file);
    mkdirSync(path.dirname(target), { recursive: true });
    await this.quiet(QUIET_CAP_MS);
    const type = /\.jpe?g$/i.test(target) ? 'jpeg' : 'png';
    const sizeOf = (): string => {
      const size = imageSize(readFileSync(target));
      return size === null ? 'size unreadable' : `${size.width}x${size.height} px`;
    };
    if (!full) {
      await this.p.screenshot({ path: target, type });
      const extent = await this.extent();
      const main = extent.scrollers.find((s) => s.what === 'the main area');
      const more = main ? `; the main area scrolls ${grouped(main.hidden)} px more (use full to capture it)` : extent.scrollers.length > 0 ? `; ${extent.scrollers[0].what} scrolls ${grouped(extent.scrollers[0].hidden)} px more` : '';
      return pass(`saved ${shown(target)} (${sizeOf()}): the window only${more}`, undefined, [target]);
    }
    return this.wholePage(target, type, sizeOf);
  }

  private async wholePage(target: string, type: 'png' | 'jpeg', sizeOf: () => string): Promise<StepOutcome> {
    const original = this.p.viewportSize() ?? { ...DEFAULT_VIEWPORT };
    let extent = await this.extent();
    const startHidden = extent.scrollers.find((s) => s.what === 'the main area')?.hidden ?? 0;
    let height = original.height;
    for (let round = 0; round < 4 && extent.scrollers.length > 0; round++) {
      const grow = Math.max(...extent.scrollers.map((s) => s.hidden));
      const next = Math.min(MAX_SHOT_HEIGHT, height + grow);
      if (next === height) break;
      height = next;
      await this.p.setViewportSize({ width: original.width, height });
      await this.quiet(QUIET_CAP_MS);
      extent = await this.extent();
    }
    const restore = async () => {
      await this.p.setViewportSize(original);
      await this.afterAction();
    };
    if (extent.scrollers.length > 0) {
      const stuck = extent.scrollers[0];
      await restore();
      const reason =
        height >= MAX_SHOT_HEIGHT
          ? `the page is taller than the ${grouped(MAX_SHOT_HEIGHT)} px one screenshot can hold`
          : `${stuck.what} keeps ${grouped(stuck.hidden)} of its ${grouped(stuck.scrollHeight)} px scrolled inside itself even in a ${original.width}x${height} window`;
      return fail(
        `Could not capture the whole page: ${reason}. Nothing was saved as a whole-page image.`,
        'Take screenshot without full for the window, or snapshot in "<region>" to read that part as text.',
      );
    }
    await this.p.screenshot({ path: target, type, fullPage: true });
    const size = imageSize(readFileSync(target));
    const expectedHeight = Math.max(height, extent.documentHeight);
    await restore();
    if (size === null || size.height + 1 < expectedHeight || size.width + 1 < original.width) {
      return fail(
        `The saved image is ${size === null ? 'unreadable' : `${size.width}x${size.height} px`}, smaller than the ${original.width}x${expectedHeight} px page, so it is not the whole page.`,
        'Run the step again; if it repeats, the driver needs a fix in scripts/drive/session.ts.',
        [target],
      );
    }
    const grew = height !== original.height ? `; the window grew to ${original.width}x${height} for the shot and is back to ${original.width}x${original.height}` : '; nothing scrolls, so the window held it all';
    const scrolled = startHidden > 0 ? `, with the ${grouped(startHidden)} px the main area scrolls` : '';
    const sideways = extent.sideways > 1 ? `; the page also scrolls ${grouped(extent.sideways)} px sideways, which the image does not show` : '';
    return pass(`saved ${shown(target)} (${sizeOf()}): the whole page${scrolled}${grew}${sideways}`, undefined, [target]);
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
    if (left.length === 0) return pass('no app errors or warnings so far (known shim noise left out)', undefined, [file]);
    const distinct = lines.length < left.length ? `, ${lines.length} distinct` : '';
    return pass(`${errors} ${errors === 1 ? 'error' : 'errors'} and ${warnings} ${warnings === 1 ? 'warning' : 'warnings'} so far${distinct}, saved ${shown(file)}`, lines, [file]);
  }

  private async reload(): Promise<StepOutcome> {
    await readSavedDatabase(this.p);
    this.inflight.clear();
    await this.p.reload({ waitUntil: 'domcontentloaded', timeout: this.bootMs });
    await this.settle(this.bootMs);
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
