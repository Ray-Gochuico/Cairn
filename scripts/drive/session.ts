import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type ElementHandle, type Frame, type Locator, type Page, type Request, type Route } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Profile } from './args';
import { appConsole, firstSeen, formatConsole, leftOut, leftOutText, type ConsoleEntry } from './console-noise';
import { findFeature } from './feature-format';
import type { Feature } from './feature-map';
import { imageSize, smallerThan } from './image-size';
import {
  CHECKABLE_ROLES,
  CHOICE_ROLES,
  CLICKABLE_ROLES,
  FIELD_ROLES,
  accessibleName,
  byRoles,
  clickables,
  controlLines,
  findOne,
  markLayer,
  namesNear,
  partialCandidates,
  resolveRegion,
  behindNote,
  scopesOf,
  searchedIn,
  tiersFor,
  type Finder,
  type Found,
  type Scope,
  type Tier,
} from './locate';
import {
  ARIA_ROLES,
  CLICKS_KEY,
  LAYER_ATTR,
  REGION_ATTR,
  armClicks,
  caretToEnd,
  contrastProbe,
  coverProbe,
  detailsState,
  dragDrop,
  extentProbe,
  fieldValue,
  mainAreasProbe,
  partialFieldsIn,
  readClicks,
  selectAllIn,
  sidewaysProbe,
  textProbeInPage,
  clearMarks,
  fieldStyles,
  restoreFieldStyles,
  wordsIntoView,
  wordsScrollBack,
  NAME_CAP,
  PLACE_CAP,
  type ClickRecord,
  type ContrastPiece,
  type Extent,
  type LayerResult,
  type MainAreas,
  type PartialField,
  type DatedField,
  type TextFound,
  type TextProbeResult,
} from './page-probes';
import { DEV_STAMP_PATH } from '../dev-servers';
import { BLOCKED_BY_DRIVER, outsideMatcher, outsideSocket, type NetworkSummary } from './network';
import { DriveEnvironmentError } from './server';
import { oneValue, rowsDifference, sameValue, showExpected, showValue, type Row } from './db-checks';
import type { HeldRequest, HoldsRecord } from './report';
import { formatRows, queryCopy, readSavedDatabase, type SaveMarks } from './shim-db';
import { MARKS_KEY, MARKS_VERSION } from './shim-hooks/marks';
import { collapseChoices, snapshotLinesWith } from './snapshot-text';
import { parseStep, type StateCheck, type Step } from './steps';
import { DRIVE_TREE, invocationDir, shown } from './tree';

export const EXPECT_TIMEOUT_MS = 5_000;
export const BOOT_TIMEOUT_MS = 90_000;
export const ANSWER_TIMEOUT_MS = 5_000;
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
const FOUND_ATTR = 'data-cairn-drive-found';
const KEPT_KEY = '__cairnDriveKeptScroll';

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
  answerMs?: number;
  maxDropBytes?: number;
  allowNetwork?: boolean;
}

export type StepOutcome =
  | { ok: true; summary: string; details?: string[]; files?: string[]; warnings?: string[] }
  | { ok: false; problem: string; next: string; files?: string[]; details?: string[]; warnings?: string[] };

export interface ConsoleSummary {
  errors: number;
  warnings: number;
  pageErrors: number;
  leftOut: number;
  lines: string[];
  text: string;
}

export interface FailureEvidence {
  at: string;
  where: string;
  excerpt: string[];
  screenshot: string | null;
  snapshotFile: string | null;
  outlined: string | null;
  scrolledForShot?: boolean;
  warnings?: string[];
}

export function failureShotNote(evidence: { outlined: string | null; scrolledForShot?: boolean }): string {
  if (evidence.outlined === null) return '';
  if (evidence.scrolledForShot === false) return ` (outlined ${evidence.outlined} in red where it is; the page was not scrolled for the shot)`;
  return ` (scrolled to ${evidence.outlined} and outlined it in red)`;
}

export const OUTLINE_ATTR = 'data-cairn-drive-outline';

const pass = (summary: string, details?: string[], files?: string[]): StepOutcome => ({ ok: true, summary, details, files });
const fail = (problem: string, next: string, files?: string[], details?: string[]): StepOutcome => ({ ok: false, problem, next, files, details });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const quote = (text: string) => `"${text}"`;
const allOf = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const seconds = (ms: number) => `${Math.round(ms / 100) / 10} s`;

const whatHidesThePage = ({ open, dialogOver, modal }: MainAreas, layer: LayerResult | null): { over: string | null; aside: string } => {
  const dialog = layer === null || layer.name === '' ? null : `dialog ${quote(layer.name)}`;
  const popup = open === null || open.name === '' ? null : `${open.kind} ${quote(open.name)}`;
  if (dialogOver) return { over: dialog ?? 'the open dialog', aside: '' };
  if (open?.hidesRest === true) return { over: `the open ${popup ?? open.kind}`, aside: '' };
  if (modal?.drawn === true) return { over: `the modal ${modal.path}`, aside: '' };
  const notBehind = 'is open, but the rest of the page is not hidden behind it';
  if (open !== null) return { over: null, aside: ` (${popup === null ? `a ${open.kind}` : `the ${popup}`} ${notBehind})` };
  if (layer?.dialog !== true) return { over: null, aside: '' };
  return { over: null, aside: ` (${dialog ?? 'a dialog'} ${layer.modal ? 'is open, but it is hidden with the main area' : notBehind})` };
};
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

function ordinalWord(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

function pad(index: number): string {
  return String(index).padStart(2, '0');
}

function addressOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? `${parsed.pathname}${parsed.search}` : url;
  } catch {
    return url;
  }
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

function rootText(): string | null {
  const root = document.getElementById('root');
  return root === null ? null : root.innerText;
}

class PageNotSettled extends Error {}

const NO_ANSWER: unique symbol = Symbol('no answer');

async function answered<T>(ask: Promise<T>, ms: number): Promise<T | typeof NO_ANSWER> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<typeof NO_ANSWER>((resolve) => {
    timer = setTimeout(() => resolve(NO_ANSWER), ms);
  });
  try {
    return await Promise.race([ask, late]);
  } finally {
    clearTimeout(timer);
  }
}

const OWN_REQUESTS = '/scripts/drive/shim-hooks/';

function appRootState(): 'ready' | 'loading' | 'empty' | 'missing' {
  const root = document.getElementById('root');
  if (root === null) return 'missing';
  if (root.childElementCount === 0) return 'empty';
  return document.querySelector('[role="status"][aria-label="Loading page"]') ? 'loading' : 'ready';
}

type After = { blank: boolean; note: string };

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

function fileInputName(el: Element): string {
  const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const input = el as HTMLInputElement;
  const own = clean(el.getAttribute('aria-label')) || clean(Array.from(input.labels ?? []).map((l) => l.textContent).join(' '));
  return own !== '' ? `the file input "${own}"` : 'an unnamed file input';
}

function fileInputsOnPage(): string[] {
  const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return Array.from(document.querySelectorAll('input[type="file"]')).map((el) => {
    const input = el as HTMLInputElement;
    const own = clean(el.getAttribute('aria-label')) || clean(Array.from(input.labels ?? []).map((l) => l.textContent).join(' '));
    const holder = el.parentElement?.closest('[aria-label], [role="button"], [role="region"], label, section');
    const holderName = holder ? clean(holder.getAttribute('aria-label') || holder.textContent) : '';
    return `file input ${own !== '' ? `"${own}"` : '(unnamed)'}${holderName !== '' ? ` inside "${holderName}"` : ''}`;
  });
}

interface Usability {
  control: boolean;
  disabled: boolean;
  blocked: string | null;
}

function usabilityProbe(el: Element): Usability {
  const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute('role') ?? '';
  const CONTROL_ROLES = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch', 'option', 'treeitem', 'combobox', 'textbox', 'spinbutton', 'searchbox', 'slider', 'listbox'];
  const control = ['button', 'input', 'select', 'textarea', 'summary'].includes(tag) || (tag === 'a' && el.hasAttribute('href')) || CONTROL_ROLES.includes(role);
  const disabled = el.matches(':disabled') || el.closest('[aria-disabled="true"]') !== null;
  let blocked: string | null = null;
  const inert = el.closest('[inert]');
  if (inert !== null) blocked = `it is inside an inert part of the page (<${inert.tagName.toLowerCase()} inert>)`;
  else if (getComputedStyle(el).pointerEvents === 'none') blocked = 'it takes no pointer events (pointer-events: none)';
  else {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) blocked = 'it takes up no space';
    else {
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (top === null) blocked = 'it is outside the window';
      else if (!(top === el || el.contains(top))) {
        const name = clean(top.getAttribute('aria-label') ?? (top as HTMLElement).innerText);
        blocked = `it is covered by ${top.getAttribute('role') ?? `<${top.tagName.toLowerCase()}>`}${name !== '' ? ` "${name}"` : ''}`;
      }
    }
  }
  return { control, disabled, blocked };
}

function setWriteDelay(args: { key: string; version: number; ms: number }): 'set' | 'missing' | 'old' {
  const marks = (window as unknown as Record<string, { version: number; delayMs: number } | undefined>)[args.key];
  if (marks === undefined) return 'missing';
  if (marks.version !== args.version) return 'old';
  marks.delayMs = args.ms;
  return 'set';
}

function drawOutline(args: { box: { x: number; y: number; width: number; height: number }; attr: string }): void {
  const ring = document.createElement('div');
  ring.setAttribute(args.attr, '');
  ring.setAttribute('aria-hidden', 'true');
  const around = { left: args.box.x - 4, top: args.box.y - 4, right: args.box.x + args.box.width + 4, bottom: args.box.y + args.box.height + 4 };
  const seen = { left: Math.max(0, around.left), top: Math.max(0, around.top), right: Math.min(window.innerWidth, around.right), bottom: Math.min(window.innerHeight, around.bottom) };
  const edge = seen.right > seen.left && seen.bottom > seen.top ? seen : around;
  Object.assign(ring.style, {
    position: 'fixed',
    left: `${edge.left}px`,
    top: `${edge.top}px`,
    width: `${edge.right - edge.left}px`,
    height: `${edge.bottom - edge.top}px`,
    border: '3px solid #d0021b',
    boxShadow: '0 0 0 2px #ffffff',
    borderRadius: '4px',
    boxSizing: 'border-box',
    pointerEvents: 'none',
    zIndex: '2147483647',
  });
  document.body.appendChild(ring);
}

function removeOutline(attr: string): void {
  for (const ring of Array.from(document.querySelectorAll(`[${attr}]`))) ring.remove();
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

type TextTarget = { kind: 'default' } | { kind: 'full' } | { kind: 'whole' } | { kind: 'region'; scope: Scope };

type TextLook =
  | { ok: true; probe: TextProbeResult; found: TextFound[]; label: string; lines: Map<TextFound, string>; modal: Scope | null }
  | { ok: false; reason: string };

const SEEN: ReadonlySet<string> = new Set(['drawn', 'reader', 'label']);
const NOT_SURE_GONE: ReadonlySet<string> = new Set(['drawn', 'reader', 'label', 'unsure']);

function foundNotes(found: TextFound): string {
  const notes: string[] = [];
  if (found.state === 'reader' || found.state === 'label') notes.push(found.reason);
  if (found.ariaHidden && found.state === 'drawn') notes.push('it is drawn, but hidden from screen readers (aria-hidden)');
  return notes.length > 0 ? `; ${notes.join('; ')}` : '';
}

function foundPlace(found: TextFound, scopeLabel: string): string {
  const where = found.where !== '' ? found.where : scopeLabel;
  return `in ${where}, ${found.what}`;
}

function carrying(found: readonly TextFound[]): TextFound | undefined {
  const drawn = found.filter((f) => f.exact && !f.byName);
  const seen = drawn.find((f) => SEEN.has(f.state));
  if (seen !== undefined || drawn.length > 0) return seen;
  return found.find((f) => f.exact && f.byName && SEEN.has(f.state));
}

function alsoLine(f: TextFound, scopeLabel: string): string {
  return `also ${f.exact ? '' : `as "${f.shows}" `}${foundPlace(f, scopeLabel)}: ${f.state}${f.reason !== '' ? ` (${f.reason})` : ''}`;
}

function datedField(field: DatedField): string {
  return `the date or time field ${field.name !== '' ? quote(field.name) : 'with no name'} holds ${quote(field.value)} as its value`;
}

function datedCheck(field: DatedField): string {
  return field.name !== '' ? `expect-value ${quote(field.name)} ${quote(field.value)}` : 'expect-value, naming the field by its label';
}

function datedNote(field: DatedField): string {
  return `${datedField(field)}, which the browser draws in its own form, so text steps leave it out; check it with ${datedCheck(field)}`;
}

function unjudgedNote(probe: TextProbeResult): string {
  if (probe.left === 0) return '';
  const exact = probe.leftExact > 0 ? `, ${probe.leftExact} of them whole words in that case, so it cannot be sure none of those is on show` : '';
  return ` The driver judged ${probe.judged} places where the letters occur and left ${probe.left} more unjudged${exact}.`;
}

function failureDetails(found: readonly TextFound[], unseen: TextFound, scopeLabel: string): string[] {
  const named = unseen.byName ? undefined : found.find((f) => f.exact && f.byName && SEEN.has(f.state));
  const notCounted =
    named !== undefined
      ? [`not counted: the accessible name of ${named.what} in ${named.where !== '' ? named.where : scopeLabel} holds these words too, and a name does not count while the page's own text holds them`]
      : [];
  return [...notCounted, ...found.filter((f) => f !== unseen && f !== named).slice(0, 5).map((f) => alsoLine(f, scopeLabel))];
}

function pieceText(piece: ContrastPiece, placed: boolean): string {
  const shownRatio = Math.floor(piece.ratio * 100) / 100;
  const place = placed ? `, at the ${piece.at} of line ${piece.line}` : '';
  const faded = piece.opacity < 1 ? `, through ${Math.round(piece.opacity * 100)}% opacity` : '';
  return `${shownRatio.toFixed(2)}:1 for "${piece.text}" (${piece.fg} on ${piece.bg}, ${Math.round(piece.fontPx * 10) / 10} px weight ${piece.weight}, ${piece.large ? 'large' : 'normal'} text, needs ${piece.needed}${faded}${place})`;
}

function partialFieldText(field: PartialField): string {
  return `${field.what} shows only part of its value: ${field.px} px of it is past its ${field.axis} edge ("${field.value}")`;
}

function mergePieces(pieces: readonly ContrastPiece[]): ContrastPiece[] {
  const merged = new Map<string, { piece: ContrastPiece; nodes: Map<number, string> }>();
  for (const piece of pieces) {
    const key = [piece.fg, piece.bg, piece.fontPx, piece.weight, piece.needed, piece.opacity].join('|');
    const seen = merged.get(key) ?? { piece: { ...piece }, nodes: new Map<number, string>() };
    if (!seen.nodes.has(piece.node)) seen.nodes.set(piece.node, piece.text);
    merged.set(key, seen);
  }
  return [...merged.values()].map(({ piece, nodes }) => ({
    ...piece,
    text: [...nodes.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, text]) => text)
      .join(' ')
      .slice(0, 60),
  }));
}

