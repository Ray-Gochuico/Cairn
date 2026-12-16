import { checkSelectOnly } from './select-guard';
import { MAX_WRITE_DELAY_MS } from './shim-hooks/marks';

export const STEP_GUIDE = [
  {
    name: 'open',
    usage: 'open <feature or /route>',
    does: 'Start a feature from the map on a clean app and check it looks right (by id, name or sidebar label), or move to a route inside the running app.',
  },
  {
    name: 'click',
    usage: 'click <name> [#n] [x2]',
    does: 'Click the button, link, tab, checkbox, switch, menu item or details row with that name; #2 picks the second of several; x2 sends two clicks with no wait between them.',
  },
  { name: 'fill', usage: 'fill <label> [#n] <value>', does: 'Replace what the field with that label holds with the value.' },
  {
    name: 'type',
    usage: 'type <label> [#n] <text>',
    does: 'Type the text into the field with real keystrokes, after what it already holds.',
  },
  { name: 'clear', usage: 'clear <label> [#n]', does: 'Empty the field with real keystrokes: select everything in it, then Backspace.' },
  { name: 'press', usage: 'press <key>', does: 'Press one key or chord, such as Enter, Escape, Tab or Shift+Tab.' },
  {
    name: 'select',
    usage: 'select <label> [#n] <option>',
    does: 'Choose an option in the choice box, list, radio group or tab list with that label.',
  },
  {
    name: 'drop',
    usage: 'drop [--drag] <label> [#n] <file...>',
    does: 'Hand files to the file input, drop area or browse button with that label; with --drag, fire drag-and-drop events on the drop area so its own drop handler runs.',
  },
  {
    name: 'wait-text',
    usage: 'wait-text <text> [full]',
    does: 'Wait until the text is shown, up to --timeout; full after quoted text searches the sidebar and the page behind a modal dialog too.',
  },
  {
    name: 'expect-text',
    usage: 'expect-text <text> [full]',
    does: 'Check that a person can see the text, as whole words in the given case, within 5 seconds; full after quoted text searches the sidebar and the page behind a modal dialog too.',
  },
  {
    name: 'expect-no-text',
    usage: 'expect-no-text <text> [full]',
    does: 'Check that a person cannot see the text in any case or as part of a word, allowing 5 seconds for it to go; full after quoted text searches the page behind a modal dialog too.',
  },
  {
    name: 'expect-url',
    usage: 'expect-url <path>',
    does: 'Check the address the app shows, such as /monthly or /investments?manage=accounts.',
  },
  { name: 'expect-checked', usage: 'expect-checked <name> [#n]', does: 'Check that the checkbox, radio button or switch is ticked.' },
  { name: 'expect-unchecked', usage: 'expect-unchecked <name> [#n]', does: 'Check that the checkbox, radio button or switch is not ticked.' },
  {
    name: 'expect-value',
    usage: 'expect-value <label> [#n] <value>',
    does: 'Check exactly what the field holds, or the option the choice box shows.',
  },
  { name: 'expect-empty', usage: 'expect-empty <label> [#n]', does: 'Check that the field holds nothing.' },
  { name: 'expect-disabled', usage: 'expect-disabled <name> [#n]', does: 'Check that the control is marked disabled (disabled or aria-disabled).' },
  {
    name: 'expect-enabled',
    usage: 'expect-enabled <name> [#n]',
    does: 'Check that the control is not marked disabled and a person can use it: not inert, taking pointer events and not covered.',
  },
  {
    name: 'expect-contrast',
    usage: 'expect-contrast <text> [ratio:1]',
    does: 'Measure the text against the colour drawn behind it on every line it covers (where on each line: see Limits), blending through faded boxes; it fails when the worst point is below the ratio (4.5:1, or 3:1 for large text, unless given as 7:1).',
  },
  {
    name: 'expect-no-sideways-scroll',
    usage: 'expect-no-sideways-scroll',
    does: 'Check that the page, the main area and an open dialog cannot scroll sideways, and nothing shown is cut off at the right edge of the window.',
  },
  {
    name: 'expect-one-main-area',
    usage: 'expect-one-main-area',
    does: 'Check that the page has exactly one main area and that the loading screen, when it is up, lies inside it.',
  },
  {
    name: 'expect-whole-values',
    usage: 'expect-whole-values',
    does: 'Check that every text field shown in the open dialog, the main area or a region shows its whole value, with nothing past its right edge.',
  },
  {
    name: 'expect-db',
    usage: 'expect-db <value> <SELECT ...>',
    does: 'Check that the SELECT gives exactly one row with one column holding the value (a number, text, or null), within 5 seconds.',
  },
  {
    name: 'expect-rows',
    usage: 'expect-rows <n> <SELECT ...>',
    does: 'Check that the SELECT gives exactly n rows, within 5 seconds.',
  },
  {
    name: 'expect-same-rows',
    usage: 'expect-same-rows <db step name or number> [SELECT ...]',
    does: 'Check that the rows now are the rows an earlier db step saved; without a SELECT it runs that step\'s SELECT again.',
  },
  {
    name: 'snapshot',
    usage: 'snapshot [as <name>] [full]',
    does: 'Print the open dialog, the main area, a region or with full the whole page as text: headings, labels, values, buttons and their state.',
  },
  {
    name: 'names',
    usage: 'names [full]',
    does: 'Print each button, link, field, checkbox and choice in the open dialog, the main area, a region or with full the whole page, by the whole name expect- steps take, with its state.',
  },
  {
    name: 'db',
    usage: 'db [as <name>] <SELECT ...>',
    does: 'Run one read-only SELECT against the saved copy of the app database, once every write the app made has reached it, and print the rows as JSON.',
  },
  {
    name: 'screenshot',
    usage: 'screenshot <file.png> [full]',
    does: 'Save a screenshot of the window, or with full of the whole page with everything the main area scrolls; the result gives its real size in pixels.',
  },
  { name: 'resize', usage: 'resize <width>x<height>', does: 'Change the window size, such as 390x844 or 1440x900.' },
  { name: 'theme', usage: 'theme light|dark', does: 'Switch the system color scheme the app follows.' },
  {
    name: 'console',
    usage: 'console',
    does: 'Print the app console errors and warnings so far, identical lines once with a count, leaving out the known browser-shim noise.',
  },
  {
    name: 'expect-no-console-errors',
    usage: 'expect-no-console-errors',
    does: 'Check that the app has logged no console errors and thrown no page errors so far, leaving out the known browser-shim noise.',
  },
  {
    name: 'expect-no-console-warnings',
    usage: 'expect-no-console-warnings',
    does: 'Check that the app has logged no console warnings so far, leaving out the known browser-shim noise; errors are for expect-no-console-errors.',
  },
  { name: 'reload', usage: 'reload', does: 'Wait until every write the app made has reached its saved copy, then reload the page.' },
  {
    name: 'hold-requests',
    usage: 'hold-requests <part of address>',
    does: 'Hold every request the page makes to the dev server whose address holds the text, so a step can look at the screen shown while that code loads; it lasts until release-requests or the end of the run.',
  },
  {
    name: 'release-requests',
    usage: 'release-requests',
    does: 'Let the held requests go on, end every hold and wait for the page to settle; it fails when nothing was held.',
  },
  {
    name: 'delay-writes',
    usage: 'delay-writes <ms>',
    does: 'Hold every database write and stubbed file write that long before it runs, so a step can act while a save is in flight; 0 ends it, and so does open of a feature or reload.',
  },
] as const;

