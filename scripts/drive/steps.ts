import { checkSelectOnly } from './select-guard';

export const STEP_GUIDE = [
  {
    name: 'open',
    usage: 'open <feature id or /route>',
    does: 'Start a feature from the map on a clean app and check it looks right, or move to a route inside the running app.',
  },
  {
    name: 'click',
    usage: 'click <name> [#n]',
    does: 'Click the button, link, tab, checkbox, switch or menu item with that accessible name; #2 picks the second of several, in page order.',
  },
  { name: 'fill', usage: 'fill <label> [#n] <value>', does: 'Replace what the field with that label holds with the value.' },
  { name: 'press', usage: 'press <key>', does: 'Press one key or chord, such as Enter, Escape, Tab or Shift+Tab.' },
  {
    name: 'select',
    usage: 'select <label> [#n] <option>',
    does: 'Choose an option in the choice box, list, radio group or tab list with that label.',
  },
  {
    name: 'drop',
    usage: 'drop <label> [#n] <file...>',
    does: 'Hand files to the file input, drop area or browse button with that label.',
  },
  {
    name: 'wait-text',
    usage: 'wait-text <text>',
    does: 'Wait until the text is on the page, as visible text or an accessible label, up to --timeout.',
  },
  {
    name: 'expect-text',
    usage: 'expect-text <text>',
    does: 'Check that the text is on the page, as visible text or an accessible label, within 5 seconds.',
  },
  {
    name: 'expect-no-text',
    usage: 'expect-no-text <text>',
    does: 'Check that the text is not on the page, allowing 5 seconds for it to go.',
  },
  {
    name: 'expect-url',
    usage: 'expect-url <path>',
    does: 'Check the address the app shows, such as /monthly or /investments?manage=accounts.',
  },
  {
    name: 'snapshot',
    usage: 'snapshot [full]',
    does: 'Print the open dialog or the main area as text (headings, labels, values, buttons and their state), or the whole page with full.',
  },
  {
    name: 'db',
    usage: 'db <SELECT ...>',
    does: 'Run one read-only SELECT against a copy of the app database and print the rows as JSON.',
  },
  {
    name: 'screenshot',
    usage: 'screenshot <file.png> [full]',
    does: 'Save a screenshot into the evidence folder, or of the whole scrolling page with full.',
  },
  { name: 'resize', usage: 'resize <width>x<height>', does: 'Change the window size, such as 390x844 or 1440x900.' },
  { name: 'theme', usage: 'theme light|dark', does: 'Switch the system color scheme the app follows.' },
  {
    name: 'console',
    usage: 'console',
    does: 'Print the app console errors and warnings so far, leaving out the known browser-shim noise.',
  },
  { name: 'reload', usage: 'reload', does: 'Let pending saves reach the database, then reload the page.' },
] as const;

export type StepName = (typeof STEP_GUIDE)[number]['name'];

export type Step =
  | { kind: 'open'; target: string }
  | { kind: 'click'; name: string; nth?: number }
  | { kind: 'fill'; label: string; nth?: number; value: string }
  | { kind: 'press'; key: string }
  | { kind: 'select'; label: string; nth?: number; option: string }
  | { kind: 'drop'; label: string; nth?: number; files: string[] }
  | { kind: 'wait-text'; text: string }
  | { kind: 'expect-text'; text: string }
  | { kind: 'expect-no-text'; text: string }
  | { kind: 'expect-url'; path: string }
  | { kind: 'snapshot'; scope: 'focus' | 'full' }
  | { kind: 'db'; sql: string }
  | { kind: 'screenshot'; file: string; full: boolean }
  | { kind: 'resize'; width: number; height: number }
  | { kind: 'theme'; scheme: 'light' | 'dark' }
  | { kind: 'console' }
  | { kind: 'reload' };

export type ParsedStep = { ok: true; step: Step } | { ok: false; error: string };

export const STEP_NAMES: ReadonlySet<string> = new Set(STEP_GUIDE.map((g) => g.name));

export const MIN_SIZE = 200;
export const MAX_SIZE = 5000;

const FEATURE_ID = /^[a-z0-9][a-z0-9-]*$/;

type Token = { value: string; rest: string };
type TokenRead = { ok: true; token: Token | null } | { ok: false; error: string };

function readToken(text: string): TokenRead {
  const trimmed = text.replace(/^\s+/, '');
  if (trimmed === '') return { ok: true, token: null };
  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    let value = '';
    let i = 1;
    while (i < trimmed.length) {
      const ch = trimmed[i];
      if (ch === '\\' && i + 1 < trimmed.length) {
        value += trimmed[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) return { ok: true, token: { value, rest: trimmed.slice(i + 1) } };
      value += ch;
      i += 1;
    }
    return {
      ok: false,
      error: `A ${quote === '"' ? 'double' : 'single'} quote is not closed in: ${trimmed}. Close the quote, or leave the quotes out.`,
    };
  }
  const end = trimmed.search(/\s/);
  return end === -1
    ? { ok: true, token: { value: trimmed, rest: '' } }
    : { ok: true, token: { value: trimmed.slice(0, end), rest: trimmed.slice(end) } };
}