const POPUP_SELECTOR = `[${LAYER_ATTR}="popup"]`;

const MARKS = { attrs: [FOUND_ATTR, REGION_ATTR, LAYER_ATTR], outline: OUTLINE_ATTR } as const;

interface Kept {
  words: { el: ElementHandle<Element> | null; label: string; broughtToMiddle: boolean } | null;
  focus: { el: ElementHandle<Element>; label: string } | null;
}

export function contextOptionsFor(options: Pick<SessionOptions, 'video' | 'out'>): BrowserContextOptions {
  return {
    viewport: { ...DEFAULT_VIEWPORT },
    colorScheme: 'light',
    serviceWorkers: 'block',
    ...(options.video ? { recordVideo: { dir: path.join(options.out, '.video'), size: { ...DEFAULT_VIEWPORT } } } : {}),
  };
}

export class Session {
  readonly options: SessionOptions;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private loaded = false;
  private readonly consoleEntries: ConsoleEntry[] = [];
  private readonly inflight = new Set<Request>();
  private restless = '';
  private holds: string[] = [];
  private readonly holdTexts: string[] = [];
  private readonly held = new Map<Request, { route: Route; entry: HeldRequest }>();
  private readonly heldLog: HeldRequest[] = [];
  private holdStart = 0;
  private ownMatched: string[] = [];
  private pageMatched: string[] = [];
  private pageMatchedNow: string[] = [];
  private holdRoute: { matcher: (url: URL) => boolean; handler: (route: Route) => Promise<void> } | null = null;
  private endedWithRun = false;
  private stepIndex = 0;
  private textBefore: string | null = null;
  private readonly dbResults = new Map<string, { step: number; name: string | undefined; sql: string; rows: Row[] }>();
  private readonly outside = new Map<string, { count: number; sockets: number }>();
  private focus: { locator: Locator; label: string } | null = null;
  private words: { index: number; label: string; broughtToMiddle: boolean } | null = null;
  private kept: Kept | null = null;
  private warnings: string[] = [];
  private depth = 0;
  private readonly blockedUrls = new Set<string>();
  private readonly unblocked = new Map<string, number>();
  private closing: Promise<string | null> | null = null;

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

  private get answerMs(): number {
    return this.options.answerMs ?? ANSWER_TIMEOUT_MS;
  }

  private loadsThePage(request: Request): boolean {
    if (!request.isNavigationRequest()) return false;
    try {
      return request.frame() === this.p.mainFrame();
    } catch {
      return false;
    }
  }

  private listen(page: Page): void {
    const origin = new URL(this.options.baseUrl).origin;
    page.on('request', (request) => {
      if (new URL(request.url()).origin === origin) this.inflight.add(request);
      if (this.held.size > 0 && this.loadsThePage(request)) this.leaveHeld();
    });
    page.on('requestfinished', (request) => this.inflight.delete(request));
    page.on('requestfailed', (request) => {
      this.inflight.delete(request);
      const item = this.held.get(request);
      if (item === undefined) return;
      this.held.delete(request);
      item.entry.end = 'given up';
      item.entry.endedAt = this.stepIndex;
    });
    page.on('console', (message) => {
      const type = message.type();
      if (type !== 'error' && type !== 'warning') return;
      const url = message.location().url ?? '';
      if (BLOCKED_BY_DRIVER.test(message.text()) && this.blockedUrls.has(url)) return;
      this.consoleEntries.push({ level: type, text: message.text(), url, at: addressOf(page.url()) });
    });
    if (this.options.allowNetwork === true) {
      const outside = outsideMatcher(this.options.baseUrl);
      const outsideWs = outsideSocket(this.options.baseUrl);
      page.on('request', (request) => {
        if (outside.test(request.url())) this.countOutside(request.url());
      });
      page.on('websocket', (socket) => {
        if (outsideWs(new URL(socket.url()))) this.countOutside(socket.url(), true);
      });
    } else {
      const outsideWs = outsideSocket(this.options.baseUrl);
      page.on('websocket', (socket) => {
        if (!outsideWs(new URL(socket.url()))) return;
        const host = new URL(socket.url()).host;
        this.unblocked.set(host, (this.unblocked.get(host) ?? 0) + 1);
      });
    }
    page.on('pageerror', (error) => {
      this.consoleEntries.push({ level: 'pageerror', text: error.message, url: '', at: addressOf(page.url()) });
    });
  }

  private countOutside(url: string, socket = false): void {
    const host = new URL(url).host;
    const seen = this.outside.get(host) ?? { count: 0, sockets: 0 };
    this.outside.set(host, { count: seen.count + 1, sockets: seen.sockets + (socket ? 1 : 0) });
  }

  async guardNetwork(context: BrowserContext): Promise<void> {
    if (this.options.allowNetwork === true) return;
    await context.route(outsideMatcher(this.options.baseUrl), async (route) => {
      const url = route.request().url();
      this.countOutside(url);
      this.blockedUrls.add(url);
      await route.abort('blockedbyclient');
    });
    await context.routeWebSocket(outsideSocket(this.options.baseUrl), async (socket) => {
      this.countOutside(socket.url(), true);
      await socket.close({ code: 1008, reason: 'cairn drive lets the page reach only the dev server; run with --allow-network to let this through' });
    });
  }