export type StepName = (typeof STEP_GUIDE)[number]['name'];

type Pointed = { nth?: number; region?: string };

export type StateCheck = 'expect-checked' | 'expect-unchecked' | 'expect-disabled' | 'expect-enabled';

export type Step =
  | { kind: 'open'; target: string }
  | ({ kind: 'click'; name: string; times?: number } & Pointed)
  | ({ kind: 'fill'; label: string; value: string } & Pointed)
  | ({ kind: 'type'; label: string; text: string } & Pointed)
  | ({ kind: 'clear'; label: string } & Pointed)
  | { kind: 'press'; key: string }
  | ({ kind: 'select'; label: string; option: string } & Pointed)
  | ({ kind: 'drop'; label: string; files: string[]; drag?: true } & Pointed)
  | { kind: TextStepName; text: string; region?: string; full?: true }
  | { kind: 'expect-url'; path: string }
  | ({ kind: StateCheck; name: string } & Pointed)
  | ({ kind: 'expect-value'; label: string; value: string } & Pointed)
  | ({ kind: 'expect-empty'; label: string } & Pointed)
  | { kind: 'expect-contrast'; text: string; ratio?: number; region?: string }
  | { kind: 'expect-no-sideways-scroll' }
  | { kind: 'expect-whole-values'; region?: string }
  | { kind: 'snapshot'; scope: 'focus' | 'full'; region?: string; name?: string }
  | { kind: 'names'; scope: 'focus' | 'full'; region?: string }
  | { kind: 'db'; sql: string; name?: string }
  | { kind: 'expect-db'; expected: string | null; sql: string }
  | { kind: 'expect-rows'; count: number; sql: string }
  | { kind: 'expect-same-rows'; ref: string | number; sql?: string }
  | { kind: 'screenshot'; file: string; full: boolean }
  | { kind: 'resize'; width: number; height: number }
  | { kind: 'theme'; scheme: 'light' | 'dark' }
  | { kind: 'console' }
  | { kind: 'expect-no-console-errors' }
  | { kind: 'expect-no-console-warnings' }
  | { kind: 'expect-one-main-area' }
  | { kind: 'reload' }
  | { kind: 'hold-requests'; text: string }
  | { kind: 'release-requests' }
  | { kind: 'delay-writes'; ms: number };

