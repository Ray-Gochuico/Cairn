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
    expect(parseDriveArgs(['features'])).toEqual({ kind: 'features' });
    expect(parseDriveArgs(['describe', 'monthly-check-in'])).toEqual({ kind: 'describe', id: 'monthly-check-in' });
    expect(parseDriveArgs(['stop'])).toEqual({ kind: 'stop' });
    const missing = parseDriveArgs(['describe']);
    expect(missing.kind === 'usage-error' && missing.message).toMatch(/describe <feature id>[\s\S]*features/);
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
      file: null,
      timeoutSeconds: 10,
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
        file: 'steps.txt',
        timeoutSeconds: 30,
      },
      args: ['open', '/setup'],
    });
  });

  it('runs a steps file alone', () => {
    const parsed = parseDriveArgs(['-f', '-']);
    expect(parsed.kind === 'run' && parsed.options.file).toBe('-');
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