  networkSummary(): NetworkSummary {
    return {
      mode: this.options.allowNetwork === true ? 'allowed' : 'blocked',
      origin: new URL(this.options.baseUrl).origin,
      outside: [...this.outside]
        .map(([host, seen]) => ({ host, count: seen.count, ...(seen.sockets > 0 ? { sockets: seen.sockets } : {}) }))
        .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host)),
      ...(this.unblocked.size > 0
        ? { unblocked: [...this.unblocked].map(([host, count]) => ({ host, count, sockets: count })).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host)) }
        : {}),
    };
  }

  async start(): Promise<void> {
    let browser: Browser;
    try {
      browser = await chromium.launch({ headless: !this.options.headed, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
      throw new DriveEnvironmentError(
        `Playwright could not start Chromium: ${message}. Install the browser with: npx playwright install chromium`,
      );
    }
    this.browser = browser;
    const context = await browser.newContext(contextOptionsFor(this.options));
    this.context = context;
    await this.guardNetwork(context);
    if (this.options.clock !== null) await context.clock.install({ time: this.options.clock });
    await context.addInitScript(countMutations, MUTATIONS);
    const page = await context.newPage();
    this.page = page;
    this.listen(page);
  }

  async ensureLoaded(): Promise<void> {
    if (!this.loaded) await this.navigate('/');
  }

  close(): Promise<string | null> {
    this.closing ??= this.shut();
    return this.closing;
  }

  private async shut(): Promise<string | null> {
    const video = this.page?.video() ?? null;
    const { context, browser } = this;
    this.page = null;
    this.context = null;
    this.browser = null;
    await context?.close().catch(() => undefined);
    let saved: string | null = null;
    if (video !== null) {
      const target = path.join(this.options.out, 'run.webm');
      await video.saveAs(target);
      await video.delete();
      rmSync(path.join(this.options.out, '.video'), { recursive: true, force: true });
      saved = target;
    }
    await browser?.close().catch(() => undefined);
    return saved;
  }

  where(): string {
    const url = new URL(this.p.url());
    return `${url.pathname}${url.search}`;
  }

  private async settle(timeoutMs: number): Promise<boolean> {
    if (this.holds.length > 0) return this.settleHeld(timeoutMs);
    this.restless = 'its app root was empty or showed the loading skeleton until the time ran out';
    await this.p.waitForFunction(settled, undefined, { timeout: timeoutMs, polling: POLL_MS });
    return this.quiet(Math.min(timeoutMs, QUIET_CAP_MS));
  }

  private async settleHeld(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    this.restless = 'its app root was empty until the time ran out';
    for (;;) {
      const root = await this.p.evaluate(appRootState).catch(() => 'missing' as const);
      if (root === 'ready' || root === 'loading' || (this.held.size > 0 && this.busy() === 0)) break;
      if (Date.now() >= deadline) throw new PageNotSettled();
      await this.p.waitForTimeout(POLL_MS);
    }
    return this.quiet(Math.max(Math.min(timeoutMs, QUIET_CAP_MS), deadline - Date.now()));
  }

  private busy(): number {
    let count = 0;
    for (const request of this.inflight) if (!this.held.has(request)) count += 1;
    return count;
  }

  private waitingOn(): string[] {
    const open: string[] = [];
    for (const request of this.inflight) if (!this.held.has(request)) open.push(addressOf(request.url()));
    return open;
  }

  private async quiet(capMs: number): Promise<boolean> {
    const deadline = Date.now() + capMs;
    let seen = -1;
    let quietSince = Date.now();
    let changedAt = -Infinity;
    let waitedAt = -Infinity;
    let waiting: string[] = [];
    while (Date.now() < deadline) {
      const now = await this.p.evaluate(mutationsSoFar, MUTATIONS).catch(() => -1);
      const open = this.waitingOn();
      const at = Date.now();
      if (seen !== -1 && now !== seen) changedAt = at;
      if (open.length > 0) {
        waitedAt = at;
        waiting = open;
      }
      if (now !== seen || open.length > 0) {
        seen = now;
        quietSince = at;
      } else if (at - quietSince >= QUIET_MS) {
        this.restless = '';
        return true;
      }
      await this.p.waitForTimeout(POLL_MS);
    }
    const end = Date.now();
    const reasons: string[] = [];
    if (end - changedAt <= QUIET_MS + POLL_MS) reasons.push('it kept changing');
    if (end - waitedAt <= QUIET_MS + POLL_MS) reasons.push(`the driver had not seen ${plural(waiting.length, 'request')} to the dev server end: ${waiting.join(', ')}`);
    this.restless = reasons.length > 0 ? reasons.join(', and ') : `the time ran out before it had been still for ${QUIET_MS} ms`;
    return false;
  }

  private unsettledWhy(root: 'ready' | 'loading' | 'empty' | 'missing'): string {
    if (root === 'missing') return 'the page has no app root';
    if (root === 'loading' && this.holds.length === 0) return 'it still shows the loading skeleton';
    return this.restless;
  }

  private async afterAction(): Promise<After> {
    const timeoutMs = this.options.timeoutMs;
    const calm = await this.settle(timeoutMs).catch(() => false);
    const root = await this.p.evaluate(appRootState).catch(() => 'missing' as const);
    if (root === 'empty') return { blank: true, note: '' };
    const hold = await this.holdNote();
    if (calm) return { blank: false, note: hold };
    return { blank: false, note: `; the page did not settle within ${seconds(timeoutMs)} after this step (${this.unsettledWhy(root)})${hold}` };
  }

  heldNow(): string[] {
    return [...this.held.values()].map((item) => item.entry.address);
  }

  private pageItself(addresses: readonly string[]): string | null {
    const parts = addresses.flatMap((address) => {
      const texts = this.holds.filter((text) => address.includes(text));
      return texts.length === 0 ? [] : [`the page's own address ${address} also holds ${texts.map(quote).join(' and ')}`];
    });
    return parts.length === 0 ? null : `${parts.join('; ')}; the driver does not hold the page itself`;
  }

  private async holdNote(): Promise<string> {
    if (this.holds.length === 0) return '';
    const itself = this.pageItself(this.pageMatchedNow);
    return `${await this.heldNote()}${itself === null ? '' : `; ${itself}`}`;
  }

  private async heldNote(): Promise<string> {
    const now = this.heldNow();
    const heldText = now.length > 0 ? `held ${plural(now.length, 'request')} (${now.join(', ')})` : this.heldLog.length > this.holdStart ? 'nothing held now' : 'nothing held yet';
    const root = await this.p.evaluate(appRootState).catch(() => 'missing' as const);
    if (root === 'loading') return `; ${heldText}; the page shows its loading screen`;
    if (root === 'missing') return `; ${heldText}; the page has no app root`;
    if (root === 'empty') return `; ${heldText}; the app root holds nothing`;
    const same = now.length > 0 && this.textBefore !== null && (await this.p.evaluate(rootText).catch(() => null)) === this.textBefore;
    return `; ${heldText}; the page shows no loading screen${same ? ' (the app kept the page it had)' : ''}`;
  }

  private heldSentence(): string {
    const now = this.heldNow();
    const itself = this.pageItself(this.pageMatchedNow);
    const page = itself === null ? '' : ` ${itself[0].toUpperCase()}${itself.slice(1)}.`;
    if (now.length > 0) return ` ${plural(now.length, 'request')} ${now.length === 1 ? 'is' : 'are'} held (${now.join(', ')}).${page}`;
    return `${this.heldLog.length > this.holdStart ? ' A hold is on, but nothing is held now.' : ' A hold is on, but nothing is held yet.'}${page}`;
  }

  private leaveHeld(): void {
    for (const [request, item] of [...this.held]) {
      this.held.delete(request);
      item.entry.end = 'left behind';
      item.entry.endedAt = this.stepIndex;
    }
  }

  private async onHoldRoute(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const address = `${url.pathname}${url.search}`;
    if (!this.holds.some((text) => address.includes(text))) {
      await route.fallback().catch(() => undefined);
      return;
    }
    if (url.pathname === DEV_STAMP_PATH || url.pathname.startsWith(OWN_REQUESTS)) {
      if (!this.ownMatched.includes(address)) this.ownMatched.push(address);
      await route.fallback().catch(() => undefined);
      return;
    }
    if (this.loadsThePage(request)) {
      for (const list of [this.pageMatched, this.pageMatchedNow]) if (!list.includes(address)) list.push(address);
      await route.fallback().catch(() => undefined);
      return;
    }
    const entry: HeldRequest = { address, heldAt: this.stepIndex, end: 'held', endedAt: null };
    this.heldLog.push(entry);
    this.held.set(request, { route, entry });
  }

  private async letHeldGo(end: 'released' | 'released when the run ended'): Promise<string[]> {
    const items = [...this.held.values()];
    this.held.clear();
    for (const item of items) {
      item.entry.end = end;
      item.entry.endedAt = end === 'released' ? this.stepIndex : null;
    }
    await Promise.all(items.map((item) => item.route.fallback().catch(() => undefined)));
    return items.map((item) => item.entry.address);
  }

  private async unhold(): Promise<void> {
    this.holds = [];
    this.ownMatched = [];
    this.pageMatched = [];
    const hold = this.holdRoute;
    this.holdRoute = null;
    if (hold !== null && this.page !== null) await answered(this.page.context().unroute(hold.matcher, hold.handler).catch(() => undefined), this.answerMs);
  }

  private async holdRequests(text: string): Promise<StepOutcome> {
    if (this.holds.length === 0) {
      this.holdStart = this.heldLog.length;
      this.ownMatched = [];
      this.pageMatched = [];
    }
    if (!this.holds.includes(text)) this.holds.push(text);
    if (!this.holdTexts.includes(text)) this.holdTexts.push(text);
    if (this.holdRoute === null) {
      const origin = new URL(this.options.baseUrl).origin;
      const hold = { matcher: (url: URL) => url.origin === origin, handler: (route: Route) => this.onHoldRoute(route) };
      this.holdRoute = hold;
      await this.p.context().route(hold.matcher, hold.handler);
    }
    const now = this.heldNow();
    const already = now.length > 0 ? `; ${plural(now.length, 'request')} ${now.length === 1 ? 'is' : 'are'} held now (${now.join(', ')})` : '';
    const here = new URL(this.p.url());
    const itself = this.pageItself(here.origin === new URL(this.options.baseUrl).origin ? [`${here.pathname}${here.search}`] : []);
    return pass(
      `holding every request the page makes to the dev server whose address holds ${this.holds.map(quote).join(' or ')}, until release-requests or the end of the run${already}${itself === null ? '' : `; ${itself}`}`,
    );
  }

  private async releaseRequests(): Promise<StepOutcome> {
    if (this.holds.length === 0) {
      return fail(
        'release-requests found no hold to end: no hold-requests step came since the run started or since the last release-requests.',
        'Put hold-requests <part of address> before the step that makes the request.',
      );
    }
    const texts = this.holds;
    const own = this.ownMatched;
    const itself = this.pageMatched;
    const released = await this.letHeldGo('released');
    await this.unhold();
    const period = this.heldLog.slice(this.holdStart);
    if (period.length === 0) {
      const apart = [...(own.length > 0 ? [`the driver's own (${own.join(', ')})`] : []), ...(itself.length > 0 ? [`the page itself (${itself.join(', ')})`] : [])];
      const apartNote = apart.length > 0 ? `, apart from ${apart.join(' and ')}, which ${itself.length > 0 ? 'the driver' : 'it'} never holds` : '';
      return fail(
        `hold-requests held nothing: no address the page asked for had ${texts.map(quote).join(' or ')} in it${apartNote}.`,
        'Hold a request before the step that makes it: a module the page has loaded already is not asked for again. Give part of the address as the dev server has it, such as /src/pages/setup/SetupWizard.tsx.',
      );
    }
    const timeoutMs = this.options.timeoutMs;
    const calm = await this.settle(timeoutMs).catch(() => false);
    const root = await this.p.evaluate(appRootState).catch(() => 'missing' as const);
    if (root === 'empty') return this.blank('the held requests were let go');
    const gaveUp = period.filter((entry) => entry.end === 'given up').map((entry) => entry.address);
    const left = period.filter((entry) => entry.end === 'left behind').map((entry) => entry.address);
    const parts = [released.length > 0 ? `released ${plural(released.length, 'held request')} (${released.join(', ')})` : 'released no request'];
    if (gaveUp.length > 0) parts.push(`the page gave up on ${plural(gaveUp.length, 'held request')} (${gaveUp.join(', ')})`);
    if (left.length > 0) parts.push(`${plural(left.length, 'held request')} ${left.length === 1 ? 'was' : 'were'} left behind when the page loaded again (${left.join(', ')})`);
    parts.push(
      calm
        ? `the page settled at ${this.where()}`
        : `the page did not settle within ${seconds(timeoutMs)} at ${this.where()} (${this.unsettledWhy(root)})`,
    );
    return pass(parts.join('; '));
  }

  async endHolds(): Promise<{ texts: string[]; released: string[] } | null> {
    if (this.holds.length === 0) return null;
    const texts = [...this.holds];
    const released = await this.letHeldGo('released when the run ended');
    this.endedWithRun = true;
    await this.unhold();
    return { texts, released };
  }

  holdsRecord(): HoldsRecord | null {
    if (this.holdTexts.length === 0) return null;
    return { texts: [...this.holdTexts], requests: this.heldLog.map((entry) => ({ ...entry })), endedWithRun: this.endedWithRun };
  }

  private blank(what: string): StepOutcome {
    return fail(
      `The app went blank after ${what}: its root element holds nothing, which is how a crash looks (at ${this.safeWhere()}).`,
      'Read the console with the console step and look at the failure screenshot.',
    );
  }

  private async resetApp(): Promise<void> {
    if (!this.loaded) return;
    this.inflight.clear();
    await this.p.goto(new URL(DEV_STAMP_PATH, this.options.baseUrl).toString(), { waitUntil: 'domcontentloaded' });
    await this.p.evaluate(clearAppStorage);
    this.loaded = false;
  }

  private async navigate(target: string): Promise<string> {
    const holding = this.holds.length > 0;
    if (!this.loaded) {
      this.inflight.clear();
      await this.p.goto(new URL(target, this.options.baseUrl).toString(), {
        waitUntil: holding ? 'commit' : 'domcontentloaded',
        timeout: this.bootMs,
      });
      this.loaded = true;
      await this.settle(this.bootMs);
    } else {
      await this.p.evaluate(pushRoute, target);
      await this.settle(this.options.timeoutMs);
    }
    if (holding && (await this.p.evaluate(appRootState).catch(() => 'missing' as const)) === 'empty') throw new PageNotSettled();
    return this.where();
  }

  private showWords(look: Extract<TextLook, { ok: true }>, item: TextFound): void {
    const index = look.probe.found.indexOf(item);
    if (index >= 0) this.words = { index, label: `the box that holds ${quote(item.matched)}`, broughtToMiddle: item.broughtToMiddle };
  }

  private aim(locator: Locator, label: string): void {
    this.focus = { locator, label: label.replace(/ \([a-z ]+ match for .*\)$/, '') };
  }

  async run(step: Step, index: number, fileBase: string = invocationDir()): Promise<StepOutcome> {
    const top = this.depth === 0;
    if (top) {
      this.warnings = [];
      await this.letGo(this.kept);
      this.kept = null;
      this.stepIndex = index;
      this.pageMatchedNow = [];
      this.textBefore = this.holds.length > 0 && this.page !== null ? await this.wordsNow(this.page) : null;
    }
    this.focus = null;
    this.words = null;
    this.depth += 1;
    let outcome: StepOutcome | null = null;
    try {
      outcome = await this.runOnce(step, index, fileBase);
      if (top && !outcome.ok && this.holds.length > 0) outcome = { ...outcome, problem: `${outcome.problem}${this.heldSentence()}` };
    } finally {
      this.depth -= 1;
      if (top) {
        if (outcome !== null && !outcome.ok) this.kept = await this.keepForEvidence();
        await this.unmark();
      }
    }
    return top && this.warnings.length > 0 ? { ...outcome, warnings: [...this.warnings] } : outcome;
  }

  private async wordsNow(page: Page): Promise<string | null> {
    const words = await answered(page.evaluate(rootText).catch(() => null), this.answerMs);
    return words === NO_ANSWER ? null : words;
  }

  private framesWithDocument(): Array<{ frame: Frame; name: string }> {
    const top = this.p.mainFrame();
    return this.p
      .frames()
      .filter((frame) => frame === top || frame.url() !== '')
      .map((frame) => ({ frame, name: frame === top ? 'the page' : `the frame at ${frame.url()}` }));
  }

  private async unmark(): Promise<void> {
    if (this.page === null) return;
    const silent = await Promise.all(
      this.framesWithDocument().map(async ({ frame, name }) => {
        const cleared = await answered(frame.evaluate(clearMarks, MARKS).catch(() => undefined), this.answerMs);
        return cleared === NO_ANSWER ? [name] : [];
      }),
    );
    this.warnOfMarks(silent.flat());
  }

  private warnOfMarks(silent: readonly string[]): void {
    if (silent.length === 0) return;
    const [it, inIt] = silent.length === 1 ? ['it', 'it'] : ['they', 'them'];
    const said = `the driver could not take its marks out of ${allOf(silent)}, because ${it} did not answer for ${seconds(this.answerMs)}; they may still be in ${inIt}`;
    if (!this.warnings.includes(said)) this.warnings.push(said);
  }

  private async keepForEvidence(): Promise<Kept> {
    const words = this.words;
    const focus = this.focus;
    this.words = null;
    this.focus = null;
    if (words !== null) {
      const el = await answered(this.p.$(`[${FOUND_ATTR}~="${words.index}"]`).catch(() => null), this.answerMs);
      return { words: { el: el === NO_ANSWER ? null : el, label: words.label, broughtToMiddle: words.broughtToMiddle }, focus: null };
    }
    if (focus === null) return { words: null, focus: null };
    const el = await focus.locator.elementHandle({ timeout: 1000 }).catch(() => null);
    return { words: null, focus: el === null ? null : { el, label: focus.label } };
  }

  private async letGo(kept: Kept | null): Promise<void> {
    await kept?.words?.el?.dispose().catch(() => undefined);
    await kept?.focus?.el.dispose().catch(() => undefined);
  }

  private async shoot(options: { path: string; type?: 'png' | 'jpeg'; fullPage?: boolean }): Promise<void> {
    const inFrames = this.framesWithDocument().map(({ frame, name }) => ({ name, reading: frame.evaluateHandle(fieldStyles).catch(() => null) }));
    await Promise.all(inFrames.map(({ reading }) => answered(reading, this.answerMs)));
    try {
      await this.p.screenshot(options);
    } finally {
      const silent = await Promise.all(
        inFrames.map(async ({ name, reading }) => {
          const fields = await answered(reading, this.answerMs);
          if (fields === NO_ANSWER) return [name];
          if (fields === null) return [];
          const restored = await answered(fields.evaluate(restoreFieldStyles).catch(() => undefined), this.answerMs);
          await fields.dispose().catch(() => undefined);
          return restored === NO_ANSWER ? [name] : [];
        }),
      );
      this.warnOfMarks(silent.flat());
    }
  }

  private async runOnce(step: Step, index: number, fileBase: string): Promise<StepOutcome> {
    try {
      if (step.kind !== 'open' && step.kind !== 'hold-requests' && step.kind !== 'release-requests') await this.ensureLoaded();
      return await this.dispatch(step, index, fileBase);
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
      if (error instanceof PageNotSettled) {
        return fail(
          `The page did not settle: it still shows the loading skeleton, or the app did not start (at ${this.safeWhere()}).`,
          'If the app is slow to start, look at the failure screenshot and raise --timeout; if a held request is code the first screen needs, the app cannot start until release-requests, and there may be no picture until then.',
        );
      }
      if (/ERR_CONNECTION_REFUSED/.test(message)) {
        return fail(
          `The dev server at ${this.options.baseUrl} refused the connection: it went away during the run.`,
          'Run again. If another drive run or npm run drive -- stop ended the server, wait for that first.',
        );
      }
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
        return this.expectText(step.text, this.options.timeoutMs, 'wait', step.region, step.full === true);
      case 'expect-text':
        return this.expectText(step.text, this.expectMs, 'expect', step.region, step.full === true);
      case 'expect-no-text':
        return this.expectNoText(step.text, step.region, step.full === true);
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
      case 'expect-one-main-area':
        return this.expectOneMainArea();
      case 'expect-whole-values':
        return this.expectWholeValues(step.region);
      case 'snapshot':
        return this.snapshotStep(step.scope, index, step.region, step.name);
      case 'names':
        return this.names(step.scope, step.region);
      case 'db':
        return this.db(step.sql, index, step.name);
      case 'expect-db':
        return this.expectDb(step.expected, step.sql, index);
      case 'expect-rows':
        return this.expectRows(step.count, step.sql, index);
      case 'expect-same-rows':
        return this.expectSameRows(step.ref, step.sql, index);
      case 'screenshot':
        return this.screenshot(step.file, step.full);
      case 'resize': {
        await this.p.setViewportSize({ width: step.width, height: step.height });
        const after = await this.afterAction();
        if (after.blank) return this.blank(`resizing the window to ${step.width}x${step.height}`);
        return pass(`the window is ${step.width}x${step.height}${after.note}`);
      }
      case 'theme':
        return this.theme(step.scheme);
      case 'console':
        return this.consoleStep(index);
      case 'expect-no-console-errors':
        return this.expectNoConsoleErrors();
      case 'expect-no-console-warnings':
        return this.expectNoConsoleWarnings();
      case 'reload':
        return this.reload();
      case 'hold-requests':
        return this.holdRequests(step.text);
      case 'release-requests':
        return this.releaseRequests();
      case 'delay-writes':
        return this.delayWrites(step.ms);
    }
  }

  private async scoping(region: string | undefined, timeoutMs: number): Promise<Scoping> {
    if (region === undefined) return { ok: true, scopes: undefined, inText: '', note: '' };
    const found = await resolveRegion(this.p, region, timeoutMs);
    if (!found.ok) return { ok: false, outcome: fail(found.problem, found.next) };
    this.aim(found.scope.root, found.scope.label);
    if (found.warning !== null && !this.warnings.includes(found.warning)) this.warnings.push(found.warning);
    return { ok: true, scopes: [found.scope], inText: ` in ${found.scope.label}`, note: found.note };
  }

  private async open(target: string, index: number): Promise<StepOutcome> {
    if (target.startsWith('/')) {
      const at = await this.navigate(target);
      return pass(`at ${at}${await this.holdNote()}`);
    }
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
    const reached = await this.reachFeature(feature, feature.reach, index, reachBase);
    if (!reached.ok) return fail(`${reached.problem}${profileNote}`, reached.next);
    const at = new URL(this.p.url()).pathname;
    if (feature.route !== '*' && at !== feature.route) {
      return fail(
        `${feature.name} does not look right: the map's steps should end at ${feature.route}, but the app is at ${this.where()}.${profileNote}`,
        `If the app moved the feature on purpose, update its route in scripts/drive/feature-map.ts; if not, this is a regression. See the entry with: npm run drive -- describe ${feature.id}`,
      );
    }
    const checked: string[] = [];
    for (const line of feature.checks) {
      const parsed = parseStep(line);
      if (!parsed.ok) return fail(`The map's check for ${feature.name} is broken: "${line}": ${parsed.error}`, 'Fix the entry in scripts/drive/feature-map.ts.');
      const outcome = await this.run(parsed.step, index);
      if (outcome.ok) checked.push(`${line}  ->  ${outcome.summary}`);
      if (!outcome.ok) {
        return fail(
          `${feature.name} opened at ${this.where()} but does not look right: "${line}" failed. ${outcome.problem}${profileNote}`,
          `If the app changed on purpose, update the checks in scripts/drive/feature-map.ts; if not, this is a regression. See the entry with: npm run drive -- describe ${feature.id}`,
        );
      }
    }
    const made = feature.files && feature.files.length > 0 ? `; handed it ${feature.files.map((f) => f.name).join(', ')}, built by the driver` : '';
    const hold = await this.holdNote();
    return pass(
      `${feature.name} at ${this.where()}${made}; checked ${feature.checks.map((c) => c.replace(/^\S+\s+/, '')).map((c) => (c.includes('"') ? c : quote(c))).join(', ')}${hold}`,
      checked,
      feature.files?.map((f) => path.join(this.options.out, 'files', feature.id, f.name)),
    );
  }

  async reachFeature(feature: Feature, reach: readonly string[], index: number, reachBase: string = DRIVE_TREE): Promise<StepOutcome> {
    for (const line of reach) {
      const parsed = parseStep(line);
      if (!parsed.ok) return fail(`The map's way to reach ${feature.name} has a broken step "${line}": ${parsed.error}`, 'Fix the entry in scripts/drive/feature-map.ts.');
      const outcome =
        parsed.step.kind === 'open' ? pass(`at ${await this.navigate(parsed.step.target)}`) : await this.run(parsed.step, index, reachBase);
      if (!outcome.ok) return fail(`Reaching ${feature.name}, the step "${line}" failed: ${outcome.problem}`, outcome.next);
    }
    return pass(`at ${this.where()}`);
  }

  async freshApp(): Promise<void> {
    await this.resetApp();
    await this.ensureLoaded();
  }

  private async clickProblem(locator: Locator, target: string, error: unknown): Promise<StepOutcome> {
    const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
    if (!/Timeout .*exceeded/i.test(message)) throw error;
    const disabled = await locator.isDisabled({ timeout: 500 }).catch(() => false);
    if (disabled) return fail(`${target} is disabled, so it cannot be clicked.`, `Check it with: expect-disabled ${quote(target.replace(/^\S+ "|"$/g, ''))}`);
    const covered = await locator.evaluate(coverProbe, undefined, { timeout: 500 }).catch(() => null);
    if (covered !== null) {
      return fail(`${target} stayed covered by ${covered} for ${seconds(this.options.timeoutMs)}, so a click would not reach it.`, 'Close what covers it first (press Escape, or click its close button), or look at the failure screenshot.');
    }
    return fail(`Clicking ${target} did not happen within ${seconds(this.options.timeoutMs)}: it never became still, visible and enabled.`, 'Look at the failure screenshot; if the page is slow, raise --timeout.');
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
    this.aim(found.locator, target);
    const how = found.how === 'exact' ? '' : ` (${found.how} match)`;
    const counted = nth !== undefined ? ` (#${nth} read as the ${ordinalWord(nth)} match in page order; quote the name if #${nth} is part of it)` : '';
    if (times > 1) return this.clickFast(found.locator, target, times, `${found.where}${how}${scoped.note}${counted}`);
    const before = await found.locator.evaluate(detailsState, undefined, { timeout: 1000 }).catch(() => ({ isSummary: false, open: false }));
    try {
      await found.locator.click({ timeout: this.options.timeoutMs });
    } catch (error) {
      return this.clickProblem(found.locator, target, error);
    }
    const after = await this.afterAction();
    if (after.blank) return this.blank(`clicking ${target}`);
    if (before.isSummary) {
      const now = await found.locator.evaluate(detailsState, undefined, { timeout: 1000 }).catch(() => null);
      if (now !== null) return pass(`${now.open ? 'opened' : 'closed'} the details row ${target} in ${found.where}${how}${scoped.note}${counted}${after.note}`);
    }
    return pass(`clicked ${target} in ${found.where}${how}${scoped.note}${counted}${after.note}`);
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
    let record: ClickRecord | null = null;
    try {
      for (let i = 0; i < times; i++) await this.p.mouse.click(x, y);
    } finally {
      record = await this.p.evaluate(readClicks, CLICKS_KEY).catch(() => null);
    }
    const after = await this.afterAction();
    if (after.blank) return this.blank(`${times} clicks on ${target}`);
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
    return pass(`${summary}; x${times} was read as ${times} clicks (quote the name if x${times} is part of it)${after.note}`);
  }

  private async findField(
    label: string,
    nth: number | undefined,
    region: string | undefined,
    step: string,
  ): Promise<{ ok: true; locator: Locator; where: string; name: string } | { ok: false; outcome: StepOutcome }> {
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
    const name = await this.controlName(found.locator, found.how, label);
    this.aim(found.locator, name);
    return { ok: true, locator: found.locator, where: `${found.where}${scoped.note}`, name };
  }

  private async controlName(locator: Locator, how: Tier['how'], asked: string): Promise<string> {
    const name = (await accessibleName(locator)) ?? (await locator.evaluate(describeElement, undefined, { timeout: 1000 }).catch(() => quote(asked)));
    return how === 'exact' ? name : `${name} (${how} match for ${quote(asked)})`;
  }

  private async textFieldProblem(locator: Locator, label: string): Promise<StepOutcome | null> {
    const kind = await locator.evaluate(fieldKind);
    if (kind === 'choice') return fail(`${quote(label)} is a choice, not a text field.`, `Use: select ${quote(label)} <option>`);
    if (kind === 'toggle') return fail(`${quote(label)} is a checkbox or radio button.`, `Use: click ${quote(label)}`);
    if (kind === 'file') return fail(`${quote(label)} takes files.`, `Use: drop ${quote(label)} <file...>`);
    if (kind !== 'text') return fail(`${quote(label)} is not a text field.`, 'Run snapshot to see what it is, then click it or select in it.');
    return null;
  }

  private async editProblem(locator: Locator, name: string, label: string, verb: string): Promise<StepOutcome | null> {
    if (await locator.isDisabled({ timeout: 1000 }).catch(() => false)) {
      return fail(`${name} is disabled, so it cannot be ${verb}.`, `Check that it is disabled with: expect-disabled ${quote(label)}`);
    }
    if (!(await locator.isEditable({ timeout: 1000 }).catch(() => false))) {
      return fail(`${name} is read-only, so it cannot be ${verb}.`, `Check what it holds with: expect-value ${quote(label)} <value>`);
    }
    return null;
  }

  private async focusProblem(locator: Locator, name: string): Promise<StepOutcome | null> {
    await locator.focus({ timeout: this.options.timeoutMs });
    const focused = await locator.evaluate((el) => el === document.activeElement || el.contains(document.activeElement), undefined, { timeout: 1000 }).catch(() => false);
    if (focused) return null;
    return fail(
      `${name} did not take the focus (focus is on ${await this.p.evaluate(activeDescription)}), so keystrokes would land somewhere else; nothing was typed.`,
      'Click the field first, or look at the failure screenshot for what holds the focus.',
    );
  }

  private async readField(locator: Locator): Promise<{ value: string; unreadable: boolean } | null> {
    return locator.evaluate(fieldValue, undefined, { timeout: 1000 }).catch(() => null);
  }

  private async fill(label: string, value: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findField(label, nth, region, 'fill');
    if (!field.ok) return field.outcome;
    const problem = (await this.textFieldProblem(field.locator, label)) ?? (await this.editProblem(field.locator, field.name, label, 'filled'));
    if (problem !== null) return problem;
    await field.locator.fill(value, { timeout: this.options.timeoutMs });
    const after = await this.afterAction();
    if (after.blank) return this.blank(`filling ${field.name}`);
    const read = await this.readField(field.locator);
    if (read === null || read.unreadable) {
      return fail(`Filled ${field.name} with ${quote(value)}, but could not read the field back${read?.unreadable ? ': it shows something that is not a number' : ''}.`, `Check what it holds with: expect-value ${quote(label)} ${quote(value)}`);
    }
    if (read.value !== value) {
      return fail(
        `Filled ${field.name} with ${quote(value)}, but the field changed the text to ${quote(read.value)}.`,
        `If that is expected, check it with: expect-value ${quote(label)} ${quote(read.value)}`,
      );
    }
    return pass(`${field.name} holds ${quote(read.value)} in ${field.where}${after.note}`);
  }

  private async typeInto(label: string, text: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findField(label, nth, region, 'type');
    if (!field.ok) return field.outcome;
    const problem = (await this.textFieldProblem(field.locator, label)) ?? (await this.editProblem(field.locator, field.name, label, 'typed into'));
    if (problem !== null) return problem;
    const before = (await this.readField(field.locator))?.value ?? '';
    const unfocused = await this.focusProblem(field.locator, field.name);
    if (unfocused !== null) return unfocused;
    if (!(await field.locator.evaluate(caretToEnd))) await this.p.keyboard.press('End');
    await this.p.keyboard.type(text);
    const after = await this.afterAction();
    if (after.blank) return this.blank(`typing into ${field.name}`);
    const read = await this.readField(field.locator);
    if (read === null) return fail(`Typed ${quote(text)} into ${field.name}, but could not read the field back.`, `Check what it holds with: expect-value ${quote(label)} <value>`);
    if (read.unreadable) {
      return pass(`typed ${quote(text)} into ${field.name} in ${field.where}, key by key; it held ${quote(before)} and now shows text that is not a number, which the browser does not give as its value${after.note}`);
    }
    if (read.value === before) {
      return fail(`Typed ${quote(text)} into ${field.name}, but it still holds ${quote(before)}: the field did not take the keys.`, 'Look at the failure screenshot; the field may refuse these characters or be full.');
    }
    if (read.value !== `${before}${text}`) {
      return fail(
        `Typed ${quote(text)} into ${field.name}, which held ${quote(before)}; it now holds ${quote(read.value)}, not ${quote(`${before}${text}`)}.`,
        `If the field is right to change the text, check it with: expect-value ${quote(label)} ${quote(read.value)}`,
      );
    }
    return pass(`typed ${quote(text)} into ${field.name} in ${field.where}, key by key; it held ${quote(before)} and now holds ${quote(read.value)}${after.note}`);
  }

  private async clearField(label: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findField(label, nth, region, 'clear');
    if (!field.ok) return field.outcome;
    const problem = (await this.textFieldProblem(field.locator, label)) ?? (await this.editProblem(field.locator, field.name, label, 'cleared'));
    if (problem !== null) return problem;
    const before = (await this.readField(field.locator))?.value ?? '';
    const unfocused = await this.focusProblem(field.locator, field.name);
    if (unfocused !== null) return unfocused;
    await field.locator.evaluate(selectAllIn);
    await this.p.keyboard.press('Backspace');
    const after = await this.afterAction();
    if (after.blank) return this.blank(`clearing ${field.name}`);
    const read = await this.readField(field.locator);
    const now = read === null || read.unreadable ? null : read.value;
    if (now !== '') {
      return fail(
        `Selecting everything in ${field.name} and pressing Backspace left it holding ${quote(now ?? 'something the driver cannot read')}.`,
        'The field may put text back on its own. Look at the failure screenshot.',
      );
    }
    return pass(`emptied ${field.name} in ${field.where} with select-all and Backspace; it held ${quote(before)}${after.note}`);
  }

  private async press(key: string): Promise<StepOutcome> {
    try {
      await this.p.keyboard.press(key);
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
      return fail(`The key ${quote(key)} could not be pressed: ${message}`, 'Use key names such as Enter, Escape, Tab, ArrowDown, Shift+Tab or Control+a.');
    }
    const after = await this.afterAction();
    if (after.blank) return this.blank(`pressing ${key}`);
    return pass(`pressed ${key}; focus is on ${await this.p.evaluate(activeDescription)}${after.note}`);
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
    const control = await this.controlName(found.locator, found.how, label);
    this.aim(found.locator, control);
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
      const after = await this.afterAction();
      if (after.blank) return this.blank(`choosing ${quote(chosen)} in ${control}`);
      return pass(`chose ${quote(chosen)} in ${control} in ${found.where}${scoped.note}${after.note}`);
    }
    if (kind === 'radio' || kind === 'tab' || kind === 'listbox') {
      const role = kind === 'listbox' ? 'option' : kind;
      const target = await this.optionIn(found.locator, role, option);
      if (Array.isArray(target)) return noOption(target);
      const name = (await accessibleName(target)) ?? (await target.evaluate(describeElement));
      await target.click({ timeout: this.options.timeoutMs });
      const after = await this.afterAction();
      if (after.blank) return this.blank(`choosing ${name} in ${control}`);
      return pass(`chose ${name} in ${control} in ${found.where}${scoped.note}${after.note}`);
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
    const after = await this.afterAction();
    if (after.blank) return this.blank(`choosing ${name} in ${control}`);
    return pass(`chose ${name} in ${control} in ${found.where}${scoped.note}${after.note}`);
  }

  private async drop(label: string, files: readonly string[], fileBase: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const paths = files.map((f) => path.resolve(fileBase, f));
    const names = paths.map((f) => path.basename(f)).join(', ');
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped.outcome;
    const via = '(a file input, not drag-and-drop)';
    const handTo = async (input: Locator, how: string): Promise<StepOutcome> => {
      const inputName = await input.evaluate(fileInputName, undefined, { timeout: 1000 }).catch(() => 'file input');
      await input.setInputFiles(paths, { timeout: this.options.timeoutMs });
      const after = await this.afterAction();
      if (after.blank) return this.blank(`handing ${names} to ${inputName}`);
      return pass(`handed ${names} to ${inputName}${how}${scoped.inText} ${via}${after.note}`);
    };
    const direct = await findOne(
      this.p,
      label,
      (root, tier) => root.getByLabel(tier.match, { exact: tier.exact }).and(root.locator('input[type="file"]')),
      0,
      { visibleOnly: false, nth, scopes: scoped.scopes },
    );
    if (direct.kind === 'one') return handTo(direct.locator, direct.how === 'exact' ? '' : ` (${direct.how} match for ${quote(label)})`);
    const named = await findOne(
      this.p,
      label,
      (root, tier) => byRoles(root, ['button', 'link', 'region', 'group'], tier).or(root.getByText(tier.match, { exact: tier.exact })),
      this.options.timeoutMs,
      { nth, scopes: scoped.scopes },
    );
    if (named.kind === 'many' || named.kind === 'too-few') return ambiguous(named, label, 'drop');
    if (named.kind === 'none') {
      const known = await this.p.evaluate(fileInputsOnPage).catch(() => [] as string[]);
      return fail(
        `Nothing that takes files is named ${quote(label)} in ${named.where}.${known.length > 0 ? ` The file inputs here: ${known.join('; ')}.` : ' There is no file input here.'}`,
        'Use the name of one of those inputs or the drop area that holds it; run snapshot to see the names.',
      );
    }
    const area = await this.controlName(named.locator, named.how, label);
    const inside = named.locator.locator('input[type="file"]');
    if ((await inside.count()) > 0) return handTo(inside.first(), ` inside ${area}`);
    const labelled = named.locator.locator('xpath=ancestor-or-self::label[1]');
    if ((await labelled.count()) > 0) {
      const control = labelled.locator('input[type="file"]');
      if ((await control.count()) > 0) return handTo(control.first(), ` in the same label as ${area}`);
    }
    const chooser = this.p.waitForEvent('filechooser', { timeout: 3_000 }).catch(() => null);
    await named.locator.click({ timeout: this.options.timeoutMs });
    const opened = await chooser;
    if (opened !== null) {
      await opened.setFiles(paths);
      const after = await this.afterAction();
      if (after.blank) return this.blank(`handing ${names} to the file picker ${area} opened`);
      return pass(`handed ${names} to the file picker ${area} opened${scoped.inText} (a file picker, not drag-and-drop)${after.note}`);
    }
    return fail(
      `${area} holds no file input and opened no file picker when clicked, so it does not take files.`,
      'Run snapshot to find the browse button or drop area, then use its name.',
    );
  }

  private async dragFiles(label: string, files: readonly string[], fileBase: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const paths = files.map((f) => path.resolve(fileBase, f));
    const total = paths.reduce((sum, file) => sum + statSync(file).size, 0);
    const cap = this.options.maxDropBytes ?? MAX_DROP_BYTES;
    if (total > cap) {
      return fail(
        `The files add up to ${grouped(Math.round(total / 1024))} KB, more than the ${grouped(Math.round(cap / 1024))} KB drag-and-drop can carry into the page.`,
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
    const after = result.accepted && result.handled ? await this.afterAction() : { blank: false, note: '' };
    if (after.blank) return this.blank(`dropping files on ${area}`);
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
    return pass(`dropped ${names} on ${area}${scoped.inText} with drag-and-drop events (dragenter, dragover accepted, drop handled), so the app's own drop handler ran${after.note}`);
  }

  private async ariaWithPopups(root: Locator, timeout?: number): Promise<string> {
    const own = await root.ariaSnapshot(timeout === undefined ? undefined : { timeout });
    const popups = this.p.locator(POPUP_SELECTOR);
    const count = await popups.count().catch(() => 0);
    const extra: string[] = [];
    for (let i = 0; i < count; i += 1) extra.push(await popups.nth(i).ariaSnapshot(timeout === undefined ? undefined : { timeout }).catch(() => ''));
    return [own, ...extra].filter((t) => t !== '').join('\n');
  }

  private async lookFor(text: string, target: TextTarget): Promise<TextLook> {
    let root: Locator;
    let mode: 'default' | 'full' | 'region';
    let label: string;
    let modal: Scope | null = null;
    let also: { selector: string; place: string } | undefined;
    if (target.kind === 'region') {
      root = target.scope.root;
      mode = 'region';
      label = target.scope.label;
      if ((await root.count().catch(() => 0)) === 0) return { ok: false, reason: `${label} went away (the page drew it again)` };
    } else {
      const [top] = target.kind !== 'full' ? await scopesOf(this.p) : [null];
      if (top !== null && top.kind === 'dialog' && top.modal) {
        root = top.root;
        mode = 'full';
        label = `${searchedIn(top)}${top.controls !== undefined ? ', nor in the lists, popovers or messages open over it' : ''}`;
        modal = top;
        if (top.controls !== undefined) also = { selector: POPUP_SELECTOR, place: `a list, popover or message over ${top.label}` };
      } else {
        root = this.p.locator('body');
        mode = target.kind === 'default' ? 'default' : 'full';
        label = target.kind === 'default' ? 'the page outside the sidebar' : 'the whole page';
      }
    }
    const probe = await root
      .evaluate(textProbeInPage, { needle: text, mode, styleId: FORCE_STYLE, markAttr: FOUND_ATTR, placeCap: PLACE_CAP, nameCap: NAME_CAP, ...(also !== undefined ? { also } : {}) }, { timeout: 2000 })
      .catch(() => null);
    if (probe === null) return { ok: false, reason: mode === 'region' ? `${label} went away (the page drew it again)` : 'the page could not be searched' };
    if (probe.away) return { ok: false, reason: `${mode === 'region' ? label : (modal?.label ?? 'the page')} went away as the driver looked in it` };
    const lines = new Map<TextFound, string>();
    let snapshot: string | null = null;
    const found: TextFound[] = [];
    for (const item of probe.found) {
      if (!item.crosses) {
        found.push(item);
        continue;
      }
      snapshot ??= collapseChoices(await (also !== undefined ? this.ariaWithPopups(root, 2000) : root.ariaSnapshot({ timeout: 2000 })).catch(() => ''));
      const line = snapshotLinesWith(snapshot, item.exact ? text : item.matched, item.exact)[0];
      if (line === undefined) continue;
      lines.set(item, line.slice(0, 120));
      found.push(item);
    }
    return { ok: true, probe, found, label, lines, modal };
  }

  private async watchText(
    text: string,
    region: string | undefined,
    target: 'default' | 'full' | 'whole',
    timeoutMs: number,
    done: (look: Extract<TextLook, { ok: true }>) => boolean,
  ): Promise<{ ok: true; look: TextLook; scoped: Extract<Scoping, { ok: true }> } | { ok: false; outcome: StepOutcome }> {
    let scoped = await this.scoping(region, timeoutMs);
    if (!scoped.ok) return scoped;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const scope = scoped.scopes?.[0];
      const look = await this.lookFor(text, scope !== undefined ? { kind: 'region', scope } : { kind: target });
      if ((look.ok && done(look)) || Date.now() >= deadline) return { ok: true, look, scoped };
      await this.p.waitForTimeout(TEXT_POLL_MS);
      if (!look.ok && region !== undefined) {
        const again = await this.scoping(region, Math.max(0, deadline - Date.now()));
        if (!again.ok) return again;
        scoped = again;
      }
    }
  }

  private blankReason(probe: TextProbeResult, label: string): string | null {
    if (probe.root === 'empty') return 'the page is blank: the app root holds nothing';
    if (probe.root === 'loading') return 'the page is still loading (it shows the loading skeleton)';
    if (probe.blank) return `${label} is blank`;
    return null;
  }

  private async expectText(text: string, timeoutMs: number, mode: 'wait' | 'expect', region: string | undefined, full: boolean): Promise<StepOutcome> {
    const seen = (look: Extract<TextLook, { ok: true }>) => carrying(look.found) !== undefined;
    const watched = await this.watchText(text, region, full ? 'full' : 'default', timeoutMs, seen);
    if (!watched.ok) return watched.outcome;
    const { look, scoped } = watched;
    const dated = look.ok ? look.probe.dated[0] : undefined;
    const failing = (problem: string, next: string, files?: string[], details?: string[]): StepOutcome =>
      fail(dated === undefined ? problem : `${problem} ${datedNote(dated).replace(/^t/, 'T')}.`, next, files, details);
    const later = mode === 'wait' ? 'Check the wording, or raise --timeout if the page is slow.' : 'Check the wording in the snapshot below. If the text arrives later, use wait-text.';
    if (!look.ok) {
      return fail(`${quote(text)} is not shown${scoped.inText} after ${seconds(timeoutMs)} (at ${this.where()}). The driver could not look: ${look.reason}.`, later);
    }
    const inScope = scoped.inText !== '' ? scoped.inText : ` in ${look.label}`;
    const hit = carrying(look.found);
    if (hit !== undefined) {
      const line = look.lines.get(hit);
      const across = line !== undefined ? `, across elements, on the printed line: ${line}` : '';
      const loading = look.probe.root === 'loading' ? '; the page was still loading' : '';
      const behind = look.modal !== null ? behindNote(look.modal) : '';
      const unjudged = look.probe.left > 0 ? `; ${look.probe.left} more places where the letters occur were not judged` : '';
      return pass(`found ${quote(text)} ${foundPlace(hit, look.label)}${behind}${scoped.note}${across}${foundNotes(hit)}${loading}${unjudged}`);
    }
    const unseen = look.found.find((f) => f.exact);
    if (unseen !== undefined) this.showWords(look, unseen);
    if (unseen !== undefined && unseen.partly !== undefined) {
      return failing(
        `${quote(text)} is only partly on show ${foundPlace(unseen, look.label)}: ${unseen.partly}.${unjudgedNote(look.probe)}`,
        'A person sees only part of these words. If the page should show them whole, this is a real finding; look at the failure screenshot. To check the part that is on show, give only those words.',
        undefined,
        failureDetails(look.found, unseen, look.label),
      );
    }
    if (unseen !== undefined) {
      return failing(
        `${quote(text)} is present ${foundPlace(unseen, look.label)}, but ${unseen.state === 'unsure' ? 'the driver cannot be sure a person sees it' : 'a person cannot see it'}: ${unseen.reason}.${unjudgedNote(look.probe)}`,
        'If the text should show, this is a real finding; look at the failure screenshot.',
        undefined,
        failureDetails(look.found, unseen, look.label),
      );
    }
    const loose = look.found[0];
    if (loose !== undefined && look.probe.leftExact > 0) {
      this.showWords(look, loose);
      return failing(
        `${quote(text)} could not be checked in full${scoped.inText}: of the ${look.probe.judged} places where the letters occur that the driver judged, none is whole words in that case (the page shows ${quote(loose.shows)} ${foundPlace(loose, look.label)}), and it left ${look.probe.left} more unjudged, ${look.probe.leftExact} of them whole words in that case.`,
        'Point at a region with in, or give longer words, so that fewer places hold these letters.',
      );
    }
    if (loose !== undefined) {
      this.showWords(look, loose);
      return failing(
        `${quote(text)} is not shown${scoped.inText} as whole words in that case; the page shows ${quote(loose.shows)} ${foundPlace(loose, look.label)}${loose.state === 'drawn' ? '' : ` (${loose.reason})`}.${unjudgedNote(look.probe)}`,
        'Text checks match whole words in the case given. If that is the text you mean, write it exactly as shown.',
      );
    }
    const blank = this.blankReason(look.probe, look.label);
    if (blank !== null) return failing(`Could not look for ${quote(text)}${scoped.inText}: ${blank}, after ${seconds(timeoutMs)} (at ${this.where()}).${unjudgedNote(look.probe)}`, 'Look at the failure screenshot; if the app is slow to start, raise --timeout.');
    if (region === undefined && !full) {
      const wide = await this.lookFor(text, { kind: 'full' });
      const elsewhere = wide.ok ? carrying(wide.found) : undefined;
      if (wide.ok && elsewhere !== undefined) this.showWords(wide, elsewhere);
      if (elsewhere !== undefined && look.modal !== null) {
        return failing(
          `${quote(text)} is not shown in ${searchedIn(look.modal)}. It is on the page behind that modal dialog, ${foundPlace(elsewhere, 'the page')}, which a person cannot reach while the dialog is open.${unjudgedNote(look.probe)}`,
          `Close the dialog first, or add full after the quoted text to search behind it as well: ${mode === 'wait' ? 'wait-text' : 'expect-text'} ${quote(text)} full`,
        );
      }
      if (elsewhere !== undefined) {
        return failing(
          `${quote(text)} is not shown ${look.label === 'the page outside the sidebar' ? 'outside the sidebar' : `in ${look.label}`}; it is shown ${foundPlace(elsewhere, 'the page')}.${unjudgedNote(look.probe)}`,
          `To check it there, add full after the quoted text: ${mode === 'wait' ? 'wait-text' : 'expect-text'} ${quote(text)} full`,
        );
      }
    }
    return failing(`${quote(text)} is not shown${inScope} after ${seconds(timeoutMs)} (at ${this.where()}).${unjudgedNote(look.probe)}`, later);
  }

  private async expectNoText(text: string, region: string | undefined, full: boolean): Promise<StepOutcome> {
    const gone = (look: Extract<TextLook, { ok: true }>) =>
      !look.found.some((f) => NOT_SURE_GONE.has(f.state)) && this.blankReason(look.probe, look.label) === null && look.probe.left === 0 && look.probe.dated.length === 0;
    const watched = await this.watchText(text, region, full ? 'full' : 'whole', this.expectMs, gone);
    if (!watched.ok) return watched.outcome;
    const { look, scoped } = watched;
    if (!look.ok) {
      return fail(`The driver cannot say ${quote(text)} is gone${scoped.inText}: ${look.reason}, for ${seconds(this.expectMs)}.`, 'Run the step again once the page has settled, or check with snapshot.');
    }
    const visible = look.found.find((f) => NOT_SURE_GONE.has(f.state));
    if (visible !== undefined) this.showWords(look, visible);
    if (visible !== undefined && visible.partly !== undefined) {
      const as = visible.exact ? '' : ` as ${quote(visible.shows)}`;
      return fail(
        `${quote(text)} is still partly shown${as} ${foundPlace(visible, look.label)} after ${seconds(this.expectMs)} (at ${this.where()}): ${visible.partly}.${unjudgedNote(look.probe)}`,
        'Part of it is on show, so a person still sees it. If it should be gone, this is a real finding; look at the failure screenshot. If the page is right to show that part, change the step or point at a region with in.',
      );
    }
    if (visible !== undefined) {
      const as = visible.exact ? '' : ` as ${quote(visible.shows)}`;
      const how =
        visible.state === 'unsure'
          ? `; a person may still see it: ${visible.reason}`
          : visible.state === 'drawn'
            ? ''
            : `; ${visible.reason}`;
      return fail(
        `${quote(text)} is still shown${as} ${foundPlace(visible, look.label)} after ${seconds(this.expectMs)} (at ${this.where()})${how}.${unjudgedNote(look.probe)}`,
        'expect-no-text fails on any case and on part of a word. If the page is right to show it, change the step or point at a region with in; if not, this is a real finding.',
      );
    }
    const blank = this.blankReason(look.probe, look.label);
    if (blank !== null) {
      return fail(`Could not look for ${quote(text)}${scoped.inText}: ${blank}, after ${seconds(this.expectMs)} (at ${this.where()}).${unjudgedNote(look.probe)}`, 'A blank or loading page shows no text at all, so it proves nothing. Look at the failure screenshot.');
    }
    if (look.probe.left > 0) {
      return fail(
        `The driver cannot say ${quote(text)} is gone from ${look.label}${scoped.note}: a person sees none of the ${look.probe.judged} places where the letters occur that it judged, but it left ${look.probe.left} more unjudged.`,
        'Point at a region with in, or give longer words, so that fewer places hold these letters.',
      );
    }
    const dated = look.probe.dated[0];
    if (dated !== undefined) {
      return fail(
        `The driver cannot say ${quote(text)} is gone from ${look.label}${scoped.note}: ${datedField(dated)}, and the browser draws that value in its own form, which the driver does not read, so a person may see these letters there.`,
        `Check the field with ${datedCheck(dated)}, or point at a region that leaves the field out.`,
      );
    }
    const hidden = look.found[0];
    const note = hidden !== undefined ? `; it is present but not visible: ${hidden.reason} (${hidden.what})` : '';
    return pass(`${quote(text)} is not shown in ${look.label}${scoped.note}${note}`);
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

  private async wholeNameMissing(found: Extract<Found, { kind: 'none' }>, name: string, finder: Finder, scopes: Scope[] | undefined, what: string, roles: readonly string[]): Promise<StepOutcome> {
    const partial = await partialCandidates(this.p, name, finder, scopes);
    if (partial.length > 0) {
      return fail(
        `Nothing ${what} is named exactly ${quote(name)} in ${found.where}; expect- steps take the whole name, in any case. Names that hold it: ${partial.join('; ')}.`,
        'Use the whole name as snapshot prints it.',
      );
    }
    const near = await namesNear(found.scopes, roles, name);
    return fail(notFound(found, `${what} is named ${quote(name)} in`, near), 'Run snapshot to see the names and states, then use the exact name.');
  }

  private async expectState(kind: StateCheck, name: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const scoped = await this.scoping(region, this.expectMs);
    if (!scoped.ok) return scoped.outcome;
    const checkable = kind === 'expect-checked' || kind === 'expect-unchecked';
    const finder = checkable ? checkableFinder : controlFinder;
    const found = await findOne(this.p, name, finder, this.expectMs, { nth, scopes: scoped.scopes, wholeName: true });
    if (found.kind === 'many' || found.kind === 'too-few') return ambiguous(found, name, kind);
    if (found.kind === 'none') {
      const roles = checkable ? ['checkbox', 'radio', 'switch'] : [...CLICKABLE_ROLES, ...FIELD_ROLES];
      return this.wholeNameMissing(found, name, finder, scoped.scopes, checkable ? 'that can be ticked' : 'you can use', roles);
    }
    const target = await this.controlName(found.locator, found.how, name);
    this.aim(found.locator, target);
    const where = `${found.where}${scoped.note}`;
    if (checkable) {
      const want = kind === 'expect-checked' ? 'checked' : 'unchecked';
      const deadline = Date.now() + this.expectMs;
      let state = await found.locator.evaluate(checkedState);
      while (state !== want && state !== 'not checkable' && Date.now() < deadline) {
        await this.p.waitForTimeout(POLL_MS);
        state = await found.locator.evaluate(checkedState);
      }
      if (state === 'not checkable') return fail(`${target} in ${where} cannot be ticked or unticked: it has no checked state.`, 'Use expect-value or expect-text for this control.');
      if (state !== want) return fail(`${target} in ${where} is ${state}, not ${want}, after ${seconds(this.expectMs)}.`, 'If the app is right, change the step; if not, this is a real finding.');
      return pass(`${target} is ${want} in ${where}`);
    }
    const read = async (): Promise<Usability> => {
      await found.locator.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => undefined);
      return found.locator.evaluate(usabilityProbe, undefined, { timeout: 1000 }).catch((): Usability => ({ control: true, disabled: false, blocked: 'it went away while being checked' }));
    };
    const want = kind === 'expect-disabled' ? 'disabled' : 'enabled';
    const settledOn = (u: Usability) => (want === 'disabled' ? u.disabled : !u.disabled && u.blocked === null);
    const deadline = Date.now() + this.expectMs;
    let usable = await read();
    if (!usable.control) {
      return fail(`${target} in ${where} is not a control, so it has no enabled or disabled state.`, 'Point at the button, link or field itself; run snapshot to see the names.');
    }
    while (!settledOn(usable) && Date.now() < deadline) {
      await this.p.waitForTimeout(POLL_MS);
      usable = await read();
    }
    if (want === 'disabled') {
      if (usable.disabled) return pass(`${target} is marked disabled in ${where}`);
      const blocked = usable.blocked !== null ? `, though a person cannot use it now: ${usable.blocked}` : '';
      return fail(`${target} in ${where} is not marked disabled (neither disabled nor aria-disabled) after ${seconds(this.expectMs)}${blocked}.`, 'If the app is right, change the step; if not, this is a real finding.');
    }
    if (usable.disabled) return fail(`${target} in ${where} is marked disabled, not enabled, after ${seconds(this.expectMs)}.`, 'If the app is right, change the step; if not, this is a real finding.');
    if (usable.blocked !== null) {
      return fail(`${target} in ${where} is not marked disabled, but a person cannot use it: ${usable.blocked}, after ${seconds(this.expectMs)}.`, 'Look at the failure screenshot to see what is in the way.');
    }
    return pass(`${target} is enabled in ${where}: not marked disabled, not inert, it takes pointer events and nothing covers it`);
  }

  private async findValueField(
    label: string,
    nth: number | undefined,
    region: string | undefined,
    step: string,
  ): Promise<{ ok: true; locator: Locator; where: string; name: string } | { ok: false; outcome: StepOutcome }> {
    const scoped = await this.scoping(region, this.expectMs);
    if (!scoped.ok) return scoped;
    const finder: Finder = (root, tier) => fieldFinder(root, tier).or(byRoles(root, CHOICE_ROLES, tier));
    const found = await findOne(this.p, label, finder, this.expectMs, { nth, scopes: scoped.scopes, wholeName: true });
    if (found.kind === 'many' || found.kind === 'too-few') return { ok: false, outcome: ambiguous(found, label, step) };
    if (found.kind === 'none') {
      return { ok: false, outcome: await this.wholeNameMissing(found, label, finder, scoped.scopes, 'with a value', ['textbox', 'spinbutton', 'searchbox', 'combobox']) };
    }
    const name = await this.controlName(found.locator, found.how, label);
    this.aim(found.locator, name);
    return { ok: true, locator: found.locator, where: `${found.where}${scoped.note}`, name };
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
      return fail(`${field.name} in ${field.where} shows something that is not a number, which the browser does not give as its value.`, 'Look at the failure screenshot to see what the box shows.');
    }
    if (!matches(now)) {
      return fail(`${field.name} in ${field.where} holds ${shownValue}, not ${quote(value)}, after ${seconds(this.expectMs)}.`, 'If the app is right, change the step; if not, this is a real finding.');
    }
    return pass(`${field.name} holds ${shownValue} in ${field.where}`);
  }

  private async expectEmpty(label: string, nth: number | undefined, region: string | undefined): Promise<StepOutcome> {
    const field = await this.findValueField(label, nth, region, 'expect-empty');
    if (!field.ok) return field.outcome;
    let now = await field.locator.evaluate(fieldValue);
    if (now.kind === 'other') {
      return fail(`${field.name} in ${field.where} is not a text field or a native choice box, so the driver cannot tell whether it is empty.`, `Check what it shows with: expect-value ${quote(label)} <text>`);
    }
    const deadline = Date.now() + this.expectMs;
    while ((now.value !== '' || now.unreadable) && Date.now() < deadline) {
      await this.p.waitForTimeout(POLL_MS);
      now = await field.locator.evaluate(fieldValue);
    }
    if (now.unreadable) {
      return fail(`${field.name} in ${field.where} is not empty: it shows something that is not a number, which the browser does not give as its value.`, 'Look at the failure screenshot to see what the box shows.');
    }
    if (now.value !== '') {
      return fail(`${field.name} in ${field.where} holds ${quote(now.kind === 'select' ? now.label : now.value)}, not nothing, after ${seconds(this.expectMs)}.`, 'If the app is right, change the step; if not, this is a real finding.');
    }
    if (now.kind === 'select' && now.label !== '') return pass(`${field.name} has an empty value in ${field.where}: it shows ${quote(now.label)} (empty value)`);
    return pass(`${field.name} is empty in ${field.where}`);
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
    this.aim(found.locator, quote(text));
    await found.locator.scrollIntoViewIfNeeded({ timeout: this.expectMs }).catch(() => undefined);
    const result = await found.locator.evaluate(contrastProbe, { needle: text, ratio, styleId: FORCE_STYLE });
    if (result.status === 'unmeasurable') {
      return fail(`Could not measure the contrast of ${quote(text)} in ${found.where}: ${result.reason}.`, 'Check this text by eye in a screenshot, or measure text that is drawn on a plain colour.');
    }
    const merged = mergePieces(result.pieces);
    const worst = merged.reduce((low, piece) => (piece.ratio / piece.needed < low.ratio / low.needed ? piece : low));
    const placed = merged.length > 1;
    const details = placed ? merged.map((piece) => pieceText(piece, placed)) : undefined;
    const counted = `the worst of ${plural(result.points, 'point')} measured on ${plural(result.lines, 'line')}`;
    if (worst.ratio < worst.needed) {
      return fail(
        `${quote(text)} in ${found.where}${scoped.note} has contrast ${pieceText(worst, placed)}, below the ${worst.needed}:1 it needs; ${counted}.`,
        'Darken the text or lighten what is behind it (or the reverse in dark mode), then check again.',
        undefined,
        details,
      );
    }
    return pass(`${quote(text)} in ${found.where}${scoped.note} has contrast ${pieceText(worst, placed)}; ${counted}`, details);
  }

  private async expectNoSidewaysScroll(): Promise<StepOutcome> {
    await this.quiet(QUIET_CAP_MS);
    const result = await this.p.evaluate(sidewaysProbe);
    const fields = (await this.p.locator('body').evaluate(partialFieldsIn)).partial;
    const size = `${result.width} px wide`;
    const offender = (box: { worst: { what: string; px: number } | null }) =>
      box.worst === null ? '' : box.worst.what.endsWith('sets the page width') ? `; ${box.worst.what}, ${box.worst.px} px past the window` : `; the widest thing in it is ${box.worst.what}, ${box.worst.px} px past its right edge`;
    const details: string[] = [];
    for (const scroller of result.scrollers) details.push(`${scroller.where} can scroll sideways by ${scroller.px} px${offender(scroller)}`);
    for (const box of result.clipped) details.push(`${box.where} hides ${box.px} px of content past its right edge (overflow hidden)${offender(box)}`);
    for (const cut of result.cutOff.slice(0, 12)) details.push(`${cut.what} is cut off by the right edge of the window by ${cut.px} px`);
    if (result.cutOff.length > 12) details.push(`and ${result.cutOff.length - 12} more things are cut off`);
    const inner = result.inner.map((box) => `${box.what} scrolls sideways inside its own box by ${box.px} px (allowed: a box meant to scroll, and it fits in the window)`);
    const fieldLines = fields.map((field) => `field: ${partialFieldText(field)}`);
    const fieldNote =
      fields.length > 0 ? `; ${plural(fields.length, 'text field')} ${fields.length === 1 ? 'shows' : 'show'} only part of ${fields.length === 1 ? 'its value' : 'their values'}, listed below; check fields with expect-whole-values` : '';
    if (details.length > 0) {
      const scroller = result.scrollers[0];
      const box = result.clipped[0];
      const headline = scroller
        ? `${scroller.where} can scroll sideways by ${scroller.px} px at ${size}${scroller.worst ? `; the worst offender is ${scroller.worst.what}, ${scroller.worst.px} px past the edge` : ''}`
        : box
          ? `${box.where} hides ${box.px} px of content past its right edge (overflow hidden) at ${size}${box.worst ? `; the worst offender is ${box.worst.what}, ${box.worst.px} px past the edge` : ''}`
          : `${result.cutOff[0].what} is cut off by the right edge of the window by ${result.cutOff[0].px} px at ${size}`;
      const more = details.length > 1 ? ` (${details.length - 1} more listed below)` : '';
      return fail(`${headline}${more}${fieldNote}.`, 'Make the offender wrap or shrink, or put it in a box that scrolls sideways on its own; hiding the overflow only hides the problem.', undefined, [...details.slice(1), ...fieldLines]);
    }
    const innerNote = inner.length > 0 ? `; ${inner.length} ${inner.length === 1 ? 'box scrolls' : 'boxes scroll'} sideways inside ${inner.length === 1 ? 'itself' : 'themselves'}, listed below` : '';
    const notes = [...inner, ...fieldLines];
    return pass(
      `nothing scrolls sideways at ${size}: ${result.checked.join(', ')} fit, nothing is hidden past a right edge, and nothing shown passes the right edge of the window${innerNote}${fieldNote}`,
      notes.length > 0 ? notes : undefined,
    );
  }

  private async expectOneMainArea(): Promise<StepOutcome> {
    await this.quiet(QUIET_CAP_MS);
    const deadline = Date.now() + this.expectMs;
    let verdict = await this.judgeMainAreas();
    while (verdict.unreached && Date.now() < deadline) {
      await this.p.waitForTimeout(TEXT_POLL_MS);
      verdict = await this.judgeMainAreas();
    }
    if (verdict.aim !== null) this.aim(this.p.locator(verdict.aim.selector), verdict.aim.label);
    return verdict.outcome;
  }

  private async judgeMainAreas(): Promise<{ outcome: StepOutcome; aim: { selector: string; label: string } | null; unreached: boolean }> {
    const look = () => this.p.evaluate(mainAreasProbe, { roles: ARIA_ROLES, layerAttr: LAYER_ATTR });
    let areas = await look();
    let layer: LayerResult | null = null;
    if (areas.mains.some((main) => main.hidden !== null)) {
      layer = await markLayer(this.p);
      areas = await look();
    }
    const at = this.where();
    const next = 'Draw what this screen shows inside one main element, so a screen reader user can jump to it.';
    const { over, aside } = whatHidesThePage(areas, layer);
    const noneOver = (them: string) => `no dialog, menu or list is open over the page that would hide ${them} for the moment${aside}`;
    const counted = over === null ? areas.mains.filter((main) => main.hidden === null) : areas.mains;
    const leftOut = counted.length === 0 ? [] : areas.mains.filter((main) => !counted.includes(main));
    const notCounted = [...areas.skipped, ...leftOut.map((main) => `${main.path} is not counted: ${main.hidden} hides it from a screen reader, and ${noneOver('it')}`)];
    const notes = notCounted.length > 0 ? notCounted : undefined;
    const settled = (outcome: StepOutcome, aim: { selector: string; label: string } | null = null) => ({ outcome, aim, unreached: false });
    if (areas.mains.length === 0) {
      const skeleton = areas.loading[0];
      const lies = skeleton === undefined ? '' : ` The loading screen (status "Loading page") lies at ${skeleton.path}.`;
      return settled(fail(`The page has no main area (at ${at}).${lies}`, next, undefined, notes), skeleton === undefined ? null : { selector: skeleton.selector, label: 'the loading screen' });
    }
    if (counted.length > 1) {
      return settled(fail(`The page has ${counted.length} main areas (at ${at}): ${allOf(counted.map(({ path }) => path))}.`, next, undefined, notes), { selector: counted[1].selector, label: 'the second main area' });
    }
    const main = counted[0] ?? areas.mains[0];
    const several = counted.length === 0 && areas.mains.length > 1;
    const outside = several ? undefined : areas.loading.find((item) => !item.inside.includes(areas.mains.indexOf(main)));
    if (outside !== undefined) {
      const problem = `The loading screen lies outside the one main area (at ${at}): the main area is ${main.path}, and the loading screen (status "Loading page") lies at ${outside.path}.`;
      return settled(fail(problem, next, undefined, notes), { selector: outside.selector, label: 'the loading screen' });
    }
    if (counted.length === 0) {
      const which = several ? `None of the ${areas.mains.length} main areas (${allOf(areas.mains.map(({ path }) => path))}) can` : `The one main area (${main.path}) cannot`;
      const places = allOf([...new Set(areas.mains.flatMap(({ hidden }) => hidden ?? []))]);
      const blocked = areas.modal !== null ? `the modal ${areas.modal.path} is open over the page, but draws nothing` : `${places}, and ${noneOver(several ? 'them' : 'it')}`;
      const hint =
        areas.modal !== null
          ? 'Close that dialog, or give it something to show.'
          : areas.open !== null
            ? `Close the ${areas.open.kind} and run the step again. If it still fails, take aria-hidden or inert off the main area, or off the box around it.`
            : 'Take aria-hidden or inert off the main area, or off the box around it, while nothing is open over the page.';
      const outcome = fail(`${which} be reached by a screen reader (at ${at}): ${blocked}.`, hint, undefined, notes);
      return { outcome, aim: { selector: main.selector, label: several ? 'the first main area' : 'the main area' }, unreached: true };
    }
    const parts = [`one main area (${main.path}) at ${at}`];
    if (main.empty) parts.push('it holds nothing');
    if (areas.loading.length > 0) parts.push('the loading screen is up inside it');
    const held = this.heldNow();
    if (held.length > 0) parts.push(`${plural(held.length, 'request')} held (${held.join(', ')})`);
    if (main.hidden !== null) parts.push(`hidden behind ${over} for now`);
    return settled(pass(parts.join('; '), notes));
  }

  private async expectWholeValues(region: string | undefined): Promise<StepOutcome> {
    await this.quiet(QUIET_CAP_MS);
    const scoped = await this.scoping(region, this.expectMs);
    if (!scoped.ok) return scoped.outcome;
    const scope = scoped.scopes?.[0] ?? (await scopesOf(this.p))[0];
    const deadline = Date.now() + this.expectMs;
    let result = await scope.root.evaluate(partialFieldsIn);
    while (result.partial.length > 0 && Date.now() < deadline) {
      await this.p.waitForTimeout(TEXT_POLL_MS);
      result = await scope.root.evaluate(partialFieldsIn);
    }
    if (result.partial.length > 0) {
      const [first, ...rest] = result.partial;
      const more = rest.length > 0 ? ` (${rest.length} more listed below)` : '';
      return fail(`${partialFieldText(first)}${more}, in ${scope.label}${scoped.note}.`, 'Widen the field or let it wrap, so a person can read the whole value without moving the caret.', undefined, rest.map(partialFieldText));
    }
    if (result.checked === 0) return fail(`No text field is shown in ${scope.label}${scoped.note}, so there was nothing to check.`, 'Point at the region that holds the fields, or check what is shown with snapshot.');
    return pass(`every text field shown in ${scope.label}${scoped.note} shows its whole value (${result.checked} checked)`);
  }

  async snapshotText(scope: 'focus' | 'full', region?: Scope): Promise<{ where: string; text: string }> {
    if (region !== undefined) return { where: region.label, text: collapseChoices(await region.root.ariaSnapshot()) };
    if (scope === 'full') return { where: 'the whole page', text: collapseChoices(await this.p.locator('body').ariaSnapshot()) };
    const [first] = await scopesOf(this.p);
    if (first.kind === 'dialog' && first.modal && first.controls !== undefined) {
      return { where: `${first.label} and the lists, popovers or messages open over it`, text: collapseChoices(await this.ariaWithPopups(first.root)) };
    }
    return { where: first.kind === 'page' ? 'the whole page' : first.label, text: collapseChoices(await first.root.ariaSnapshot()) };
  }

  private async snapshotStep(scope: 'focus' | 'full', index: number, region: string | undefined, name: string | undefined): Promise<StepOutcome> {
    await this.quiet(QUIET_CAP_MS);
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped.outcome;
    const { where, text } = await this.snapshotText(scope, scoped.scopes?.[0]);
    const file = path.join(this.options.out, name === undefined ? `${pad(index)}-snapshot.txt` : `snapshot-${name}.txt`);
    writeFileSync(file, `${text}\n`);
    const lines = text.split('\n');
    return pass(`${where} at ${this.where()}${scoped.note}, ${lines.length} lines, saved ${shown(file)}`, lines, [file]);
  }

  private async names(scope: 'focus' | 'full', region: string | undefined): Promise<StepOutcome> {
    await this.quiet(QUIET_CAP_MS);
    const scoped = await this.scoping(region, this.options.timeoutMs);
    if (!scoped.ok) return scoped.outcome;
    const { where, text } = await this.snapshotText(scope, scoped.scopes?.[0]);
    const lines = controlLines(text);
    if (lines.length === 0) return pass(`no buttons, links, fields, checkboxes or choices in ${where}${scoped.note}`);
    return pass(`${plural(lines.length, 'control')} in ${where}${scoped.note}, named the way expect- steps take them`, lines);
  }

  private async queryRows(sql: string): Promise<{ ok: true; columns: string[]; rows: Row[]; marks: SaveMarks } | { ok: false; outcome: StepOutcome }> {
    const saved = await readSavedDatabase(this.p, this.options.timeoutMs);
    if (!saved.ok) {
      return {
        ok: false,
        outcome: fail(saved.reason, saved.why === 'still writing' ? 'Wait for the page to finish with wait-text, or raise --timeout, then query again.' : 'Do what the reason says, then query again.'),
      };
    }
    const result = await queryCopy(saved.bytes, sql);
    if (!result.ok) return { ok: false, outcome: fail(result.reason, 'Fix the query and run again.') };
    return { ok: true, columns: result.columns, rows: result.rows, marks: saved.marks };
  }

  private saveRows(file: string, rows: readonly Row[]): string {
    writeFileSync(file, `${JSON.stringify(rows, null, 2)}\n`);
    return file;
  }

  private async db(sql: string, index: number, name: string | undefined): Promise<StepOutcome> {
    const read = await this.queryRows(sql);
    if (!read.ok) return read.outcome;
    const file = this.saveRows(path.join(this.options.out, name === undefined ? `${pad(index)}-db.json` : `db-${name}.json`), read.rows);
    const saved = { step: index, name, sql, rows: read.rows };
    this.dbResults.set(`#${index}`, saved);
    if (name !== undefined) this.dbResults.set(name, saved);
    const count = read.rows.length;
    return pass(`${count} ${count === 1 ? 'row' : 'rows'}${name === undefined ? '' : ` as ${name}`}, saved ${shown(file)}`, formatRows(read.rows, PRINTED_ROWS), [file]);
  }

  private async pollRows(sql: string, done: (read: { columns: string[]; rows: Row[] }) => boolean): Promise<{ ok: true; columns: string[]; rows: Row[]; marks: SaveMarks; held: boolean } | { ok: false; outcome: StepOutcome }> {
    const deadline = Date.now() + this.expectMs;
    for (;;) {
      const read = await this.queryRows(sql);
      if (!read.ok) return read;
      const held = done(read);
      if (held || Date.now() >= deadline) return { ...read, held };
      await this.p.waitForTimeout(TEXT_POLL_MS);
    }
  }

  private readNote(marks: SaveMarks): string {
    return `read once every write the app made (${marks.record.writes} this page) had reached its saved copy`;
  }

  private async expectDb(expected: string | null, sql: string, index: number): Promise<StepOutcome> {
    const read = await this.pollRows(sql, (r) => {
      const one = oneValue(r.columns, r.rows);
      return one.ok && sameValue(one.value, expected);
    });
    if (!read.ok) return read.outcome;
    const file = this.saveRows(path.join(this.options.out, `${pad(index)}-db.json`), read.rows);
    const one = oneValue(read.columns, read.rows);
    if (!one.ok) {
      return fail(
        `The SELECT ${one.problem}, after ${seconds(this.expectMs)}; expect-db needs exactly one row with one column. Rows saved ${shown(file)}.`,
        read.rows.length !== 1 ? 'Narrow the SELECT to one row, or count rows with expect-rows.' : 'Select only the column to check.',
        [file],
        formatRows(read.rows, 10),
      );
    }
    if (!read.held) {
      return fail(`The SELECT gave ${showValue(one.value)}, not ${showExpected(expected)}, after ${seconds(this.expectMs)}; ${this.readNote(read.marks)}.`, 'If the app is right, change the step; if not, this is a real finding.', [file]);
    }
    return pass(`the SELECT gave ${showValue(one.value)}, ${this.readNote(read.marks)}; saved ${shown(file)}`, undefined, [file]);
  }

  private async expectRows(count: number, sql: string, index: number): Promise<StepOutcome> {
    const read = await this.pollRows(sql, (r) => r.rows.length === count);
    if (!read.ok) return read.outcome;
    const file = this.saveRows(path.join(this.options.out, `${pad(index)}-db.json`), read.rows);
    const rows = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`;
    if (!read.held) {
      return fail(`The SELECT gave ${rows(read.rows.length)}, not ${count}, after ${seconds(this.expectMs)}; ${this.readNote(read.marks)}.`, 'If the app is right, change the step; if not, this is a real finding.', [file], formatRows(read.rows, 10));
    }
    return pass(`the SELECT gave ${rows(count)}, ${this.readNote(read.marks)}; saved ${shown(file)}`, undefined, [file]);
  }

  private async expectSameRows(ref: string | number, sql: string | undefined, index: number): Promise<StepOutcome> {
    const before = this.dbResults.get(typeof ref === 'number' ? `#${ref}` : ref);
    const named = typeof ref === 'number' ? `step ${ref}` : `the db step named ${ref}`;
    if (before === undefined) {
      return fail(`${named[0].toUpperCase()}${named.slice(1)} saved no rows in this run, so there is nothing to compare with.`, 'Point at a db step that runs and passes before this one, such as: db as balances-before SELECT ...');
    }
    const label = `step ${before.step}${before.name === undefined ? '' : ` (${before.name})`}`;
    const read = await this.pollRows(sql ?? before.sql, (r) => rowsDifference(r.rows, before.rows).length === 0);
    if (!read.ok) return read.outcome;
    const file = this.saveRows(path.join(this.options.out, `${pad(index)}-db.json`), read.rows);
    if (!read.held) {
      const difference = rowsDifference(read.rows, before.rows);
      return fail(`The rows are not the rows ${label} saved, after ${seconds(this.expectMs)}: ${difference[0]}; ${this.readNote(read.marks)}.`, 'If the app is right to change them, change the step; if not, this is a real finding.', [file], difference.slice(1));
    }
    const count = read.rows.length;
    return pass(`the ${count} ${count === 1 ? 'row is' : 'rows are'} the rows ${label} saved${sql === undefined ? ', from the same SELECT' : ''}, ${this.readNote(read.marks)}; saved ${shown(file)}`, undefined, [file]);
  }

  private async extent(): Promise<Extent> {
    return this.p.evaluate(extentProbe);
  }

  private async screenshot(file: string, full: boolean): Promise<StepOutcome> {
    const out = path.resolve(this.options.out);
    const target = path.resolve(out, file);
    if (!target.startsWith(`${out}${path.sep}`)) {
      return fail(`Screenshots are saved in the evidence folder, and ${file} points outside it.`, 'Give a file name or a sub-folder, such as: screenshot shots/monthly.png');
    }
    mkdirSync(path.dirname(target), { recursive: true });
    await this.quiet(QUIET_CAP_MS);
    const type = /\.jpe?g$/i.test(target) ? 'jpeg' : 'png';
    const sizeOf = (): string => {
      const size = imageSize(readFileSync(target));
      return size === null ? 'size unreadable' : `${size.width}x${size.height} px`;
    };
    if (!full) {
      await this.shoot({ path: target, type });
      const [top] = await scopesOf(this.p);
      if (top.kind === 'dialog' && top.modal) return pass(`saved ${shown(target)} (${sizeOf()}): the window only, with ${top.label} open`, undefined, [target]);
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
    try {
      await this.shoot({ path: target, type, fullPage: true });
    } finally {
      await restore();
    }
    const size = imageSize(readFileSync(target));
    const expectedHeight = Math.max(height, extent.documentHeight);
    if (smallerThan(size, { width: original.width, height: expectedHeight })) {
      return fail(
        `The saved image is ${size === null ? 'unreadable' : `${size.width}x${size.height} px`}, smaller than the ${original.width}x${expectedHeight} px page, so it is not the whole page.`,
        'Run the step again; if it repeats, the driver needs a fix in scripts/drive/session.ts.',
        [target],
      );
    }
    const grew = height !== original.height ? `; the window grew to ${original.width}x${height} for the shot and is back to ${original.width}x${original.height}` : '; nothing scrolls, so the window held it all';
    const scrolled = startHidden > 0 ? `, with the ${grouped(startHidden)} px the main area scrolls` : '';
    const sideways = extent.sideways > 1 ? `; the page also scrolls ${grouped(extent.sideways)} px sideways, which the image does not show` : '';
    const inside = extent.sidewaysInside;
    const widestInside = Math.max(0, ...inside.map((box) => box.hidden));
    const insideNote =
      inside.length > 0
        ? `; ${inside.length} ${inside.length === 1 ? 'box scrolls' : 'boxes scroll'} sideways inside ${inside.length === 1 ? 'itself' : 'themselves'} (${inside
            .slice(0, 4)
            .map((box) => box.what)
            .join(', ')}${inside.length > 4 ? ` and ${inside.length - 4} more` : ''}, up to ${grouped(widestInside)} px), which the image does not show`
        : '';
    return pass(`saved ${shown(target)} (${sizeOf()}): the whole page${scrolled}${grew}${sideways}${insideNote}`, undefined, [target]);
  }

  private async theme(scheme: 'light' | 'dark'): Promise<StepOutcome> {
    await this.p.emulateMedia({ colorScheme: scheme });
    const wantDark = scheme === 'dark';
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      if ((await this.p.evaluate(isDarkNow)) === wantDark) {
        const after = await this.afterAction();
        if (after.blank) return this.blank(`switching to the ${scheme} color scheme`);
        return pass(`the app follows the ${scheme} color scheme${after.note}`);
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
    const noise = leftOutText(leftOut(this.consoleEntries));
    const file = path.join(this.options.out, `${pad(index)}-console.txt`);
    writeFileSync(file, lines.length > 0 ? `${lines.join('\n')}\n` : '');
    const errors = left.filter((e) => e.level !== 'warning').length;
    const warnings = left.length - errors;
    if (left.length === 0) return pass(`no app errors or warnings so far (${noise})`, undefined, [file]);
    const distinct = lines.length < left.length ? `, ${lines.length} distinct` : '';
    return pass(`${errors} ${errors === 1 ? 'error' : 'errors'} and ${warnings} ${warnings === 1 ? 'warning' : 'warnings'} so far${distinct} (${noise}), saved ${shown(file)}`, lines, [file]);
  }

  consoleSummary(): ConsoleSummary {
    const left = appConsole(this.consoleEntries);
    const lines = formatConsole(left);
    const pageErrors = left.filter((e) => e.level === 'pageerror').length;
    const errors = left.filter((e) => e.level === 'error').length;
    const warnings = left.length - errors - pageErrors;
    const noise = leftOut(this.consoleEntries);
    const text = `${plural(pageErrors, 'page error')}, ${plural(errors, 'error')} and ${plural(warnings, 'warning')} from the app (${leftOutText(noise)})`;
    return { errors, warnings, pageErrors, leftOut: noise, lines, text };
  }

  private async expectNoConsoleErrors(): Promise<StepOutcome> {
    const summary = this.consoleSummary();
    const noise = leftOutText(summary.leftOut);
    const bad = formatConsole(appConsole(this.consoleEntries).filter((e) => e.level !== 'warning'));
    if (summary.errors + summary.pageErrors > 0) {
      return fail(`The app logged ${plural(summary.pageErrors, 'page error')} and ${plural(summary.errors, 'console error')} so far (${noise}).`, 'Read each error listed below; fix the cause or, if it is known shim noise, add it to scripts/drive/console-noise.ts.', undefined, bad);
    }
    const warned = summary.warnings > 0 ? '; check them with expect-no-console-warnings' : '';
    return pass(`no page errors and no console errors so far; ${plural(summary.warnings, 'warning')} (${noise})${warned}`);
  }

  private async expectNoConsoleWarnings(): Promise<StepOutcome> {
    const summary = this.consoleSummary();
    const others = `${plural(summary.errors, 'console error')} and ${plural(summary.pageErrors, 'page error')} (${leftOutText(summary.leftOut)})`;
    const pointer = summary.errors + summary.pageErrors > 0 ? '; check them with expect-no-console-errors' : '';
    const warnings = appConsole(this.consoleEntries).filter((e) => e.level === 'warning');
    if (warnings.length === 0) return pass(`no console warnings so far; ${others}${pointer}`);
    const lines = firstSeen(warnings);
    return fail(
      `The app logged ${plural(warnings.length, 'console warning')} so far (${lines.length} distinct). It also logged ${others}${pointer}.`,
      'Read each warning listed below; fix the cause or, if the browser shim itself logs it and the packaged app cannot, add it to scripts/drive/console-noise.ts.',
      undefined,
      lines,
    );
  }

  private async reload(): Promise<StepOutcome> {
    const saved = await readSavedDatabase(this.p, this.options.timeoutMs);
    const saves = saved.ok
      ? 'after every write the app made had reached its saved copy'
      : saved.why === 'no database'
        ? 'with no database saved yet'
        : saved.why === 'still writing'
          ? `though pending saves did not settle within ${seconds(this.options.timeoutMs)} (the app kept writing), so a save may have been cut off`
          : `though the driver could not tell whether pending saves had landed (${saved.why === 'no marks' ? 'the page has no save marks from the driver' : 'its save marks are broken'}), so a save may have been cut off: ${saved.reason}`;
    this.inflight.clear();
    const holding = this.holds.length > 0;
    await this.p.reload({ waitUntil: holding ? 'commit' : 'domcontentloaded', timeout: this.bootMs });
    await this.settle(this.bootMs);
    if (holding && (await this.p.evaluate(appRootState).catch(() => 'missing' as const)) === 'empty') throw new PageNotSettled();
    return pass(`reloaded at ${this.where()} ${saves}${await this.holdNote()}`);
  }

  private async delayWrites(ms: number): Promise<StepOutcome> {
    const set = await this.p.evaluate(setWriteDelay, { key: MARKS_KEY, version: MARKS_VERSION, ms });
    if (set === 'missing') {
      return fail(
        'The page has no save marks from the driver, so writes cannot be held: the app was not served through scripts/drive/shim-hooks.',
        'If the dev server started before the driver had them, stop it with npm run drive -- stop, then run again.',
      );
    }
    if (set === 'old') return fail('The page carries save marks from older driver code, so writes cannot be held.', 'Stop the dev server with npm run drive -- stop, then run again.');
    if (ms === 0) return pass('database writes and stubbed file writes run at once again');
    return pass(`every database write and stubbed file write now waits ${grouped(ms)} ms before it runs, until delay-writes 0, the next open of a feature or a reload; db waits for held writes`);
  }

  private async outlineWords(words: { el: ElementHandle<Element>; label: string; broughtToMiddle: boolean }): Promise<{ label: string; scrolled: boolean } | null> {
    const shot = await answered(words.el.evaluate(wordsIntoView, { key: KEPT_KEY, broughtToMiddle: words.broughtToMiddle }).catch(() => null), this.answerMs);
    if (shot === NO_ANSWER || shot === null || shot.box.width <= 0 || shot.box.height <= 0) return null;
    return (await this.outlineDrawn(shot.box)) ? { label: words.label, scrolled: shot.scrolled } : null;
  }

  private async outlineDrawn(box: { x: number; y: number; width: number; height: number }): Promise<boolean> {
    return (await answered(this.p.evaluate(drawOutline, { box, attr: OUTLINE_ATTR }).then(() => true, () => false), this.answerMs)) === true;
  }

  private async outlineFocus(focus: { el: ElementHandle<Element>; label: string } | null): Promise<{ label: string } | null> {
    if (focus === null) return null;
    try {
      await focus.el.scrollIntoViewIfNeeded({ timeout: 1000 });
      const box = await answered(focus.el.boundingBox(), this.answerMs);
      if (box === NO_ANSWER || box === null) return null;
      return (await this.outlineDrawn(box)) ? { label: focus.label } : null;
    } catch {
      return null;
    }
  }

  async failureEvidence(index: number): Promise<FailureEvidence> {
    const kept = this.kept;
    this.kept = null;
    const warned = this.warnings.length;
    let evidence: FailureEvidence;
    try {
      evidence = await this.gatherEvidence(index, kept);
    } finally {
      await this.unmark();
      await this.letGo(kept);
    }
    const warnings = this.warnings.slice(warned);
    return warnings.length > 0 ? { ...evidence, warnings } : evidence;
  }

  private async gatherEvidence(index: number, kept: Kept | null): Promise<FailureEvidence> {
    const at = this.safeWhere();
    const unread = (why: string) => ({ at, where: 'the page', excerpt: [`(the page ${why})`], snapshotFile: null });
    if ((await answered(this.p.evaluate(appRootState).catch(() => null), this.answerMs)) === NO_ANSWER) {
      return { ...unread('did not answer, so it could not be read'), screenshot: null, outlined: null };
    }
    const screenshot = path.join(this.options.out, `failure-step-${pad(index)}.png`);
    const snapshotFile = path.join(this.options.out, `failure-step-${pad(index)}.txt`);
    const words = kept?.words ?? null;
    const wordsShot = words?.el != null ? await this.outlineWords({ ...words, el: words.el }) : null;
    const outlined = words !== null ? wordsShot : await this.outlineFocus(kept?.focus ?? null);
    let shot: string | null = null;
    try {
      await this.shoot({ path: screenshot });
      shot = screenshot;
    } catch {
      shot = null;
    }
    await answered(this.p.evaluate(removeOutline, OUTLINE_ATTR).catch(() => undefined), this.answerMs);
    if (words?.el != null) await answered(this.p.evaluate(wordsScrollBack, KEPT_KEY).catch(() => undefined), this.answerMs);
    const measured = shot !== null && wordsShot !== null ? { scrolledForShot: wordsShot.scrolled } : {};
    const picture = { screenshot: shot, outlined: shot === null ? null : (outlined?.label ?? null), ...measured };
    try {
      const snap = await answered(this.snapshotText('focus'), Math.max(this.answerMs, this.options.timeoutMs));
      if (snap === NO_ANSWER) return { ...unread('could not be read'), ...picture };
      const lines = snap.text.split('\n');
      writeFileSync(snapshotFile, `${snap.text}\n`);
      const excerpt = lines.length > EXCERPT_LINES ? [...lines.slice(0, EXCERPT_LINES), `... ${lines.length - EXCERPT_LINES} more lines in ${shown(snapshotFile)}`] : lines;
      return { at, where: snap.where, excerpt, snapshotFile, ...picture };
    } catch {
      return { ...unread('could not be read'), ...picture };
    }
  }
}