export type TextStepName = 'wait-text' | 'expect-text' | 'expect-no-text';

export type ParsedStep = { ok: true; step: Step } | { ok: false; error: string };

export const STEP_NAMES: ReadonlySet<string> = new Set(STEP_GUIDE.map((g) => g.name));

export const SCOPED_STEPS: ReadonlySet<string> = new Set([
  'click',
  'fill',
  'type',
  'clear',
  'select',
  'drop',
  'wait-text',
  'expect-text',
  'expect-no-text',
  'expect-checked',
  'expect-unchecked',
  'expect-value',
  'expect-empty',
  'expect-disabled',
  'expect-enabled',
  'expect-contrast',
  'expect-whole-values',
  'snapshot',
  'names',
]);

export const EXPECTATION_STEPS: ReadonlySet<string> = new Set([
  'expect-text',
  'expect-no-text',
  'expect-url',
  'expect-checked',
  'expect-unchecked',
  'expect-value',
  'expect-empty',
  'expect-disabled',
  'expect-enabled',
  'expect-contrast',
  'expect-no-sideways-scroll',
  'expect-one-main-area',
  'expect-no-console-errors',
  'expect-no-console-warnings',
  'expect-db',
  'expect-rows',
  'expect-same-rows',
  'expect-whole-values',
]);

export const isExpectation = (step: Step): boolean => EXPECTATION_STEPS.has(step.kind);

export const STEP_FLAGS: readonly string[] = ['--drag'];

export const MIN_SIZE = 200;
export const MAX_SIZE = 5000;
export const MAX_REPEAT = 5;
export const MIN_RATIO = 1;
export const MAX_RATIO = 21;

interface Token {
  value: string;
  quoted: boolean;
  start: number;
  end: number;
}

type Tokens = { ok: true; tokens: Token[] } | { ok: false; error: string };

function tokenize(text: string): Tokens {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i >= text.length) break;
    const start = i;
    const quote = text[i];
    if (quote === '"' || quote === "'") {
      let value = '';
      i += 1;
      let closed = false;
      while (i < text.length) {
        const ch = text[i];
        if (ch === '\\' && i + 1 < text.length) {
          value += text[i + 1];
          i += 2;
          continue;
        }
        if (ch === quote) {
          closed = true;
          i += 1;
          break;
        }
        value += ch;
        i += 1;
      }
      if (!closed) {
        return {
          ok: false,
          error: `A ${quote === '"' ? 'double' : 'single'} quote is not closed in: ${text.slice(start)}. Close the quote, or leave the quotes out.`,
        };
      }
      tokens.push({ value, quoted: true, start, end: i });
      continue;
    }
    while (i < text.length && !/\s/.test(text[i])) i += 1;
    tokens.push({ value: text.slice(start, i), quoted: false, start, end: i });
  }
  return { ok: true, tokens };
}

type Rest = { ok: true; text: string } | { ok: false; error: string };

const QUOTE_THE_WHOLE = 'Quote the whole text, or end the step with in and a quoted region';

function restText(text: string): Rest {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, text: '' };
  const read = tokenize(trimmed);
  if (!read.ok) return read;
  const { tokens } = read;
  if (tokens.length === 1 && tokens[0].quoted) return { ok: true, text: tokens[0].value };
  const [first] = tokens;
  if (first.quoted) {
    const after = trimmed.slice(first.end).trim();
    const region = after.match(/^in\s+(.+)$/);
    const example = region ? `, such as: in "${region[1].replace(/^["']|["']$/g, '')}"` : '';
    return { ok: false, error: `"${first.value}" is quoted, but more words follow it (${after}). ${QUOTE_THE_WHOLE}${example}.` };
  }
  if (tokens.some((t) => t.quoted)) {
    return { ok: false, error: `The text mixes quoted and unquoted words (${trimmed}). ${QUOTE_THE_WHOLE}, such as: "${trimmed.replace(/["']/g, '')}".` };
  }
  return { ok: true, text: trimmed };
}

function sqlText(text: string): string {
  const trimmed = text.trim();
  const read = tokenize(trimmed);
  if (read.ok && read.tokens.length === 1 && read.tokens[0].quoted) return read.tokens[0].value;
  return trimmed;
}

export const EVIDENCE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const NAME_RULE = 'A name is 1 to 40 lower-case letters, digits and dashes, starting with a letter or digit, such as balances-before';

type Named = { ok: true; name?: string; rest: string } | { ok: false; error: string };

