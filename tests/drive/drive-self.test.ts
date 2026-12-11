import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FEATURES } from '../../scripts/drive/feature-map';

const ROOT = path.resolve(__dirname, '..', '..');
const RUN = process.env.DRIVE_E2E === '1';
const STRIPS_TYPES = Boolean((process as NodeJS.Process & { features: { typescript?: unknown } }).features.typescript);
const PORT_BASE = process.env.DRIVE_SELF_TEST_PORT_BASE ?? '1832';
let scratch: string | null = null;

interface Run {
  code: number;
  out: string;
  err: string;
}

function drive(args: readonly string[], timeoutMs = 300_000): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--import', './scripts/drive/resolve-ts.mjs', 'scripts/drive/cli.ts', ...args],
      {
        cwd: ROOT,
        env: { ...process.env, DRIVE_PORT_BASE: PORT_BASE, INIT_CWD: ROOT },
        timeout: timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 99;
        resolve({ code, out: stdout, err: stderr });
      },
    );
  });
}

const outDir = (name: string) => {
  scratch ??= mkdtempSync(path.join(os.tmpdir(), 'drive-self-'));
  return path.join(scratch, name);
};

const nonEmptyFile = (file: string) => existsSync(file) && statSync(file).size > 0;

describe.skipIf(!RUN || !STRIPS_TYPES)('npm run drive, end to end on the seeded profile (DRIVE_E2E=1)', () => {
  afterAll(async () => {
    await drive(['stop']);
    if (scratch !== null) rmSync(scratch, { recursive: true, force: true });
  }, 60_000);

  it('opens Spending, prints a snapshot with a seeded merchant and saves a screenshot', async () => {
    const out = outDir('pass');
    const run = await drive([
      '--keep',
      '--clock',
      '2026-12-11T09:00',
      '--out',
      out,
      'open',
      'spending',
      'snapshot',
      'screenshot',
      'spending.png',
    ]);
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    expect(run.out).toMatch(/^ok +1 +open spending +-> +Spending at \/spending/m);
    expect(run.out).toMatch(/^ok +2 +snapshot +-> +the main area at \/spending/m);
    expect(run.out).toMatch(/\| .*Green Basket Market/);
    expect(run.out).toMatch(/^done +3 steps passed/m);
    expect(readFileSync(path.join(out, '02-snapshot.txt'), 'utf8')).toContain('Green Basket Market');
    expect(nonEmptyFile(path.join(out, 'spending.png'))).toBe(true);
    expect(readFileSync(path.join(out, 'transcript.txt'), 'utf8')).toContain('open spending');
    expect(JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'))).toMatchObject({
      result: 'passed',
      profile: 'seed',
      clock: '2026-12-11T09:00',
    });
  }, 300_000);

  it('ends with exit code 1 on a failed expectation, naming the step and saving a failure screenshot', async () => {
    const out = outDir('fail');
    const run = await drive(['--keep', '--out', out, 'open', '/spending', 'expect-text', 'No Such Merchant', 'snapshot']);
    expect(run.code).toBe(1);
    expect(run.out).toMatch(/^fail +2 +expect-text "No Such Merchant" +-> +"No Such Merchant" is not on the page/m);
    expect(run.out).toMatch(/what the page shows instead \(the main area at \/spending\)/);
    expect(run.out).toMatch(/failure screenshot: .*failure-step-02\.png/);
    expect(run.out).toMatch(/^stop +step 2 of 3 failed after 1 passed/m);
    expect(nonEmptyFile(path.join(out, 'failure-step-02.png'))).toBe(true);
    expect(existsSync(path.join(out, '03-snapshot.txt'))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'))).toMatchObject({ result: 'failed' });
  }, 300_000);

  it('refuses a write in db before anything runs, with exit code 2', async () => {
    const run = await drive(['--out', outDir('refused'), 'open', 'spending', 'db', 'DELETE FROM transactions']);
    expect(run.code).toBe(2);
    expect(run.out).toBe('');
    expect(run.err).toMatch(/Nothing ran[\s\S]*step 2[\s\S]*starts with DELETE/);
  }, 60_000);

  it('opens every seed-profile feature in the map and passes its checks', async () => {
    const ids = FEATURES.filter((f) => f.profile === 'seed').map((f) => f.id);
    const run = await drive(['--keep', '--out', outDir('sweep'), ...ids.flatMap((id) => ['open', id])], 900_000);
    expect(run.out.match(/^fail .*$/m)?.[0] ?? '').toBe('');
    expect(run.code).toBe(0);
    expect(run.out).toMatch(new RegExp(`^done +${ids.length} steps passed`, 'm'));
  }, 900_000);

  it('opens every empty-profile feature in the map and passes its checks', async () => {
    const ids = FEATURES.filter((f) => f.profile === 'empty').map((f) => f.id);
    const run = await drive(['--keep', '--profile', 'empty', '--out', outDir('sweep-empty'), ...ids.flatMap((id) => ['open', id])]);
    expect(run.out.match(/^fail .*$/m)?.[0] ?? '').toBe('');
    expect(run.code).toBe(0);
  }, 300_000);
});
