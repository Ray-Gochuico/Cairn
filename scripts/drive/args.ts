import { parseLocalClock } from './clock';
import { STEP_FLAGS, closestName } from './steps';

export type Profile = 'seed' | 'empty';

export interface RunOptions {
  profile: Profile;
  clock: string | null;
  keep: boolean;
  out: string | null;
  video: boolean;
  headed: boolean;
  files: string[];
  timeoutSeconds: number;
  keepGoing: boolean;
  quiet: boolean;
  claim: string | null;
  allowNetwork: boolean;
  compareWith: string | null;
}

export const DEFAULT_OPTIONS: RunOptions = {
  profile: 'seed',
  clock: null,
  keep: false,
  out: null,
  video: false,
  headed: false,
  files: [],
  timeoutSeconds: 10,
  keepGoing: false,
  quiet: false,
  claim: null,
  allowNetwork: false,
  compareWith: null,
};

export const MAX_TIMEOUT_SECONDS = 600;

export type DriveCommand =
  | { kind: 'help' }
  | { kind: 'features'; query: string | null }
  | { kind: 'describe'; query: string }
  | { kind: 'stop' }
  | { kind: 'run'; options: RunOptions; args: string[] }
  | { kind: 'usage-error'; message: string };

const VALUE_FLAGS = ['--profile', '--clock', '--out', '--file', '--timeout', '--claim', '--compare-with'] as const;
const SWITCH_FLAGS = ['--keep', '--video', '--headed', '--keep-going', '--quiet', '--allow-network'] as const;
const ALL_FLAGS: readonly string[] = [...VALUE_FLAGS, ...SWITCH_FLAGS, '--help'];

type ValueFlag = (typeof VALUE_FLAGS)[number];
type SwitchFlag = (typeof SWITCH_FLAGS)[number];

const isValueFlag = (flag: string): flag is ValueFlag => (VALUE_FLAGS as readonly string[]).includes(flag);
const isSwitchFlag = (flag: string): flag is SwitchFlag => (SWITCH_FLAGS as readonly string[]).includes(flag);

const HELP_HINT = 'See the usage with: npm run drive -- help';

function usageError(message: string): DriveCommand {
  return { kind: 'usage-error', message: `${message} ${HELP_HINT}` };
}

function applyValue(options: RunOptions, flag: ValueFlag, value: string): string | null {
  switch (flag) {
    case '--profile':
      if (value !== 'seed' && value !== 'empty') {
        return `--profile takes seed or empty (got "${value}"). seed is the demo household; empty is a first launch.`;
      }
      options.profile = value;
      return null;
    case '--clock': {
      const parsed = parseLocalClock(value);
      if (!parsed.ok) return parsed.error;
      options.clock = value;
      return null;
    }
    case '--out':
      options.out = value;
      return null;
    case '--file':
      options.files = [...options.files, value];
      return null;
    case '--compare-with':
      options.compareWith = value;
      return null;
    case '--claim':
      if (value.trim() === '') return '--claim needs the sentence the run sets out to show, such as --claim "Saving twice stores one row".';
      options.claim = value.trim();
      return null;
    case '--timeout': {
      const seconds = Number(value);
      if (!/^\d+(\.\d+)?$/.test(value) || seconds <= 0 || seconds > MAX_TIMEOUT_SECONDS) {
        return `--timeout takes a number of seconds from 1 to ${MAX_TIMEOUT_SECONDS} (got "${value}").`;
      }
      options.timeoutSeconds = seconds;
      return null;
    }
  }
}

function applySwitch(options: RunOptions, flag: SwitchFlag): void {
  if (flag === '--keep') options.keep = true;
  if (flag === '--video') options.video = true;
  if (flag === '--headed') options.headed = true;
  if (flag === '--keep-going') options.keepGoing = true;
  if (flag === '--quiet') options.quiet = true;
  if (flag === '--allow-network') options.allowNetwork = true;
}

export function parseDriveArgs(argv: readonly string[]): DriveCommand {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) return { kind: 'help' };
  const options: RunOptions = { ...DEFAULT_OPTIONS, files: [] };
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const isShortFile = arg === '-f';
    if ((!arg.startsWith('--') && !isShortFile) || STEP_FLAGS.includes(arg)) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const flag = isShortFile ? '--file' : eq === -1 ? arg : arg.slice(0, eq);
    const inline = !isShortFile && eq !== -1 ? arg.slice(eq + 1) : null;
    if (isSwitchFlag(flag)) {
      if (inline !== null) return usageError(`${flag} takes no value (got "${arg}"). Write it as ${flag}.`);
      applySwitch(options, flag);
      continue;
    }
    if (isValueFlag(flag)) {
      const value = inline ?? argv[i + 1];
      if (value === undefined) return usageError(`${flag} needs a value, such as ${flag} ${exampleFor(flag)}.`);
      if (inline === null) i += 1;
      const problem = applyValue(options, flag, value);
      if (problem !== null) return usageError(problem);
      continue;
    }
    const near = closestName(flag, ALL_FLAGS);
    return usageError(`Unknown flag "${flag}".${near ? ` Did you mean ${near}?` : ''}`);
  }
  const [first, ...rest] = positionals;
  if (first === 'help') return { kind: 'help' };
  if (first === 'features') return { kind: 'features', query: rest.length > 0 ? rest.join(' ') : null };
  if (first === 'stop') return { kind: 'stop' };
  if (first === 'describe') {
    if (rest.length === 0) {
      return usageError('Write it as: npm run drive -- describe <feature id or name>. List the features with: npm run drive -- features.');
    }
    return { kind: 'describe', query: rest.join(' ') };
  }
  if (options.files.includes('-') && options.files.length > 1) {
    return usageError('Only one steps file can come from stdin (--file -), and it cannot be mixed with other --file flags.');
  }
  if (positionals.length === 0 && options.files.length === 0) {
    return usageError('Nothing to run. Give steps, such as: npm run drive -- open spending snapshot, or a steps file with --file.');
  }
  return { kind: 'run', options, args: positionals };
}

function exampleFor(flag: ValueFlag): string {
  switch (flag) {
    case '--profile':
      return 'seed';
    case '--clock':
      return '2026-12-11T09:00';
    case '--out':
      return 'evidence.local/my-run';
    case '--file':
      return 'steps.txt';
    case '--timeout':
      return '20';
    case '--claim':
      return '"Saving twice stores one row"';
    case '--compare-with':
      return 'evidence.local/before';
  }
}