function evidenceName(rest: string): Named {
  const match = rest.trim().match(/^as(?:\s+(\S+))?(?:\s+([\s\S]*))?$/);
  if (!match) return { ok: true, rest };
  const name = match[1] ?? '';
  if (!EVIDENCE_NAME.test(name)) return { ok: false, error: `"${name}" cannot name evidence. ${NAME_RULE}.` };
  return { ok: true, name, rest: match[2] ?? '' };
}

const LOOKS_LIKE_SQL = /^(select|with)$/i;

function selectAfter(name: 'expect-db' | 'expect-rows' | 'expect-same-rows', rest: string): { ok: true; sql: string } | { ok: false; error: string } {
  const check = checkSelectOnly(sqlText(rest));
  return check.ok ? { ok: true, sql: check.sql } : { ok: false, error: `${check.reason} (${name} reads the database only)` };
}

function expectDbStep(rest: string): ParsedStep {
  const read = tokenize(rest.trim());
  if (!read.ok) return { ok: false, error: read.error };
  const [first, second] = read.tokens;
  if (first === undefined || second === undefined) return needs('expect-db', 'a value and a SELECT');
  if (!first.quoted && LOOKS_LIKE_SQL.test(first.value)) {
    const shownSql = rest.trim().replace(/\s+=\s+(\S+)$/, '');
    const value = rest.trim().match(/\s=\s+(\S+)$/)?.[1] ?? '<value>';
    return { ok: false, error: `expect-db takes the value first, then the SELECT, such as: expect-db ${value} ${shownSql}` };
  }
  const sql = selectAfter('expect-db', rest.trim().slice(first.end));
  if (!sql.ok) return sql;
  const expected = !first.quoted && first.value.toLowerCase() === 'null' ? null : first.value;
  return { ok: true, step: { kind: 'expect-db', expected, sql: sql.sql } };
}

function expectRowsStep(rest: string): ParsedStep {
  const trimmed = rest.trim();
  const count = trimmed.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!count || count[2] === undefined || count[2].trim() === '') return needs('expect-rows', 'a number of rows and a SELECT');
  if (!/^\d+$/.test(count[1])) return { ok: false, error: `expect-rows takes a whole number of rows first (got "${count[1]}"). Write it as: ${usageOf('expect-rows')}` };
  const sql = selectAfter('expect-rows', count[2]);
  if (!sql.ok) return sql;
  return { ok: true, step: { kind: 'expect-rows', count: Number(count[1]), sql: sql.sql } };
}

function expectSameRowsStep(rest: string): ParsedStep {
  const trimmed = rest.trim();
  const match = trimmed.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!match) return needs('expect-same-rows', 'the name or number of an earlier db step');
  const ref = /^\d+$/.test(match[1]) ? Number(match[1]) : match[1];
  if (typeof ref === 'string' && !EVIDENCE_NAME.test(ref)) {
    return { ok: false, error: `"${ref}" is not a db step name or number. ${NAME_RULE}; name a db step with: db as <name> SELECT ...` };
  }
  if (match[2] === undefined || match[2].trim() === '') return { ok: true, step: { kind: 'expect-same-rows', ref } };
  const sql = selectAfter('expect-same-rows', match[2]);
  if (!sql.ok) return sql;
  return { ok: true, step: { kind: 'expect-same-rows', ref, sql: sql.sql } };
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

function oneSlipAway(word: string, name: string): boolean {
  if (Math.abs(word.length - name.length) === 1) {
    const [long, short] = word.length > name.length ? [word, name] : [name, word];
    for (let i = 0; i < long.length; i++) {
      if (long.slice(0, i) + long.slice(i + 1) === short) return true;
    }
    return false;
  }
  if (word.length !== name.length) return false;
  for (let i = 0; i < word.length - 1; i++) {
    if (word[i] !== name[i]) {
      return word[i] === name[i + 1] && word[i + 1] === name[i] && word.slice(i + 2) === name.slice(i + 2);
    }
  }
  return false;
}

const STEP_WORDS: ReadonlySet<string> = new Set(['full', 'in', 'light', 'dark']);
const ENDINGS = /^(s|es|d|ed|ing)$/;

export function misspeltStep(word: string): string | null {
  if (!/^[a-z][a-z-]{2,}$/.test(word) || STEP_NAMES.has(word) || STEP_WORDS.has(word)) return null;
  for (const name of STEP_NAMES) {
    if (word.startsWith(name) && ENDINGS.test(word.slice(name.length))) return null;
  }
  for (const name of STEP_NAMES) {
    if (oneSlipAway(word, name)) return name;
  }
  return null;
}

export function misspeltStepMessage(word: string, name: string): string {
  return `${word} is not a step. Did you mean ${name}?`;
}

