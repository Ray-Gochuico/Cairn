import { chromium } from '@playwright/test';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { FEATURES } from '../../scripts/drive/feature-map';
import { imageSize } from '../../scripts/drive/image-size';
import { isAlive } from '../../scripts/drive/leases';
import { leaseDirFor } from '../../scripts/drive/server';
import { driveServersFor, serverFor } from '../../scripts/drive/server-plan';
import { Session } from '../../scripts/drive/session';
import { parseStep } from '../../scripts/drive/steps';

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

function drive(args: readonly string[], timeoutMs = 300_000, preload: readonly string[] = []): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--import', './scripts/drive/resolve-ts.mjs', ...preload.flatMap((file) => ['--import', pathToFileURL(file).href]), 'scripts/drive/cli.ts', ...args],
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

function driveUntil(args: readonly string[], seen: RegExp, whenSeen: (pid: number) => Promise<void>): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', './scripts/drive/resolve-ts.mjs', 'scripts/drive/cli.ts', ...args], {
      cwd: ROOT,
      env: { ...process.env, DRIVE_PORT_BASE: PORT_BASE, INIT_CWD: ROOT },
    });
    let out = '';
    let err = '';
    let fired = false;
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (!fired && seen.test(out) && child.pid !== undefined) {
        fired = true;
        void whenSeen(child.pid);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.on('close', (code, signal) => resolve({ code: code ?? (signal === 'SIGINT' ? 130 : 99), out, err }));
  });
}

const OWN_GROUPS = new Set<number>();

function spawnOwnGroup(command: string, args: readonly string[]): ChildProcess {
  const child = spawn(command, args, { cwd: ROOT, env: { ...process.env, DRIVE_PORT_BASE: PORT_BASE, INIT_CWD: ROOT }, detached: true });
  if (typeof child.pid === 'number' && Number.isInteger(child.pid) && child.pid > 0) OWN_GROUPS.add(child.pid);
  return child;
}

function groupOf(pid: number): number | null {
  try {
    const text = execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    return /^\d+$/.test(text) ? Number(text) : null;
  } catch {
    return null;
  }
}

function signalOwnGroup(leader: number, signal: NodeJS.Signals): void {
  if (!Number.isInteger(leader) || leader <= 0 || !OWN_GROUPS.has(leader)) throw new Error(`Refusing to signal group ${leader}: this test did not spawn it as a group leader.`);
  if (leader === process.pid || groupOf(process.pid) === leader) throw new Error(`Refusing to signal group ${leader}: it is this test's own group.`);
  if (groupOf(leader) !== leader) throw new Error(`Refusing to signal group ${leader}: ps does not show ${leader} leading its own group.`);
  process.kill(-leader, signal);
}

interface ProcessRow {
  pid: number;
  ppid: number;
  command: string;
}

function processTable(): ProcessRow[] {
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
}

function treeOf(root: number): ProcessRow[] {
  const rows = processTable();
  const found: ProcessRow[] = rows.filter((r) => r.pid === root);
  for (let i = 0; i < found.length; i += 1) found.push(...rows.filter((r) => r.ppid === found[i].pid));
  return found;
}

interface Moment {
  name: string;
  via: 'npm' | 'node';
  signal: NodeJS.Signals;
  args: string[];
  seen: RegExp;
  delayMs: number;
  stoppedAt: [number, number] | 'ending';
}

interface GroupRun {
  code: number | null;
  signal: NodeJS.Signals | null;
  out: string;
  err: string;
  tree: ProcessRow[];
  closedAt: number;
}

function interruptGroupWhen(via: 'npm' | 'node', args: readonly string[], seen: RegExp, delayMs: number, signal: NodeJS.Signals): Promise<GroupRun> {
  return new Promise((resolve) => {
    const child =
      via === 'npm'
        ? spawnOwnGroup('npm', ['run', 'drive', '--', ...args])
        : spawnOwnGroup(process.execPath, ['--import', './scripts/drive/resolve-ts.mjs', 'scripts/drive/cli.ts', ...args]);
    let out = '';
    let err = '';
    let fired = false;
    let tree: ProcessRow[] = [];
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (fired || !seen.test(out) || child.pid === undefined) return;
      fired = true;
      const leader = child.pid;
      setTimeout(() => {
        tree = treeOf(leader);
        signalOwnGroup(leader, signal);
      }, delayMs);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.on('close', (code, closedBy) => resolve({ code, signal: closedBy, out, err, tree, closedAt: fileClock() }));
  });
}

function groupMembers(leader: number): number[] {
  return execFileSync('ps', ['-A', '-o', 'pid=,pgid='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([pid, pgid]) => pgid === leader && Number.isInteger(pid))
    .map(([pid]) => pid);
}

function answersOn(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function portAnswers(port: number): Promise<boolean> {
  const answers = await Promise.all([answersOn(port, '127.0.0.1'), answersOn(port, '::1')]);
  return answers.some(Boolean);
}

function folderBytes(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.set(path.relative(dir, full), readFileSync(full).toString('base64'));
    }
  };
  walk(dir);
  return files;
}

function fileClock(): number {
  const file = outDir('clock');
  writeFileSync(file, '');
  return statSync(file).mtimeMs;
}

function lastWrite(dir: string): number {
  return Math.max(...['drive-run.json', 'index.html'].map((name) => path.join(dir, name)).filter(existsSync).map((file) => statSync(file).mtimeMs));
}