function restText(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  const read = readToken(trimmed);
  if (read.ok && read.token !== null && read.token.rest.trim() === '' && (trimmed[0] === '"' || trimmed[0] === "'")) {
    return read.token.value;
  }
  return trimmed;
}

function usageOf(name: StepName): string {
  return STEP_GUIDE.find((g) => g.name === name)?.usage ?? name;
}

function needs(name: StepName, what: string): ParsedStep {
  return { ok: false, error: `${name} needs ${what}. Write it as: ${usageOf(name)}` };
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}

export function closestName(word: string, names: readonly string[]): string | null {
  let best: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const name of names) {
    const score = name.startsWith(word) || word.startsWith(name) ? 1 : distance(word, name);
    if (score < bestScore) {
      best = name;
      bestScore = score;
    }
  }
  return bestScore <= Math.max(2, Math.floor(word.length / 3)) ? best : null;
}

const ORDINAL_FIRST = /^#(\d+)(?:\s+|$)/;
const ORDINAL_LAST = /^([\s\S]*\S)\s+#(\d+)$/;

type Ordinal = { ok: true; nth?: number; rest: string } | { ok: false; error: string };

function ordinal(value: string, rest: string): Ordinal {
  const nth = Number(value);
  if (nth < 1) return { ok: false, error: `Counting starts at #1 (got #${value}); #1 is the first match in page order.` };
  return { ok: true, nth, rest };
}

function leadingOrdinal(text: string): Ordinal {
  const trimmed = text.trim();
  const match = trimmed.match(ORDINAL_FIRST);
  return match ? ordinal(match[1], trimmed.slice(match[0].length)) : { ok: true, rest: trimmed };
}

const withNth = <T extends object>(step: T, nth: number | undefined): T => (nth === undefined ? step : { ...step, nth });

function labelled(name: 'fill' | 'select', rest: string, build: (label: string, value: string) => Step): ParsedStep {
  const read = readToken(rest);
  if (!read.ok) return { ok: false, error: read.error };
  const what = name === 'fill' ? 'a label and a value' : 'a label and an option';
  if (read.token === null) return needs(name, what);
  const counted = leadingOrdinal(read.token.rest);
  if (!counted.ok) return { ok: false, error: counted.error };
  if (counted.rest === '') return needs(name, what);
  const value = readToken(counted.rest);
  if (!value.ok) return { ok: false, error: value.error };
  return { ok: true, step: withNth(build(read.token.value, restText(counted.rest)), counted.nth) };
}

function textStep(name: 'click' | 'wait-text' | 'expect-text' | 'expect-no-text', rest: string): ParsedStep {
  if (name === 'click') {
    const trimmed = rest.trim();
    const match = trimmed.match(ORDINAL_LAST);
    const counted = match ? ordinal(match[2], match[1]) : { ok: true as const, rest: trimmed };
    if (!counted.ok) return { ok: false, error: counted.error };
    const target = restText(counted.rest);
    if (target === '') return needs('click', 'a name');
    return { ok: true, step: withNth({ kind: 'click' as const, name: target }, counted.nth) };
  }
  const text = restText(rest);
  if (text === '') return needs(name, 'some text');
  return { ok: true, step: { kind: name, text } };
}

function noArguments(name: 'console' | 'reload', rest: string): ParsedStep {
  if (rest.trim() !== '') return { ok: false, error: `${name} takes no arguments. Write it as: ${name}` };
  return { ok: true, step: { kind: name } };
}