export function misspeltWordsIn(text: string): string[] {
  const read = tokenize(text);
  if (!read.ok) return [];
  return read.tokens
    .filter((t) => !t.quoted)
    .flatMap((t) => {
      const near = misspeltStep(t.value);
      return near === null ? [] : [misspeltStepMessage(t.value, near)];
    });
}

const ORDINAL_FIRST = /^#(\d+)(?:\s+|$)/;
const ORDINAL_LAST = /^([\s\S]*\S)\s+#(\d+)$/;
const REPEAT_LAST = /^([\s\S]*\S)\s+x(\d+)$/;
const RATIO_LAST = /^([\s\S]*\S)\s+(\d+(?:\.\d+)?):1$/;
const BARE_NUMBER_LAST = /^\s*(\d+(?:\.\d+)?)$/;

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

function trailingOrdinal(text: string): Ordinal {
  const trimmed = text.trim();
  const match = trimmed.match(ORDINAL_LAST);
  return match ? ordinal(match[2], match[1]) : { ok: true, rest: trimmed };
}

type Scoped = { ok: true; rest: string; region?: string } | { ok: false; error: string };

function splitRegion(rest: string): Scoped {
  const read = tokenize(rest);
  if (!read.ok) return { ok: true, rest };
  const { tokens } = read;
  if (tokens.length < 2) return { ok: true, rest };
  const last = tokens[tokens.length - 1];
  const keyword = tokens[tokens.length - 2];
  if (!last.quoted || keyword.quoted || keyword.value !== 'in') return { ok: true, rest };
  if (last.value.trim() === '') {
    return { ok: false, error: 'The region after in is empty. Name a card, row, list item or dialog, such as: in "Joint Checking".' };
  }
  return { ok: true, rest: rest.slice(0, keyword.start), region: last.value.trim() };
}

const withExtras = <T extends object>(step: T, extras: { nth?: number; region?: string; times?: number; drag?: true; ratio?: number }): T => {
  const out: Record<string, unknown> = { ...(step as Record<string, unknown>) };
  for (const [key, value] of Object.entries(extras)) if (value !== undefined) out[key] = value;
  return out as T;
};

const withNamed = <T extends object>(step: T, extras: { region?: string; name?: string }): T => {
  const out: Record<string, unknown> = { ...(step as Record<string, unknown>) };
  for (const [key, value] of Object.entries(extras)) if (value !== undefined) out[key] = value;
  return out as T;
};

type LabelledName = 'fill' | 'select' | 'type' | 'expect-value';

function labelled(name: LabelledName, rest: string, region: string | undefined, build: (label: string, value: string) => Step): ParsedStep {
  const read = tokenize(rest);
  if (!read.ok) return { ok: false, error: read.error };
  const what = name === 'select' ? 'a label and an option' : name === 'type' ? 'a label and the text to type' : 'a label and a value';
  const [first] = read.tokens;
  if (first === undefined) return needs(name, what);
  const counted = leadingOrdinal(rest.slice(first.end));
  if (!counted.ok) return { ok: false, error: counted.error };
  if (counted.rest === '') return needs(name, what);
  const value = restText(counted.rest);
  if (!value.ok) return value;
  return { ok: true, step: withExtras(build(first.value, value.text), { nth: counted.nth, region }) };
}

function labelOnly(name: 'clear' | 'expect-empty', rest: string, region: string | undefined): ParsedStep {
  const counted = trailingOrdinal(rest);
  if (!counted.ok) return { ok: false, error: counted.error };
  const label = restText(counted.rest);
  if (!label.ok) return label;
  if (label.text === '') return needs(name, 'a label');
  return { ok: true, step: withExtras({ kind: name, label: label.text } as Step, { nth: counted.nth, region }) };
}

function named(name: StateCheck, rest: string, region: string | undefined): ParsedStep {
  const counted = trailingOrdinal(rest);
  if (!counted.ok) return { ok: false, error: counted.error };
  const target = restText(counted.rest);
  if (!target.ok) return target;
  if (target.text === '') return needs(name, 'a name');
  return { ok: true, step: withExtras({ kind: name, name: target.text } as Step, { nth: counted.nth, region }) };
}

function clickStep(rest: string, region: string | undefined): ParsedStep {
  let remaining = rest.trim();
  let times: number | undefined;
  const repeat = remaining.match(REPEAT_LAST);
  if (repeat) {
    const count = Number(repeat[2]);
    if (count < 2 || count > MAX_REPEAT) {
      return { ok: false, error: `click repeats 2 to ${MAX_REPEAT} times (got x${repeat[2]}). Write it as: click Save x2` };
    }
    times = count;
    remaining = repeat[1];
  }
  const counted = trailingOrdinal(remaining);
  if (!counted.ok) return { ok: false, error: counted.error };
  const target = restText(counted.rest);
  if (!target.ok) return target;
  if (target.text === '') return needs('click', 'a name');
  return { ok: true, step: withExtras({ kind: 'click' as const, name: target.text }, { nth: counted.nth, region, times }) };
}

