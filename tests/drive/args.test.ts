import { describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS, parseDriveArgs } from '../../scripts/drive/args';

describe('parseDriveArgs', () => {
  it('prints help with no arguments, with help, and with --help', () => {
    expect(parseDriveArgs([])).toEqual({ kind: 'help' });
    expect(parseDriveArgs(['help'])).toEqual({ kind: 'help' });
    expect(parseDriveArgs(['open', 'spending', '--help'])).toEqual({ kind: 'help' });
    expect(parseDriveArgs(['-h'])).toEqual({ kind: 'help' });
  });

  it('reads the map commands and stop', () => {
    expect(parseDriveArgs(['features'])).toEqual({ kind: 'features', query: null });
    expect(parseDriveArgs(['features', 'check-in'])).toEqual({ kind: 'features', query: 'check-in' });
    expect(parseDriveArgs(['features', 'balance', 'history'])).toEqual({ kind: 'features', query: 'balance history' });
    expect(parseDriveArgs(['describe', 'monthly-check-in'])).toEqual({ kind: 'describe', query: 'monthly-check-in' });
    expect(parseDriveArgs(['describe', 'Monthly', 'check-in'])).toEqual({ kind: 'describe', query: 'Monthly check-in' });
    expect(parseDriveArgs(['stop'])).toEqual({ kind: 'stop' });
    const missing = parseDriveArgs(['describe']);
    expect(missing.kind === 'usage-error' && missing.message).toMatch(/describe <feature id or name>[\s\S]*features/);
  });

  it('runs the steps with the default options when no flag is given', () => {
    expect(parseDriveArgs(['open', 'spending'])).toEqual({
      kind: 'run',
      options: DEFAULT_OPTIONS,
      args: ['open', 'spending'],
    });
    expect(DEFAULT_OPTIONS).toEqual({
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
    });
  });

  it('reads every flag in either spelling, wherever it sits', () => {
    const parsed = parseDriveArgs([
      '--profile',
      'empty',
      'open',
      '/setup',
      '--clock=2026-12-11T09:00',
      '--keep',
      '--out',
      'evidence.local/setup',
      '--video',
      '--headed',
      '--timeout',
      '30',
      '--file',
      'steps.txt',
    ]);
    expect(parsed).toEqual({
      kind: 'run',
      options: {
        profile: 'empty',
        clock: '2026-12-11T09:00',
        keep: true,
        out: 'evidence.local/setup',
        video: true,
        headed: true,
        files: ['steps.txt'],
        timeoutSeconds: 30,
        keepGoing: false,
        quiet: false,
        claim: null,
        allowNetwork: false,
        compareWith: null,
      },
      args: ['open', '/setup'],
    });
  });

  it('runs a steps file alone', () => {
    const parsed = parseDriveArgs(['-f', '-']);
    expect(parsed.kind === 'run' && parsed.options.files).toEqual(['-']);
  });

  it('runs several steps files in the order given, then the steps on the command line', () => {
    const parsed = parseDriveArgs(['--file', 'setup.steps', '-f', 'check.steps', '--file=more.steps', 'snapshot']);
    expect(parsed.kind === 'run' && parsed.options.files).toEqual(['setup.steps', 'check.steps', 'more.steps']);
    expect(parsed.kind === 'run' && parsed.args).toEqual(['snapshot']);
    const mixed = parseDriveArgs(['--file', '-', '--file', 'check.steps']);
    expect(mixed.kind === 'usage-error' && mixed.message).toMatch(/stdin/);
  });

  it('reads --compare-with and the folder of the other run', () => {
    const parsed = parseDriveArgs(['--compare-with', 'evidence/L1-b-before', 'open', 'spending']);
    expect(parsed.kind === 'run' && parsed.options.compareWith).toBe('evidence/L1-b-before');
  });

  it('reads --allow-network, which lets requests to outside hosts through', () => {
    const parsed = parseDriveArgs(['--allow-network', 'open', 'spending']);
    expect(parsed.kind === 'run' && parsed.options.allowNetwork).toBe(true);
  });

  it('reads --keep-going, --quiet and --claim', () => {
    const parsed = parseDriveArgs(['--keep-going', '--quiet', '--claim', 'Saving twice stores one row', 'open', 'spending']);
    expect(parsed.kind === 'run' && parsed.options).toMatchObject({ keepGoing: true, quiet: true, claim: 'Saving twice stores one row' });
    const empty = parseDriveArgs(['--claim', ' ', 'snapshot']);
    expect(empty.kind === 'usage-error' && empty.message).toMatch(/--claim needs the sentence/);
  });

  it('passes --drag through to the drop step instead of reading it as a flag', () => {
    expect(parseDriveArgs(['drop', '--drag', 'Import', 'a.pdf'])).toEqual({
      kind: 'run',
      options: DEFAULT_OPTIONS,
      args: ['drop', '--drag', 'Import', 'a.pdf'],
    });
  });

  it('refuses bad flags and values with the fix in the message', () => {
    const cases: Array<[string[], RegExp]> = [
      [['--profile', 'demo', 'snapshot'], /--profile takes seed or empty/],
      [['--profile'], /--profile needs a value/],
      [['--timeout', 'soon', 'snapshot'], /--timeout takes a number of seconds/],
      [['--timeout', '0', 'snapshot'], /--timeout takes a number of seconds/],
      [['--kep', 'snapshot'], /Unknown flag "--kep"[\s\S]*--keep/],
      [['--keep'], /Nothing to run[\s\S]*open spending/],
      [['--clock', 'tomorrow', 'snapshot'], /--clock/],
      [['--keep=yes', 'snapshot'], /--keep takes no value/],
    ];
    for (const [argv, message] of cases) {
      const parsed = parseDriveArgs(argv);
      expect(parsed.kind).toBe('usage-error');
      if (parsed.kind === 'usage-error') expect(parsed.message).toMatch(message);
    }
  });
});