export function parseStep(line: string): ParsedStep {
  const source = line.trim();
  if (source === '') {
    return { ok: false, error: 'This step is empty. Start each step with its name, such as open, click or snapshot.' };
  }
  const head = source.split(/\s/, 1)[0];
  const rest = source.slice(head.length);
  switch (head) {
    case 'open': {
      const target = restText(rest);
      if (target === '') return needs('open', 'a feature id or a route');
      if (!target.startsWith('/') && !FEATURE_ID.test(target)) {
        return {
          ok: false,
          error: `"${target}" is neither a route nor a feature id. Routes start with /, and feature ids look like monthly-check-in. List the ids with: npm run drive -- features`,
        };
      }
      return { ok: true, step: { kind: 'open', target } };
    }
    case 'click':
    case 'wait-text':
    case 'expect-text':
    case 'expect-no-text':
      return textStep(head, rest);
    case 'expect-url': {
      const path = restText(rest);
      if (!path.startsWith('/')) return needs('expect-url', 'a path that starts with /');
      return { ok: true, step: { kind: 'expect-url', path } };
    }
    case 'fill':
      return labelled('fill', rest, (label, value) => ({ kind: 'fill', label, value }));
    case 'select':
      return labelled('select', rest, (label, option) => ({ kind: 'select', label, option }));
    case 'press': {
      const key = restText(rest);
      if (key === '') return needs('press', 'a key');
      if (/\s/.test(key)) {
        return { ok: false, error: `press takes one key or chord, such as Enter or Shift+Tab (got "${key}"). Use one press step per key.` };
      }
      return { ok: true, step: { kind: 'press', key } };
    }
    case 'drop': {
      const label = readToken(rest);
      if (!label.ok) return { ok: false, error: label.error };
      if (label.token === null) return needs('drop', 'a label and at least one file');
      const counted = leadingOrdinal(label.token.rest);
      if (!counted.ok) return { ok: false, error: counted.error };
      const files: string[] = [];
      let remaining = counted.rest;
      for (;;) {
        const file = readToken(remaining);
        if (!file.ok) return { ok: false, error: file.error };
        if (file.token === null) break;
        files.push(file.token.value);
        remaining = file.token.rest;
      }
      if (files.length === 0) return needs('drop', 'a label and at least one file');
      return { ok: true, step: withNth({ kind: 'drop' as const, label: label.token.value, files }, counted.nth) };
    }
    case 'snapshot': {
      const scope = rest.trim();
      if (scope === '') return { ok: true, step: { kind: 'snapshot', scope: 'focus' } };
      if (scope === 'full') return { ok: true, step: { kind: 'snapshot', scope: 'full' } };
      return { ok: false, error: `snapshot takes nothing or the word full. Write it as: ${usageOf('snapshot')}` };
    }
    case 'db': {
      const check = checkSelectOnly(restText(rest));
      if (!check.ok) return { ok: false, error: check.reason };
      return { ok: true, step: { kind: 'db', sql: check.sql } };
    }
    case 'screenshot': {
      const file = readToken(rest);
      if (!file.ok) return { ok: false, error: file.error };
      if (file.token === null) return needs('screenshot', 'a file name');
      if (!/\.(png|jpe?g)$/i.test(file.token.value)) {
        return { ok: false, error: `Screenshot files end in .png or .jpg (got "${file.token.value}"). Write it as: ${usageOf('screenshot')}` };
      }
      const flag = file.token.rest.trim();
      if (flag !== '' && flag !== 'full') {
        return { ok: false, error: `screenshot takes a file name and, optionally, the word full. Write it as: ${usageOf('screenshot')}` };
      }
      return { ok: true, step: { kind: 'screenshot', file: file.token.value, full: flag === 'full' } };
    }
    case 'resize': {
      const size = rest.trim().match(/^(\d+)x(\d+)$/i);
      if (!size) return { ok: false, error: `resize takes a size such as 390x844. Write it as: ${usageOf('resize')}` };
      const width = Number(size[1]);
      const height = Number(size[2]);
      if ([width, height].some((n) => n < MIN_SIZE || n > MAX_SIZE)) {
        return { ok: false, error: `Width and height must be between ${MIN_SIZE} and ${MAX_SIZE} pixels (got ${width}x${height}).` };
      }
      return { ok: true, step: { kind: 'resize', width, height } };
    }
    case 'theme': {
      const scheme = rest.trim();
      if (scheme !== 'light' && scheme !== 'dark') {
        return { ok: false, error: `theme takes light or dark. Write it as: ${usageOf('theme')}` };
      }
      return { ok: true, step: { kind: 'theme', scheme } };
    }
    case 'console':
    case 'reload':
      return noArguments(head, rest);
    default: {
      const near = closestName(head, [...STEP_NAMES]);
      return {
        ok: false,
        error: `Unknown step "${head}".${near ? ` Did you mean ${near}?` : ''} The steps are ${[...STEP_NAMES].join(', ')}. See them explained with: npm run drive -- help`,
      };
    }
  }
}

function quoteArg(arg: string): string {
  return arg === '' || /[\s"'\\]/.test(arg) ? `"${arg.replace(/["\\]/g, '\\$&')}"` : arg;
}

export type GroupedSteps = { ok: true; lines: string[] } | { ok: false; error: string };

export function groupStepArgs(args: readonly string[]): GroupedSteps {
  const lines: string[] = [];
  for (const arg of args) {
    const head = arg.trim().split(/\s/, 1)[0];
    if (STEP_NAMES.has(head)) {
      lines.push(arg.trim());
      continue;
    }
    if (lines.length === 0) {
      return {
        ok: false,
        error: `"${arg}" comes before any step name. Start each step with a step name, such as: npm run drive -- open spending snapshot`,
      };
    }
    lines[lines.length - 1] = `${lines[lines.length - 1]} ${quoteArg(arg)}`;
  }
  return { ok: true, lines };
}

export function parseStepFile(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}