function textStep(name: TextStepName, rest: string, region: string | undefined): ParsedStep {
  const read = tokenize(rest.trim());
  if (!read.ok) return read;
  const { tokens } = read;
  const last = tokens[tokens.length - 1];
  if (tokens.length === 2 && tokens[0].quoted && !last.quoted && last.value === 'full') {
    if (region !== undefined) return { ok: false, error: `${name} takes full or in "<region>", not both. full searches the whole page; in searches one region.` };
    if (tokens[0].value.trim() === '') return needs(name, 'some text');
    return { ok: true, step: { kind: name, text: tokens[0].value, full: true } };
  }
  if (tokens.length > 1 && !tokens[0].quoted && !last.quoted && last.value === 'full') {
    const shownText = rest.trim().replace(/\s+full$/, '');
    return {
      ok: false,
      error: `To search the whole page, quote the text before full, such as: ${name} "${shownText}" full. If full is part of the text, quote the whole text.`,
    };
  }
  if (name === 'expect-no-text' && region === undefined && tokens.length > 2 && tokens.every((t) => !t.quoted)) {
    const at = tokens.findIndex((t, i) => i > 0 && i < tokens.length - 1 && t.value === 'in');
    if (at > 0) {
      const before = tokens.slice(0, at).map((t) => t.value).join(' ');
      const after = tokens.slice(at + 1).map((t) => t.value).join(' ');
      return {
        ok: false,
        error: `Unquoted text with the word in followed by more words reads like a region slip. Quote the region: expect-no-text ${before} in "${after}", or quote the text if in is part of it: expect-no-text "${rest.trim()}".`,
      };
    }
  }
  const text = restText(rest);
  if (!text.ok) return text;
  if (text.text === '') return needs(name, 'some text');
  return { ok: true, step: withExtras({ kind: name, text: text.text }, { region }) };
}

function contrastStep(rest: string, region: string | undefined): ParsedStep {
  const trimmed = rest.trim();
  const read = tokenize(trimmed);
  if (!read.ok) return { ok: false, error: read.error };
  const [first] = read.tokens;
  const last = read.tokens[read.tokens.length - 1];
  let text = trimmed;
  let ratio: number | undefined;
  const match = trimmed.match(RATIO_LAST);
  if (match && last !== undefined && !last.quoted && read.tokens.length > 1) {
    ratio = Number(match[2]);
    if (ratio < MIN_RATIO || ratio > MAX_RATIO) {
      return { ok: false, error: `A contrast ratio is between ${MIN_RATIO}:1 and ${MAX_RATIO}:1 (got ${match[2]}:1).` };
    }
    text = match[1];
  } else if (first?.quoted && read.tokens.length === 2 && !last.quoted && BARE_NUMBER_LAST.test(last.value)) {
    return { ok: false, error: `Write a contrast ratio with :1 after it, such as: expect-contrast "${first.value}" ${last.value}:1` };
  }
  const target = restText(text);
  if (!target.ok) return target;
  if (target.text === '') return needs('expect-contrast', 'the text to measure');
  return { ok: true, step: withExtras({ kind: 'expect-contrast' as const, text: target.text }, { region, ...(ratio === undefined ? {} : { ratio }) }) };
}

function dropStep(rest: string, region: string | undefined): ParsedStep {
  const read = tokenize(rest);
  if (!read.ok) return { ok: false, error: read.error };
  let tokens = read.tokens;
  let drag: true | undefined;
  if (tokens[0] !== undefined && !tokens[0].quoted && tokens[0].value === '--drag') {
    drag = true;
    tokens = tokens.slice(1);
  }
  const [label, ...others] = tokens;
  if (label === undefined) return needs('drop', 'a label and at least one file');
  let nth: number | undefined;
  let files = others;
  const first = files[0];
  if (first !== undefined && !first.quoted && /^#\d+$/.test(first.value)) {
    const counted = ordinal(first.value.slice(1), '');
    if (!counted.ok) return { ok: false, error: counted.error };
    nth = counted.nth;
    files = files.slice(1);
  }
  if (files.length === 0) return needs('drop', 'a label and at least one file');
  return {
    ok: true,
    step: withExtras({ kind: 'drop' as const, label: label.value, files: files.map((f) => f.value) }, { nth, region, drag }),
  };
}

function noArguments(
  name: 'console' | 'reload' | 'expect-no-sideways-scroll' | 'expect-one-main-area' | 'expect-no-console-errors' | 'expect-no-console-warnings' | 'release-requests',
  rest: string,
): ParsedStep {
  if (rest.trim() !== '') return { ok: false, error: `${name} takes no arguments. Write it as: ${name}` };
  return { ok: true, step: { kind: name } };
}