async function goneWithin(pids: readonly number[], ms: number): Promise<number[]> {
  let alive = pids.filter(isAlive);
  for (let waited = 0; alive.length > 0 && waited < ms; waited += 100) {
    await new Promise((r) => setTimeout(r, 100));
    alive = pids.filter(isAlive);
  }
  return alive;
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
    expect(run.out).toMatch(/^tree +.* at [0-9a-f]{10} with (no uncommitted changes|\d+ uncommitted files?)/m);
    expect(run.out).toMatch(/^ok +1 +open spending +-> +Spending at \/spending/m);
    expect(run.out).toMatch(/^ok +2 +snapshot +-> +the main area at \/spending/m);
    expect(run.out).toMatch(/\| .*Green Basket Market/);
    expect(run.out).toMatch(/^done +3 steps passed/m);
    expect(run.out).toMatch(/^network +(blocked \d+ requests? to \d+ outside hosts? \(.+\)|no request or WebSocket went to an outside host); only http, https and WebSocket connections to http:\/\/localhost:\d+ were let through from the page, its frames and their dedicated workers/m);
    expect(readFileSync(path.join(out, '02-snapshot.txt'), 'utf8')).toContain('Green Basket Market');
    expect(nonEmptyFile(path.join(out, 'spending.png'))).toBe(true);
    expect(readFileSync(path.join(out, 'transcript.txt'), 'utf8')).toContain('open spending');
    const record = JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'));
    expect(record).toMatchObject({ result: 'passed', profile: 'seed', clock: '2026-12-11T09:00', driver: 'cairn drive' });
    expect(record.treeState.head).toMatch(/^[0-9a-f]{40}$/);
  }, 300_000);

  it('ends with exit code 1 on a failed expectation, naming the step and saving a failure screenshot', async () => {
    const out = outDir('fail');
    const run = await drive(['--keep', '--out', out, 'open', '/spending', 'expect-text', 'No Such Merchant', 'snapshot']);
    expect(run.code).toBe(1);
    expect(run.out).toMatch(/^fail +2 +expect-text "No Such Merchant" +-> +"No Such Merchant" is not shown in the page outside the sidebar after/m);
    expect(run.out).toMatch(/what the page shows instead \(the main area at \/spending\)/);
    expect(run.out).toMatch(/failure screenshot: .*failure-step-02\.png/);
    expect(run.out).toMatch(/^stop +step 2 of 3 failed after 1 passed/m);
    expect(nonEmptyFile(path.join(out, 'failure-step-02.png'))).toBe(true);
    expect(existsSync(path.join(out, '03-snapshot.txt'))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'))).toMatchObject({ result: 'failed' });
  }, 300_000);

  it('ends with the record written when the page stops answering after a step failed, and prints that the marks could not be taken out', async () => {
    const out = outDir('silent');
    const preload = outDir('page-goes-silent.mjs');
    writeFileSync(
      preload,
      [
        `import { Session } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/drive/session.ts')).href)};`,
        'const real = Session.prototype.failureEvidence;',
        'Session.prototype.failureEvidence = async function (index) {',
        '  await this.page.evaluate(() => { setTimeout(() => { for (;;); }, 0); });',
        '  await new Promise((done) => setTimeout(done, 200));',
        '  return real.call(this, index);',
        '};',
        '',
      ].join('\n'),
    );
    const run = await drive(['--keep', '--out', out, 'open', '/spending', 'expect-text', 'No Such Merchant'], 90_000, [preload]);
    expect(run.code).toBe(1);
    const lines = run.out.split('\n');
    const said = /^warn +2 +(the driver could not take its marks out of the page, because it did not answer for \d+ s; they may still be in it)$/;
    const at = lines.findIndex((line) => said.test(line));
    expect(lines[at - 1]).toMatch(/^ +failure screenshot: the page could not be captured$/);
    expect(lines[at - 2]).toMatch(/^ +\| \(the page did not answer, so it could not be read\)$/);
    const record = JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'));
    expect(record.result).toBe('failed');
    expect(record.steps[1].warnings).toEqual([said.exec(lines[at])?.[1]]);
    expect(record.steps[1].failure).toMatchObject({ screenshot: null, snapshot: null, outlined: null });
    expect(readFileSync(path.join(out, 'index.html'), 'utf8')).toContain('the driver could not take its marks out of the page');
  }, 120_000);

  it('opens /roadmap under a hold on /roadmap: the page itself loads, the code that bears its name is held, and the open names the page as not held', async () => {
    const out = outDir('hold-own-address');
    const run = await drive(['--keep', '--out', out, 'hold-requests', '/roadmap', 'open', '/roadmap', 'snapshot', 'release-requests', 'snapshot', 'as', 'released'], 100_000);
    expect(run.code).toBe(0);
    expect(run.out).toMatch(
      /^ok +2 +open \/roadmap +-> +at \/roadmap; held \d+ requests? \(\/src\/.*\); the page shows its loading screen; the page's own address \/roadmap also holds "\/roadmap"; the driver does not hold the page itself$/m,
    );
    expect(readFileSync(path.join(out, '03-snapshot.txt'), 'utf8')).toMatch(/status "Loading page"/);
    expect(run.out).toMatch(/^ok +4 +release-requests +-> +released \d+ held requests? \(\/src\/.*\); the page settled at \/roadmap$/m);
    expect(readFileSync(path.join(out, 'snapshot-released.txt'), 'utf8')).not.toMatch(/Loading page/);
    const record = JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'));
    expect(record.result).toBe('passed');
    expect(record.holds.requests.map((request: { address: string }) => request.address)).not.toContain('/roadmap');
  }, 120_000);

  it('refuses a write in db before anything runs, with exit code 2', async () => {
    const run = await drive(['--out', outDir('refused'), 'open', 'spending', 'db', 'DELETE FROM transactions']);
    expect(run.code).toBe(2);
    expect(run.out).toBe('');
    expect(run.err).toMatch(/Nothing ran[\s\S]*step 2[\s\S]*starts with DELETE/);
  }, 60_000);

  it('saves a PDF review with two fast clicks, keeps going past a failed expectation and writes a page to review', async () => {
    const out = outDir('round-2');
    const run = await drive([
      '--keep',
      '--keep-going',
      '--quiet',
      '--clock',
      '2026-12-11T09:00',
      '--claim',
      'A second Save stores nothing twice',
      '--out',
      out,
      'open',
      'statement-review',
      'click',
      'Save',
      'x2',
      'db',
      "SELECT count(*) AS saved FROM transactions WHERE source_pdf_filename = 'sample-statement.pdf'",
      'expect-no-text',
      'Review transactions',
      'db',
      "SELECT merchant, count(*) AS copies FROM transactions WHERE source_pdf_filename = 'sample-statement.pdf' GROUP BY merchant HAVING copies > 1",
      'open',
      '/monthly',
      'resize',
      '1024x700',
      'expect-no-sideways-scroll',
      'expect-text',
      'Enter a number',
      'in',
      'Joint Checking',
      'snapshot',
      'in',
      'Joint Checking',
      'screenshot',
      'monthly.png',
      'full',
    ]);
    expect(run.code).toBe(1);
    expect(run.out).toMatch(/^ok +2 +click Save x2 +-> +sent 2 clicks to button "Save" in dialog "Review transactions" \(modal: the page behind "Review transactions" was not searched\) with no wait between them: 1 landed on the enabled control/m);
    expect(run.out).toMatch(/^ok +3 +db .* +-> +1 row, saved/m);
    expect(JSON.parse(readFileSync(path.join(out, '03-db.json'), 'utf8'))).toEqual([{ saved: 4 }]);
    expect(run.out).toMatch(/^ok +5 +db .* +-> +0 rows, saved/m);
    expect(run.out).toMatch(/^ok +8 +expect-no-sideways-scroll +-> +nothing scrolls sideways at 1024 px wide/m);
    expect(run.out).toMatch(/^fail +9 +expect-text "Enter a number" in "Joint Checking" +-> +"Enter a number" is not shown in card "Joint Checking"/m);
    expect(run.out).toMatch(/--keep-going: this expectation failed; the run goes on to the next step\./);
    expect(run.out).toMatch(/^ok +10 +snapshot in "Joint Checking" +-> +card "Joint Checking" at \/monthly, \d+ lines, saved .*10-snapshot\.txt$/m);
    expect(run.out).not.toMatch(/^ +\| .*balance for Joint Checking/m);
    expect(run.out).toMatch(/^console +\d+ page errors?, \d+ errors? and \d+ warnings? from the app/m);
    expect(run.out).toMatch(/^done +11 steps ran in [\d.]+ s; 1 expectation failed: step 9 \(expect-text "Enter a number" in "Joint Checking"\)\./m);
    const shot = imageSize(readFileSync(path.join(out, 'monthly.png')));
    expect(shot?.width).toBe(1024);
    expect(shot?.height ?? 0).toBeGreaterThan(700);
    expect(run.out).toContain(`(${shot?.width}x${shot?.height} px): the whole page`);
    expect(readFileSync(path.join(out, '10-snapshot.txt'), 'utf8')).toContain('balance for Joint Checking');
    const html = readFileSync(path.join(out, 'index.html'), 'utf8');
    expect(html).toContain('<h1>A second Save stores nothing twice</h1>');
    expect(html).toContain('<li id="step-9" class="failed">');
    expect(html).toContain('src="monthly.png"');
    expect(readFileSync(path.join(out, 'command.txt'), 'utf8')).toContain("npm run drive -- --keep --keep-going --quiet --clock 2026-12-11T09:00 --claim 'A second Save stores nothing twice'");
    expect(readFileSync(path.join(out, 'replay.steps'), 'utf8')).toContain('click Save x2');
    expect(readdirSync(path.join(out, 'files', 'statement-review'))).toEqual(['sample-statement.pdf']);
    expect(JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'))).toMatchObject({ result: 'failed', failedExpectations: [9], console: { file: 'console.txt' } });
  }, 300_000);

  it('searches only the PDF review while it is open, says by name that the page behind it was not searched, and refuses a click behind it', async () => {
    const out = outDir('modal-review');
    const run = await drive(['--keep', '--keep-going', '--out', out, 'open', 'statement-review', 'expect-text', 'Green Basket Market', 'expect-no-text', 'Green Basket Market', 'expect-text', 'HARBORVIEW GROCER', 'screenshot', 'review.png', 'click', 'Edit Green Basket Market']);
    expect(run.code).toBe(1);
    const behind = '\\(modal: the page behind "Review transactions" was not searched\\)';
    expect(run.out).toMatch(new RegExp(`^fail +2 +expect-text "Green Basket Market" +-> +"Green Basket Market" is not shown in dialog "Review transactions" ${behind}`, 'm'));
    expect(run.out).toMatch(new RegExp(`^ok +3 +expect-no-text "Green Basket Market" +-> +"Green Basket Market" is not shown in dialog "Review transactions" ${behind}$`, 'm'));
    expect(run.out).toMatch(new RegExp(`^ok +4 +expect-text "HARBORVIEW GROCER" +-> +found "HARBORVIEW GROCER" in dialog "Review transactions", .*${behind}`, 'm'));
    expect(run.out).toMatch(/^ok +5 +screenshot review\.png +-> +saved .*review\.png \(\d+x\d+ px\): the window only, with dialog "Review transactions" open$/m);
    expect(run.out).toMatch(new RegExp(`^fail +6 +click "Edit Green Basket Market" +-> +Nothing clickable is named "Edit Green Basket Market" in dialog "Review transactions" ${behind}`, 'm'));
    expect(JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'))).toMatchObject({ result: 'failed', failedExpectations: [2], stoppedAt: 6 });
  }, 300_000);

  it('holds the PDF review save in flight with delay-writes, so the second fast click meets the lock and each row is saved once', async () => {
    const out = outDir('in-flight');
    const run = await drive([
      '--keep',
      '--out',
      out,
      'open',
      'statement-review',
      'delay-writes',
      '400',
      'click',
      'Save',
      'x2',
      'expect-no-text',
      'Review transactions',
      'db',
      "SELECT count(*) AS saved FROM transactions WHERE source_pdf_filename = 'sample-statement.pdf'",
    ]);
    expect(run.code).toBe(0);
    expect(run.out).toMatch(/^ok +2 +delay-writes 400 +-> +every database write and stubbed file write now waits 400 ms/m);
    expect(run.out).toMatch(/^ok +3 +click Save x2 +-> +sent 2 clicks to button "Save" in dialog "Review transactions" \(modal: the page behind "Review transactions" was not searched\) with no wait between them: 1 landed on the enabled control, 1 did not/m);
    expect(JSON.parse(readFileSync(path.join(out, '05-db.json'), 'utf8'))).toEqual([{ saved: 4 }]);
  }, 300_000);

  it('judges words on the Roadmap drawer by what a person sees of them while the glossary popover covers part of it', async () => {
    const out = outDir('popover-partly');
    const run = await drive([
      '--keep',
      '--keep-going',
      '--out',
      out,
      'open',
      'roadmap',
      'click',
      'Details for Fund a Roth IRA up to the annual limit',
      'click',
      'backdoor',
      'expect-text',
      'conversion fixes it without penalty.',
      'expect-no-text',
      'backdoor Roth path instead.',
      'expect-no-text',
      'without penalty',
      'expect-text',
      'With a Roth IRA you contribute money',
    ]);
    expect(run.code).toBe(1);
    expect(run.out).toMatch(/^fail +4 +expect-text "conversion fixes it without penalty\." +-> +"conversion fixes it without penalty\." is present in dialog "Fund a Roth IRA up to the annual limit", .*, but the driver cannot be sure a person sees it: a line or edge of dialog "Backdoor Roth [^"]*" is drawn through it, and the driver cannot tell what of it a person still reads\.$/m);
    expect(run.out).toMatch(/^fail +5 +expect-no-text "backdoor Roth path instead\." +-> +"backdoor Roth path instead\." is still partly shown in dialog "Fund a Roth IRA up to the annual limit", .*: a person sees "[^"]*instead\.", and the rest is covered by dialog "Backdoor Roth/m);
    expect(run.out).toMatch(/^fail +6 +expect-no-text "without penalty" +-> +"without penalty" is still shown in dialog "Fund a Roth IRA up to the annual limit", .* after .*; a person may still see it: a line or edge of dialog "Backdoor Roth [^"]*" is drawn through it, and the driver cannot tell what of it a person still reads\.$/m);
    expect(run.out).toMatch(/^ok +7 +expect-text "With a Roth IRA you contribute money" +-> +found/m);
  }, 300_000);

  it('fails words the Paycheck 401(k) popover lies over and passes expect-no-text on them, as the popover follows its word when the page scrolls', async () => {
    const out = outDir('paycheck-popover');
    const run = await drive([
      '--keep',
      '--keep-going',
      '--out',
      out,
      'open',
      'paycheck-calculator',
      'resize',
      '1280x900',
      'click',
      '401(k)',
      'expect-text',
      'Post-tax deductions',
      'expect-no-text',
      'Post-tax deductions',
      'expect-text',
      'Roth 401(k) (%)',
      'expect-no-text',
      'Roth 401(k) (%)',
    ]);
    expect(run.code).toBe(1);
    expect(run.out).toMatch(/^fail +4 +expect-text "Post-tax deductions" +-> +"Post-tax deductions" is present in the main area, .*but a person cannot see it: it is covered by dialog "401\(k\)/m);
    expect(run.out).toMatch(/^ok +5 +expect-no-text "Post-tax deductions" +-> +"Post-tax deductions" is not shown in the whole page; it is present but not visible: it is covered by dialog "401\(k\)/m);
    expect(run.out).toMatch(/^fail +6 +expect-text "Roth 401\(k\) \(%\)" +-> +"Roth 401\(k\) \(%\)" is present in the main area, .*covered by dialog "401\(k\)/m);
    expect(run.out).toMatch(/^ok +7 +expect-no-text "Roth 401\(k\) \(%\)" +-> +.*is not shown in the whole page; it is present but not visible: it is covered by dialog "401\(k\)/m);
    expect(JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'))).toMatchObject({ result: 'failed', failedExpectations: [4, 6] });
  }, 300_000);

  it('leaves the Paycheck ESPP popover a person opened as it was after a failed text step and its failure picture, and opens no other', async () => {
    const out = outDir('paycheck-hover');
    const run = await drive([
      '--keep',
      '--keep-going',
      '--out',
      out,
      'open',
      'paycheck-calculator',
      'click',
      'ESPP',
      'expect-no-text',
      'FSA',
      'expect-text',
      'Employee Stock Purchase Plan',
      'expect-no-text',
      'Flexible Spending',
    ]);
    expect(run.code).toBe(1);
    expect(run.out).toMatch(/^fail +3 +expect-no-text FSA +-> +"FSA" is still shown in the main area/m);
    expect(run.out).toMatch(/^ok +4 +expect-text "Employee Stock Purchase Plan" +-> +found "Employee Stock Purchase Plan" in the open dialog/m);
    expect(run.out).toMatch(/^ok +5 +expect-no-text "Flexible Spending" +-> +"Flexible Spending" is not shown in the whole page$/m);
    expect(JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'))).toMatchObject({ result: 'failed', failedExpectations: [3] });
  }, 300_000);

  it('brings the failure shot of words under the Manage tickers sticky search bar to the middle, as the step judged them, and says it scrolled', async () => {
    const out = outDir('sticky-shot');
    const run = await drive(['--keep', '--keep-going', '--out', out, 'open', 'manage-tickers', 'click', 'Edit', '#40', 'press', 'Escape', 'screenshot', 'before.png', 'expect-no-text', 'BSV', 'screenshot', 'after.png']);
    expect(run.code).toBe(1);
    expect(run.out).toMatch(/^fail +5 +expect-no-text BSV +-> +"BSV" is still shown/m);
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      const read = (files: string[]) =>
        page.evaluate(async (datas) => {
          const pixels = [];
          for (const data of datas) {
            const img = new Image();
            img.src = `data:image/png;base64,${data}`;
            await img.decode();
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
            pen.drawImage(img, 0, 0);
            pixels.push({ width: img.width, height: img.height, px: Array.from(pen.getImageData(0, 0, img.width, img.height).data) });
          }
          const [before, shot, after] = pixels;
          let top = Infinity;
          let bottom = -1;
          let changed = 0;
          for (let i = 0; i < shot.px.length; i += 4) {
            const red = Math.abs(shot.px[i] - 208) < 8 && shot.px[i + 1] < 12 && Math.abs(shot.px[i + 2] - 27) < 8;
            const y = Math.floor(i / 4 / shot.width);
            if (red) {
              top = Math.min(top, y);
              bottom = Math.max(bottom, y);
            } else if (Math.abs(shot.px[i] - before.px[i]) + Math.abs(shot.px[i + 1] - before.px[i + 1]) + Math.abs(shot.px[i + 2] - before.px[i + 2]) > 60) changed += 1;
          }
          const movedAfter = before.px.filter((v, i) => Math.abs(v - after.px[i]) > 8).length;
          return { height: shot.height, top, bottom, changedShare: changed / (shot.width * shot.height), movedAfter };
        }, files.map((file) => readFileSync(path.join(out, file)).toString('base64')));
      const seen = await read(['before.png', 'failure-step-05.png', 'after.png']);
      expect(seen.bottom).toBeGreaterThan(seen.top);
      expect((seen.top + seen.bottom) / 2).toBeGreaterThan(seen.height * 0.3);
      expect((seen.top + seen.bottom) / 2).toBeLessThan(seen.height * 0.7);
      expect(seen.changedShare).toBeGreaterThan(0.02);
      expect(seen.movedAfter).toBe(0);
    } finally {
      await browser.close();
    }
    expect(run.out).toMatch(/failure screenshot: .*failure-step-05\.png \(scrolled to the box that holds "BSV" and outlined it in red\)$/m);
    expect(JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8')).steps.find((s: { index: number }) => s.index === 5).failure).toMatchObject({ outlined: 'the box that holds "BSV"', scrolledForShot: true });
  }, 300_000);

  it('refuses to stop a server a run still uses, with exit code 1, and records a run ended with Ctrl-C as did not finish at its step', async () => {
    const out = outDir('interrupted');
    let stopped: Run | null = null;
    const run = await driveUntil(['--keep', '--timeout', '60', '--out', out, 'open', 'spending', 'wait-text', 'Text that never appears'], /^ok +1 /m, async (pid) => {
      stopped = await drive(['stop']);
      process.kill(pid, 'SIGINT');
    });
    expect(stopped).not.toBeNull();
    const refused = stopped as unknown as Run;
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/still using the seed server on port \d+, so it stays up/);
    expect(run.code).toBe(130);
    expect(run.err).toMatch(/Interrupted with Ctrl-C at step 2\. Closing the browser, writing the record/);
    expect(run.out).toMatch(/^stop +2 +wait-text "Text that never appears" +-> +interrupted with Ctrl-C while this step ran, so its outcome is unknown/m);
    expect(run.out).not.toMatch(/Target page, context or browser has been closed/);
    const record = JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'));
    expect(record).toMatchObject({ result: 'did not finish', error: 'interrupted at step 2', stoppedAt: 2 });
    expect(record.steps[1]).toMatchObject({ result: 'interrupted' });
    expect(readFileSync(path.join(out, 'index.html'), 'utf8')).toContain('Did not finish: interrupted at step 2. 1 of the 2 steps ran.');
  }, 300_000);

  const groupLeases = (): string => {
    const servers = driveServersFor({ DRIVE_PORT_BASE: PORT_BASE });
    if (!servers.ok) throw new Error(servers.error);
    return leaseDirFor(serverFor(servers, 'seed'));
  };

  const interruptProblems = async (moment: Moment, run: GroupRun, out: string, leases: string): Promise<string[]> => {
    const problems: string[] = [];
    const say = (problem: string) => problems.push(`${moment.name}: ${problem}`);
    const driver = run.tree.find((r) => r.command.includes('scripts/drive/cli.ts'));
    if (driver === undefined) say(`no driver process was seen in the group (${run.tree.map((r) => r.command).join(' | ')})`);
    const left = await goneWithin(run.tree.map((r) => r.pid), 5000);
    if (left.length > 0) say(`processes of the run still alive: ${run.tree.filter((r) => left.includes(r.pid)).map((r) => `${r.pid} ${r.command.slice(0, 80)}`).join(' | ')}`);
    if (driver !== undefined && existsSync(path.join(leases, `${driver.pid}.json`))) say('the run left its lease file');
    if (run.code !== 130) say(`exit code ${run.code} (signal ${run.signal}), not 130`);
    if (run.out.includes('has been closed')) say('the transcript shows a browser-closed error');
    const recordFile = path.join(out, 'drive-run.json');
    const record = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : null;
    if (record === null) {
      say('there is no drive-run.json');
      return problems;
    }
    const written = lastWrite(out);
    if (run.closedAt - written >= 1000) say(`the run ended ${Math.round(run.closedAt - written)} ms after its record and page were written, not within 1 s`);
    if (record.result !== 'did not finish') say(`the record says ${record.result}, not did not finish (error: ${record.error})`);
    const html = existsSync(path.join(out, 'index.html')) ? readFileSync(path.join(out, 'index.html'), 'utf8') : '';
    if (!html.includes('Did not finish:')) say('index.html is missing or does not say did not finish');
    if (moment.args.includes('--video')) {
      if (!existsSync(path.join(out, 'run.webm'))) say('there is no run.webm');
      if (record.video !== 'run.webm') say(`the record says video ${record.video}, not run.webm`);
    }
    const results: string[] = (record.steps ?? []).map((s: { result: string }) => s.result);
    if (moment.stoppedAt === 'ending') {
      if (!/^interrupted after step 1 of 1, while the run was ending/.test(String(record.error))) say(`the record's error is ${record.error}`);
      if (results.join(',') !== 'passed') say(`step results are ${results.join(',')}`);
      return problems;
    }
    const [low, high] = moment.stoppedAt;
    const at = record.stoppedAt;
    if (typeof at !== 'number' || at < low || at > high) {
      say(`stopped at ${at}, not within steps ${low} to ${high}`);
      return problems;
    }
    if (!String(record.error).startsWith(`interrupted at step ${at}`)) say(`the record's error is ${record.error}`);
    const before = results.slice(0, at - 1);
    const after = results.slice(at);
    if (before.some((r) => r !== 'passed') || !['interrupted', 'not run'].includes(results[at - 1]) || after.some((r) => r !== 'not run')) say(`step results are ${results.join(',')}`);
    return problems;
  };

  const WAITING = ['open', 'spending', 'wait-text', 'Text that never appears'];

  it('records a run ended by a signal to its whole process group, as a terminal sends Ctrl-C, as did not finish at its step, every time', async () => {
    const warm = await drive(['--keep', '--quiet', '--out', outDir('group-warm'), 'open', '/']);
    expect(warm.code).toBe(0);
    const leases = groupLeases();
    const quick = ['open', 'spending', ...Array.from({ length: 8 }, () => ['expect-text', 'Green Basket Market']).flat()];
    const moments: Moment[] = [
      { name: 'browser-starting', via: 'npm', signal: 'SIGINT', args: WAITING, seen: /^load /m, delayMs: 0, stoppedAt: [1, 1] },
      { name: 'browser-starting-later', via: 'npm', signal: 'SIGINT', args: WAITING, seen: /^load /m, delayMs: 250, stoppedAt: [1, 1] },
      { name: 'first-step', via: 'npm', signal: 'SIGINT', args: WAITING, seen: /^load /m, delayMs: 900, stoppedAt: [1, 2] },
      { name: 'waiting-step', via: 'npm', signal: 'SIGINT', args: WAITING, seen: /^ok +1 /m, delayMs: 0, stoppedAt: [2, 2] },
      { name: 'waiting-step-later', via: 'npm', signal: 'SIGINT', args: WAITING, seen: /^ok +1 /m, delayMs: 2000, stoppedAt: [2, 2] },
      { name: 'waiting-step-sigterm', via: 'npm', signal: 'SIGTERM', args: WAITING, seen: /^ok +1 /m, delayMs: 500, stoppedAt: [2, 2] },
      { name: 'waiting-step-sighup', via: 'node', signal: 'SIGHUP', args: WAITING, seen: /^ok +1 /m, delayMs: 500, stoppedAt: [2, 2] },
      { name: 'waiting-step-video', via: 'node', signal: 'SIGINT', args: ['--video', ...WAITING], seen: /^ok +1 /m, delayMs: 500, stoppedAt: [2, 2] },
      { name: 'between-steps', via: 'npm', signal: 'SIGINT', args: quick, seen: /^ok +3 /m, delayMs: 0, stoppedAt: [4, 10] },
      { name: 'between-steps-later', via: 'npm', signal: 'SIGINT', args: quick, seen: /^ok +6 /m, delayMs: 0, stoppedAt: [7, 10] },
      { name: 'evidence-written', via: 'npm', signal: 'SIGINT', args: ['--video', 'open', 'spending'], seen: /^console /m, delayMs: 0, stoppedAt: 'ending' },
    ];
    const problems: string[] = [];
    for (const moment of moments) {
      const out = outDir(`group-${moment.name}`);
      const run = await interruptGroupWhen(moment.via, ['--keep', '--timeout', '60', '--out', out, ...moment.args], moment.seen, moment.delayMs, moment.signal);
      problems.push(...(await interruptProblems(moment, run, out, leases)));
    }
    expect(problems).toEqual([]);
  }, 600_000);

  it('records a signal that lands at moments 25 ms apart over the first 150 ms after the load line, while the browser opens its first page', async () => {
    const warm = await drive(['--keep', '--quiet', '--out', outDir('sweep-warm'), 'open', '/']);
    expect(warm.code).toBe(0);
    const leases = groupLeases();
    const problems: string[] = [];
    for (let delayMs = 0; delayMs <= 150; delayMs += 25) {
      const moment: Moment = { name: `browser-opening-${delayMs}ms`, via: 'node', signal: delayMs % 50 === 0 ? 'SIGINT' : 'SIGTERM', args: WAITING, seen: /^load /m, delayMs, stoppedAt: [1, 1] };
      const out = outDir(`sweep-${delayMs}`);
      const run = await interruptGroupWhen(moment.via, ['--keep', '--timeout', '60', '--out', out, ...moment.args], moment.seen, moment.delayMs, moment.signal);
      problems.push(...(await interruptProblems(moment, run, out, leases)));
    }
    expect(problems).toEqual([]);
  }, 600_000);

  const frozenRun = (out: string, secondSignalMs: number | null): Promise<GroupRun & { frozen: number[]; signalledAt: number }> =>
    new Promise((resolve) => {
      const child = spawnOwnGroup(process.execPath, ['--import', './scripts/drive/resolve-ts.mjs', 'scripts/drive/cli.ts', '--keep', '--timeout', '60', '--out', out, ...WAITING]);
      let text = '';
      let fired = false;
      let frozen: number[] = [];
      let signalledAt = 0;
      child.stdout?.on('data', (chunk: Buffer) => {
        text += chunk.toString();
        if (fired || !/^ok +1 /m.test(text) || child.pid === undefined) return;
        fired = true;
        const leader = child.pid;
        frozen = treeOf(leader).filter((r) => r.pid !== leader && /chrom/i.test(r.command)).map((r) => r.pid);
        for (const pid of frozen) process.kill(pid, 'SIGSTOP');
        signalledAt = fileClock();
        signalOwnGroup(leader, 'SIGINT');
        if (secondSignalMs !== null) {
          setTimeout(() => {
            if (groupOf(leader) === leader) signalOwnGroup(leader, 'SIGINT');
          }, secondSignalMs);
        }
      });
      child.on('close', (code, closedBy) => resolve({ code, signal: closedBy, out: text, err: '', tree: [], closedAt: fileClock(), frozen, signalledAt }));
    });

  it('ends a run whose browser stopped answering within 7 seconds of one signal, with its record written and that browser shut', async () => {
    const warm = await drive(['--keep', '--quiet', '--out', outDir('frozen-one-warm'), 'open', '/']);
    expect(warm.code).toBe(0);
    const out = outDir('frozen-one');
    const run = await frozenRun(out, null);
    const left = await goneWithin(run.frozen, 1000);
    for (const pid of left) process.kill(pid, 'SIGKILL');
    expect(run.frozen.length).toBeGreaterThan(0);
    expect(left).toEqual([]);
    expect(run.code).toBe(130);
    expect(run.closedAt - run.signalledAt).toBeLessThan(7000);
    expect(run.closedAt - lastWrite(out)).toBeLessThan(1000);
    const record = JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'));
    expect(record).toMatchObject({ result: 'did not finish', stoppedAt: 2 });
  }, 300_000);

  it('a second Ctrl-C while the run waits for a browser that stopped answering leaves at once and shuts that browser', async () => {
    const out = outDir('frozen');
    const run = await frozenRun(out, 1500);
    const left = await goneWithin(run.frozen, 1000);
    for (const pid of left) process.kill(pid, 'SIGKILL');
    expect(run.frozen.length).toBeGreaterThan(0);
    expect(left).toEqual([]);
    expect(run.code).toBe(130);
    expect(run.closedAt - run.signalledAt).toBeLessThan(3000);
    const recordFile = path.join(out, 'drive-run.json');
    const record = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : null;
    expect(record === null || ['running', 'did not finish'].includes(record.result)).toBe(true);
  }, 300_000);

  it('keeps going when the reader of its output goes away, as with | head, and still writes the record and leaves no lease', async () => {
    const warm = await drive(['--keep', '--quiet', '--out', outDir('pipe-warm'), 'open', '/']);
    expect(warm.code).toBe(0);
    const leases = groupLeases();
    const out = outDir('pipe-closed');
    const run = await new Promise<{ code: number | null; pid: number }>((resolve) => {
      const child = spawn(process.execPath, ['--import', './scripts/drive/resolve-ts.mjs', 'scripts/drive/cli.ts', '--keep', '--out', out, 'open', 'spending', 'expect-text', 'Green Basket Market', 'snapshot', 'full'], {
        cwd: ROOT,
        env: { ...process.env, DRIVE_PORT_BASE: PORT_BASE, INIT_CWD: ROOT },
      });
      let text = '';
      child.stdout.on('data', (chunk: Buffer) => {
        text += chunk.toString();
        if (/^load /m.test(text)) child.stdout.destroy();
      });
      child.stderr.on('data', () => undefined);
      child.on('close', (code) => resolve({ code, pid: child.pid ?? -1 }));
    });
    expect(run.code).toBe(0);
    const record = JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'));
    expect(record.result).toBe('passed');
    expect(existsSync(path.join(out, 'index.html'))).toBe(true);
    expect(readFileSync(path.join(out, 'transcript.txt'), 'utf8')).toMatch(/^done +3 steps passed/m);
    expect(existsSync(path.join(leases, `${run.pid}.json`))).toBe(false);
  }, 300_000);

  it('leaves no record and starts nothing when a signal lands just after the dev server port answers, through node and npm', async () => {
    const servers = driveServersFor({ DRIVE_PORT_BASE: PORT_BASE });
    if (!servers.ok) throw new Error(servers.error);
    const port = serverFor(servers, 'seed').port;
    const template = outDir('server-starting-template');
    const passing = await drive(['--out', template, 'open', '/']);
    expect(passing.code).toBe(0);
    const problems: string[] = [];
    let unrecorded = 0;
    const offsets = [0, 0, 25, 50, 75, 100, 125, 150];
    for (const [i, offsetMs] of offsets.entries()) {
      const via = i % 2 === 0 ? 'node' : 'npm';
      const name = `${via}-${offsetMs}ms-${i}`;
      const say = (problem: string) => problems.push(`${name}: ${problem}`);
      expect((await drive(['stop'])).code).toBe(0);
      if (await portAnswers(port)) throw new Error(`port ${port} still answers before ${name}`);
      const out = outDir(`server-starting-${name}`);
      cpSync(template, out, { recursive: true });
      const before = folderBytes(out);
      const run = await new Promise<GroupRun & { leader: number }>((resolve) => {
        const args = ['--out', out, ...WAITING];
        const child = via === 'npm' ? spawnOwnGroup('npm', ['run', 'drive', '--', ...args]) : spawnOwnGroup(process.execPath, ['--import', './scripts/drive/resolve-ts.mjs', 'scripts/drive/cli.ts', ...args]);
        const leader = child.pid ?? -1;
        let text = '';
        let err = '';
        let closed = false;
        child.stdout?.on('data', (chunk: Buffer) => {
          text += chunk.toString();
        });
        child.stderr?.on('data', (chunk: Buffer) => {
          err += chunk.toString();
        });
        const watch = async () => {
          while (!closed && !(await portAnswers(port))) await new Promise((r) => setTimeout(r, 5));
          if (closed) return;
          setTimeout(() => {
            if (!closed) signalOwnGroup(leader, 'SIGINT');
          }, offsetMs);
        };
        void watch();
        child.on('close', (code, closedBy) => {
          closed = true;
          resolve({ code, signal: closedBy, out: text, err, tree: [], closedAt: fileClock(), leader });
        });
      });
      if (run.code !== 130) say(`exit code ${run.code} (signal ${run.signal}), not 130; stderr: ${run.err.trim()}`);
      let free = !(await portAnswers(port));
      for (let waited = 0; !free && waited < 1000; waited += 100) {
        await new Promise((r) => setTimeout(r, 100));
        free = !(await portAnswers(port));
      }
      if (!free) say(`port ${port} still answers after the run ended`);
      const left = await goneWithin(groupMembers(run.leader), 1000);
      if (left.length > 0) say(`processes of the run's group are left: ${left.join(', ')}`);
      if (/^drive /m.test(run.out)) {
        const record = JSON.parse(readFileSync(path.join(out, 'drive-run.json'), 'utf8'));
        if (record.result !== 'did not finish') say(`the run started before the signal, and its record says ${record.result}`);
        continue;
      }
      unrecorded += 1;
      if (!/before the dev server was ready\. Nothing was recorded/.test(run.err)) say(`stderr does not say nothing was recorded: ${run.err.trim()}`);
      if (/record|Evidence in/.test(run.out)) say(`stdout names a record: ${run.out.trim()}`);
      const after = folderBytes(out);
      const changed = [...new Set([...before.keys(), ...after.keys()])].filter((file) => before.get(file) !== after.get(file));
      if (changed.length > 0) say(`files in the folder changed: ${changed.join(', ')}`);
    }
    expect(problems).toEqual([]);
    expect(unrecorded).toBeGreaterThanOrEqual(4);
  }, 600_000);

  it('runs a setup file then a check file as one run, and replays it from its own evidence', async () => {
    scratch ??= mkdtempSync(path.join(os.tmpdir(), 'drive-self-'));
    const folder = path.join(scratch, 'steps');
    mkdirSync(folder, { recursive: true });
    const setup = path.join(folder, 'setup.steps');
    const check = path.join(folder, 'check.steps');
    writeFileSync(setup, '# open the page\nopen spending\n');
    writeFileSync(check, 'drop --drag "Import transactions" ../e2e-fixture.csv\nwait-text "2 rows parsed"\n');
    writeFileSync(path.join(scratch, 'e2e-fixture.csv'), readFileSync(path.join(ROOT, 'e2e/fixtures/transactions.csv')));
    const out = outDir('files');
    const run = await drive(['--keep', '--out', out, '--file', setup, '--file', check]);
    expect(run.code).toBe(0);
    expect(run.out).toMatch(/^ok +2 +drop --drag "Import transactions" \.\.\/e2e-fixture\.csv +-> +dropped e2e-fixture\.csv on .* with drag-and-drop events/m);
    expect(readdirSync(path.join(out, 'files'))).toEqual(['e2e-fixture.csv']);
    const replayOut = outDir('replayed');
    const replay = await drive(['--keep', '--out', replayOut, '--file', path.join(out, 'replay.steps')]);
    expect(replay.code).toBe(0);
    expect(replay.out).toMatch(/^done +3 steps passed/m);
  }, 300_000);

  it('refuses a dropped file it cannot read before anything runs, and writes no record that claims a pass', async () => {
    scratch ??= mkdtempSync(path.join(os.tmpdir(), 'drive-self-'));
    const locked = path.join(scratch, 'locked.csv');
    writeFileSync(locked, 'date,merchant,amount\n');
    chmodSync(locked, 0o000);
    const out = outDir('locked');
    const run = await drive(['--keep', '--claim', 'The import shows two rows', '--out', out, 'open', 'spending', 'drop', 'Import transactions', locked, 'expect-text', '2 rows parsed']);
    chmodSync(locked, 0o644);
    expect(run.code).toBe(2);
    expect(run.err).toMatch(/Nothing ran[\s\S]*locked\.csv cannot be read/);
    expect(existsSync(path.join(out, 'drive-run.json'))).toBe(false);
  }, 60_000);

  it('fails open when the app does not end at the feature route, and when the feature checks fail', async () => {
    const route = await drive(['--keep', '--out', outDir('wrong-route'), 'open', 'disclaimer']);
    expect(route.code).toBe(1);
    expect(route.out).toMatch(/^fail +1 +open disclaimer +-> +First-launch disclaimer does not look right: the map's steps should end at \/setup, but the app is at \/\./m);
    expect(route.out).toMatch(/try --profile empty/);
    const checks = await drive(['--keep', '--profile', 'empty', '--out', outDir('wrong-checks'), 'open', 'spending']);
    expect(checks.code).toBe(1);
    expect(checks.out).toMatch(/^fail +1 +open spending +-> +Spending opened at \/spending but does not look right: "expect-text Green Basket Market" failed/m);
    expect(checks.out).toMatch(/try --profile seed/);
  }, 300_000);

  it('refuses a misspelt step word before anything runs', async () => {
    const run = await drive(['--out', outDir('misspelt'), 'open', 'spending', 'clik', 'Save']);
    expect(run.code).toBe(2);
    expect(run.out).toBe('');
    expect(run.err).toMatch(/^clik is not a step\. Did you mean click\?/);
  }, 60_000);

  it('opens every seed-profile feature in the map and passes its checks', async () => {
    const ids = FEATURES.filter((f) => f.profile === 'seed').map((f) => f.id);
    const run = await drive(['--keep', '--out', outDir('sweep'), ...ids.flatMap((id) => ['open', id])], 900_000);
    expect(run.out.match(/^fail .*$/m)?.[0] ?? '').toBe('');
    expect(run.code).toBe(0);
    expect(run.out).toMatch(new RegExp(`^done +${ids.length} steps passed`, 'm'));
  }, 900_000);

  it('fails at least one check of every seed feature when run before its last reach step, so no check is true before the feature is reached', async () => {
    const servers = driveServersFor({ DRIVE_PORT_BASE: PORT_BASE });
    if (!servers.ok) throw new Error(servers.error);
    const warm = await drive(['--keep', '--quiet', '--out', outDir('vacuity-warm'), 'open', '/']);
    expect(warm.code).toBe(0);
    const out = outDir('vacuity');
    mkdirSync(out, { recursive: true });
    const browser = await chromium.launch();
    const vacuous: string[] = [];
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
      const page = await context.newPage();
      const session = Session.attach(page, { baseUrl: servers.seed.url, out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 10_000, expectMs: 1_000, bootMs: 90_000 });
      for (const feature of FEATURES.filter((f) => f.profile === 'seed')) {
        await session.freshApp();
        const reached = await session.reachFeature(feature, feature.reach.slice(0, -1), 1);
        expect(reached.ok, `${feature.id}: ${reached.ok ? '' : reached.problem}`).toBe(true);
        const outcomes = [];
        for (const line of feature.checks) {
          const parsed = parseStep(line);
          if (!parsed.ok) throw new Error(`${feature.id}: ${parsed.error}`);
          outcomes.push(await session.run(parsed.step, 1));
        }
        if (outcomes.every((o) => o.ok)) vacuous.push(`${feature.id}: ${outcomes.map((o) => (o.ok ? o.summary : '')).join(' | ')}`);
      }
    } finally {
      await browser.close();
    }
    expect(vacuous).toEqual([]);
  }, 900_000);

  it('opens every empty-profile feature in the map and passes its checks', async () => {
    const ids = FEATURES.filter((f) => f.profile === 'empty').map((f) => f.id);
    const run = await drive(['--keep', '--profile', 'empty', '--out', outDir('sweep-empty'), ...ids.flatMap((id) => ['open', id])]);
    expect(run.out.match(/^fail .*$/m)?.[0] ?? '').toBe('');
    expect(run.code).toBe(0);
  }, 300_000);
});