function unknownStep(head: string): ParsedStep {
  const near = closestName(head, [...STEP_NAMES]);
  return {
    ok: false,
    error: `${near ? misspeltStepMessage(head, near) : `${head} is not a step.`} The steps are ${[...STEP_NAMES].join(', ')}. See them explained with: npm run drive -- help`,
  };
}

export function parseStep(line: string): ParsedStep {
  const source = line.trim();
  if (source === '') {
    return { ok: false, error: 'This step is empty. Start each step with its name, such as open, click or snapshot.' };
  }
  const head = source.split(/\s/, 1)[0];
  if (!STEP_NAMES.has(head)) return unknownStep(head);
  const name = head as StepName;
  const scoped = SCOPED_STEPS.has(name) ? splitRegion(source.slice(head.length)) : { ok: true as const, rest: source.slice(head.length) };
  if (!scoped.ok) return { ok: false, error: scoped.error };
  const { rest, region } = scoped;
  switch (name) {
    case 'open': {
      const target = restText(rest);
      if (!target.ok) return target;
      if (target.text === '') return needs('open', 'a feature or a route');
      return { ok: true, step: { kind: 'open', target: target.text } };
    }
    case 'click':
      return clickStep(rest, region);
    case 'wait-text':
    case 'expect-text':
    case 'expect-no-text':
      return textStep(name, rest, region);
    case 'expect-url': {
      const path = restText(rest);
      if (!path.ok) return path;
      if (!path.text.startsWith('/')) return needs('expect-url', 'a path that starts with /');
      return { ok: true, step: { kind: 'expect-url', path: path.text } };
    }
    case 'fill':
      return labelled('fill', rest, region, (label, value) => ({ kind: 'fill', label, value }));
    case 'type':
      return labelled('type', rest, region, (label, text) => ({ kind: 'type', label, text }));
    case 'select':
      return labelled('select', rest, region, (label, option) => ({ kind: 'select', label, option }));
    case 'expect-value':
      return labelled('expect-value', rest, region, (label, value) => ({ kind: 'expect-value', label, value }));
    case 'clear':
    case 'expect-empty':
      return labelOnly(name, rest, region);
    case 'expect-checked':
    case 'expect-unchecked':
    case 'expect-disabled':
    case 'expect-enabled':
      return named(name, rest, region);
    case 'expect-contrast':
      return contrastStep(rest, region);
    case 'press': {
      const read = restText(rest);
      if (!read.ok) return read;
      const key = read.text;
      if (key === '') return needs('press', 'a key');
      if (/\s/.test(key)) {
        return { ok: false, error: `press takes one key or chord, such as Enter or Shift+Tab (got "${key}"). Use one press step per key.` };
      }
      return { ok: true, step: { kind: 'press', key } };
    }
    case 'drop':
      return dropStep(rest, region);
    case 'snapshot': {
      const named = evidenceName(rest);
      if (!named.ok) return named;
      const scope = named.rest.trim();
      const extras = { region, ...(named.name === undefined ? {} : { name: named.name }) };
      if (scope === '') return { ok: true, step: withNamed({ kind: 'snapshot' as const, scope: 'focus' as const }, extras) };
      if (scope === 'full' && region === undefined) return { ok: true, step: withNamed({ kind: 'snapshot' as const, scope: 'full' as const }, extras) };
      return { ok: false, error: `snapshot takes nothing, the word full, or in "<region>", after an optional as <name>. Write it as: snapshot, snapshot full, snapshot in "Joint Checking" or snapshot as before-save` };
    }
    case 'db': {
      const named = evidenceName(rest);
      if (!named.ok) return named;
      if (named.name !== undefined && named.rest.trim() === '') return { ok: false, error: `db needs a SELECT after the name. Write it as: db as ${named.name} SELECT ...` };
      const check = checkSelectOnly(sqlText(named.rest));
      if (!check.ok) return { ok: false, error: check.reason };
      return { ok: true, step: withNamed({ kind: 'db' as const, sql: check.sql }, { name: named.name }) };
    }
    case 'names': {
      const scope = rest.trim();
      if (scope === '') return { ok: true, step: withNamed({ kind: 'names' as const, scope: 'focus' as const }, { region }) };
      if (scope === 'full' && region === undefined) return { ok: true, step: { kind: 'names', scope: 'full' } };
      return { ok: false, error: 'names takes nothing, the word full, or in "<region>". Write it as: names, names full or names in "Review transactions"' };
    }
    case 'expect-whole-values':
      if (rest.trim() !== '') return { ok: false, error: 'expect-whole-values takes nothing, or in "<region>". Write it as: expect-whole-values or expect-whole-values in "Review transactions"' };
      return { ok: true, step: withNamed({ kind: 'expect-whole-values' as const }, { region }) };
    case 'expect-db':
      return expectDbStep(rest);
    case 'expect-rows':
      return expectRowsStep(rest);
    case 'expect-same-rows':
      return expectSameRowsStep(rest);
    case 'screenshot': {
      const read = tokenize(rest);
      if (!read.ok) return { ok: false, error: read.error };
      const [file, flag, extra] = read.tokens;
      if (file === undefined) return needs('screenshot', 'a file name');
      if (!/\.(png|jpe?g)$/i.test(file.value)) {
        return { ok: false, error: `Screenshot files end in .png or .jpg (got "${file.value}"). Write it as: ${usageOf('screenshot')}` };
      }
      if (extra !== undefined || (flag !== undefined && flag.value !== 'full')) {
        return { ok: false, error: `screenshot takes a file name and, optionally, the word full. Write it as: ${usageOf('screenshot')}` };
      }
      if (!staysInside(file.value)) {
        return {
          ok: false,
          error: `Screenshots are saved in the evidence folder, so give a file name or a sub-folder, such as: screenshot shots/monthly.png (got "${file.value}").`,
        };
      }
      return { ok: true, step: { kind: 'screenshot', file: file.value, full: flag !== undefined } };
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
    case 'expect-no-sideways-scroll':
    case 'expect-one-main-area':
    case 'expect-no-console-errors':
    case 'expect-no-console-warnings':
    case 'release-requests':
      return noArguments(name, rest);
    case 'hold-requests': {
      const read = restText(rest);
      if (!read.ok) return read;
      if (read.text === '') return needs('hold-requests', 'a part of an address, such as /src/pages/setup/SetupWizard.tsx');
      if (/\s/.test(read.text)) {
        return {
          ok: false,
          error: `hold-requests takes one part of an address with no space in it, such as /src/pages/setup/SetupWizard.tsx (got "${read.text}"); an address holds a space as %20.`,
        };
      }
      return { ok: true, step: { kind: 'hold-requests', text: read.text } };
    }
    case 'delay-writes': {
      const value = rest.trim();
      if (value === '') return needs('delay-writes', 'a number of milliseconds');
      if (!/^\d+$/.test(value)) return { ok: false, error: `delay-writes takes a whole number of milliseconds, such as 1500 (got "${value}"). Write it as: ${usageOf('delay-writes')}` };
      const ms = Number(value);
      if (ms > MAX_WRITE_DELAY_MS) return { ok: false, error: `delay-writes takes from 0 to ${MAX_WRITE_DELAY_MS} milliseconds (got ${value}).` };
      return { ok: true, step: { kind: 'delay-writes', ms } };
    }
  }
}

export function staysInside(file: string): boolean {
  if (file.startsWith('/') || file.startsWith('\\') || /^[A-Za-z]:/.test(file)) return false;
  const parts: string[] = [];
  for (const part of file.split(/[\\/]+/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return false;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.length > 0;
}

export function quoteArg(arg: string): string {
  return arg === '' || /[\s"'\\]/.test(arg) ? `"${arg.replace(/["\\]/g, '\\$&')}"` : arg;
}

const forceQuote = (arg: string): string => `"${arg.replace(/["\\]/g, '\\$&')}"`;

export type GroupedSteps = { ok: true; lines: string[] } | { ok: false; error: string };

export function groupStepArgs(args: readonly string[]): GroupedSteps {
  const lines: string[] = [];
  let head = '';
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const first = arg.trim().split(/\s/, 1)[0];
    if (STEP_NAMES.has(first)) {
      lines.push(arg.trim());
      head = first;
      continue;
    }
    if (lines.length === 0) {
      const near = misspeltStep(first) ?? closestName(first, [...STEP_NAMES]);
      return {
        ok: false,
        error: near
          ? `${misspeltStepMessage(first, near)} Start each step with a step name, such as: npm run drive -- open spending snapshot`
          : `"${arg}" comes before any step name. Start each step with a step name, such as: npm run drive -- open spending snapshot`,
      };
    }
    const near = /\s/.test(arg) ? null : misspeltStep(arg);
    if (near !== null) {
      return {
        ok: false,
        error: `${misspeltStepMessage(arg, near)} If "${arg}" belongs to the step before it, put that whole step in quotes, such as: "${lines[lines.length - 1]} ${arg}"`,
      };
    }
    if (arg === 'in' && SCOPED_STEPS.has(head) && i + 1 < args.length && !STEP_NAMES.has(args[i + 1].trim().split(/\s/, 1)[0])) {
      lines[lines.length - 1] = `${lines[lines.length - 1]} in ${forceQuote(args[i + 1])}`;
      i += 1;
      continue;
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
