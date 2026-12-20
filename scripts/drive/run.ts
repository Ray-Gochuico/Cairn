import { accessSync, constants, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadPolicy, readLoad } from '../../e2e/load-guard';
import type { RunOptions } from './args';
import { parseLocalClock } from './clock';
import {
  COMMAND_FILE,
  COMPARE_FILE,
  CONSOLE_FILE,
  DRIVER_MARK,
  REPLAY_FILE,
  REPORT_FILE,
  RUN_MARKER,
  checkOut,
  commandLine,
  copyDroppedFiles,
  defaultOutFor,
  prepareOut,
  readMarker,
  replayText,
  runNameFor,
} from './evidence';
import { findFeature } from './feature-format';
import { EXIT } from './help';
import { imageSize } from './image-size';
import { loadLine } from './load';
import { networkLine } from './network';
import { endPlan, endText, liveLeases, readOwner, takeLease } from './leases';
import { compareHtml, recordFiles, resultOf, type EvidenceFile, type RunRecord, type StepRecord } from './report';
import { DriveEnvironmentError, ensureServer, forgetOwner, leaseDirFor, ownerFileFor, probe, stopByStamp, stopGroup, type ServerHandle } from './server';
import { driveServersFor, serverFor } from './server-plan';
import { ANSWER_TIMEOUT_MS, BOOT_TIMEOUT_MS, EXPECT_TIMEOUT_MS, Session, failureShotNote, type StepOutcome } from './session';
import { groupStepArgs, isExpectation, misspeltWordsIn, parseStep, parseStepFile, quoteArg, type Step } from './steps';
import { DRIVE_TREE, fromInvocation, invocationDir, shown } from './tree';
import { readTreeState, treeText } from './tree-state';

export interface StepSource {
  line: string;
  base: string;
  source: string;
}

interface PlannedStep extends StepSource {
  index: number;
  step: Step;
}

const STATUS_WIDTH = 7;
const ENDING_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
export const SIGNAL_ECHO_MS = 1000;
const INTERRUPTED_CLOSE_WAIT_MS = 5000;
let outputGuarded = false;

const OUTPUT_FLUSH_MS = 500;

export function leaveAtOnce(code: number): Promise<never> {
  return new Promise<never>(() => {
    let pending = 2;
    const go = () => process.exit(code);
    const timer = setTimeout(go, OUTPUT_FLUSH_MS);
    const flushed = () => {
      pending -= 1;
      if (pending > 0) return;
      clearTimeout(timer);
      go();
    };
    process.stdout.write('', flushed);
    process.stderr.write('', flushed);
  });
}

function outputMayClose(): void {
  if (outputGuarded) return;
  outputGuarded = true;
  process.stdout.on('error', () => undefined);
  process.stderr.on('error', () => undefined);
}

export function signalText(signal: NodeJS.Signals): string {
  if (signal === 'SIGINT') return 'with Ctrl-C';
  if (signal === 'SIGHUP') return 'by a closed terminal (SIGHUP)';
  return `by ${signal}`;
}
const QUIET_KINDS: ReadonlySet<string> = new Set(['snapshot', 'console']);

function readStepLines(options: RunOptions, args: readonly string[]): { ok: true; lines: StepSource[]; files: string[] } | { ok: false; error: string } {
  const lines: StepSource[] = [];
  const files: string[] = [];
  for (const given of options.files) {
    if (given === '-') {
      lines.push(...parseStepFile(readFileSync(0, 'utf8')).map((line) => ({ line, base: invocationDir(), source: 'stdin' })));
      continue;
    }
    const file = fromInvocation(given);
    if (!existsSync(file) || !statSync(file).isFile()) {
      return { ok: false, error: `The steps file ${file} does not exist. Paths are read from ${invocationDir()}. If the path has spaces, quote it.` };
    }
    files.push(file);
    lines.push(...parseStepFile(readFileSync(file, 'utf8')).map((line) => ({ line, base: path.dirname(file), source: shown(file) })));
  }
  const grouped = groupStepArgs(args);
  if (!grouped.ok) return { ok: false, error: grouped.error };
  lines.push(...grouped.lines.map((line) => ({ line, base: invocationDir(), source: 'command line' })));
  if (lines.length === 0) return { ok: false, error: 'There are no steps to run. Give steps on the command line or in a --file.' };
  return { ok: true, lines, files };
}

function laterStepText(ref: number, index: number, total: number): string {
  if (ref < 1) return `there is no step ${ref}; steps are counted from 1`;
  if (ref > total) return `this run has only ${total} ${total === 1 ? 'step' : 'steps'}`;
  if (ref === index) return `step ${ref} is this step itself`;
  return `step ${ref} comes later`;
}

function evidenceProblem(step: Step, index: number, total: number, named: Map<string, { index: number; kind: string }>, planned: readonly PlannedStep[]): string | null {
  if ((step.kind === 'db' || step.kind === 'snapshot') && step.name !== undefined) {
    const earlier = named.get(step.name);
    if (earlier !== undefined) return `The name ${step.name} is already used by step ${earlier.index}; each db and snapshot name is used once in a run.`;
    named.set(step.name, { index, kind: step.kind });
  }
  if (step.kind !== 'expect-same-rows') return null;
  if (typeof step.ref === 'number') {
    const target = planned.find((p) => p.index === step.ref);
    if (step.ref >= index || step.ref < 1) return `expect-same-rows ${step.ref} needs a db step before it, and ${laterStepText(step.ref, index, total)}.`;
    if (target === undefined) return `expect-same-rows ${step.ref} needs a db step before it, and step ${step.ref} is not a step that parsed.`;
    if (target.step.kind !== 'db') return `expect-same-rows ${step.ref} needs a db step, and step ${step.ref} is ${target.step.kind}.`;
    return null;
  }
  const target = named.get(step.ref);
  if (target === undefined) return `No db step before this one is named ${step.ref}. Name one with: db as ${step.ref} SELECT ...`;
  if (target.kind !== 'db') return `${step.ref} names a snapshot (step ${target.index}); expect-same-rows compares with a db step.`;
  return null;
}

export function preflight(lines: readonly StepSource[]): { planned: PlannedStep[]; problems: string[]; dropped: string[] } {
  const planned: PlannedStep[] = [];
  const problems: string[] = [];
  const dropped: string[] = [];
  const named = new Map<string, { index: number; kind: string }>();
  lines.forEach((item, i) => {
    const index = i + 1;
    const where = item.source === 'command line' ? '' : ` from ${item.source}`;
    const parsed = parseStep(item.line);
    if (!parsed.ok) {
      const hints = misspeltWordsIn(item.line.replace(/^\S+/, ''));
      problems.push(`step ${index}${where} (${item.line}): ${parsed.error}${hints.length > 0 ? ` ${hints.join(' ')}` : ''}`);
      return;
    }
    const { step } = parsed;
    const evidence = evidenceProblem(step, index, lines.length, named, planned);
    if (evidence !== null) {
      problems.push(`step ${index}${where} (${item.line}): ${evidence}`);
      return;
    }
    if (step.kind === 'open' && !step.target.startsWith('/')) {
      const found = findFeature(step.target);
      if (!found.ok) {
        const hints = misspeltWordsIn(step.target);
        problems.push(
          `step ${index}${where} (${item.line}): ${hints.length > 0 ? `${hints.join(' ')} Each step starts with its own step name. ` : ''}${found.error}`,
        );
        return;
      }
    }
    if (step.kind === 'drop') {
      const isFile = (candidate: string) => existsSync(candidate) && statSync(candidate).isFile();
      const together = step.files.join(' ');
      if (step.files.length > 1 && step.files.some((file) => !isFile(path.resolve(item.base, file))) && isFile(path.resolve(item.base, together))) {
        problems.push(
          `step ${index}${where} (${item.line}): ${together} read as ${step.files.length === 2 ? 'two' : step.files.length} files, but read together they name ${path.resolve(item.base, together)}, which exists. Quote a path that has spaces, such as: drop ${quoteArg(step.label)} "${together}"`,
        );
        planned.push({ ...item, index, step });
        return;
      }
      for (const file of step.files) {
        const full = path.resolve(item.base, file);
        if (!isFile(full)) {
          problems.push(`step ${index}${where} (${item.line}): The file ${full} does not exist. Paths are read from ${item.base}. If the path has spaces, quote it.`);
        } else if (!readable(full)) {
          problems.push(`step ${index}${where} (${item.line}): The file ${full} cannot be read. Check its permissions with: ls -l '${full}'`);
        } else {
          dropped.push(full);
        }
      }
    }
    planned.push({ ...item, index, step });
  });
  return { planned, problems, dropped };
}

function readable(file: string): boolean {
  try {
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

type OtherRun = { ok: true; dir: string; relative: string; record: RunRecord } | { ok: false; error: string };

export function otherRun(given: string, out: string): OtherRun {
  const dir = fromInvocation(given);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return { ok: false, error: `--compare-with names ${dir}, which is not a folder. Give the evidence folder of the other run; if the path has spaces, quote it.` };
  }
  if (path.resolve(dir) === path.resolve(out)) {
    return { ok: false, error: `--compare-with names the folder this run writes to (${dir}), and a run empties its folder first. Give the other run's folder, or choose another --out.` };
  }
  const marker = readMarker(dir);
  if (marker.kind !== 'driver' || !Array.isArray(marker.record.steps)) {
    return { ok: false, error: `${dir} holds no record of a drive run (${RUN_MARKER}), so there is nothing to compare with. Give the --out folder of an earlier run.` };
  }
  const relative = path.relative(out, dir).split(path.sep).join('/');
  return { ok: true, dir, relative, record: JSON.parse(readFileSync(path.join(dir, RUN_MARKER), 'utf8')) as RunRecord };
}

const REFUSED = /ERR_CONNECTION_REFUSED|refused the connection/;

function short(text: string, max = 70): string {
  const flat = text.replace(/\s+/g, ' ');
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
}

function evidenceFile(out: string, file: string): EvidenceFile {
  const relative = path.relative(out, file).split(path.sep).join('/');
  const inside = !relative.startsWith('..') && !path.isAbsolute(relative);
  const entry: EvidenceFile = { path: inside ? relative : file };
  if (/\.(png|jpe?g)$/i.test(file) && existsSync(file)) {
    const size = imageSize(readFileSync(file));
    if (size !== null) entry.image = size;
  }
  return entry;
}

export async function runCommand(options: RunOptions, args: readonly string[], argv: readonly string[] = args): Promise<number> {
  const transcript: string[] = [];
  const say = (line: string) => {
    transcript.push(line);
    process.stdout.write(`${line}\n`);
  };
  const detail = (line: string) => {
    const [first, ...more] = line.split('\n');
    say(`${' '.repeat(STATUS_WIDTH + 1)}${first}`);
    for (const next of more) say(`${' '.repeat(STATUS_WIDTH + 1)}${first.startsWith('| ') ? '|   ' : '  '}${next.trim()}`);
  };
  const usage = (message: string) => {
    process.stderr.write(`${message}\n`);
    return EXIT.usage;
  };

  const read = readStepLines(options, args);
  if (!read.ok) return usage(read.error);
  const { planned, problems, dropped } = preflight(read.lines);
  if (problems.length > 0) {
    return usage(['Nothing ran, because some steps need fixing first:', ...problems.map((p) => `  ${p}`), 'See the steps explained with: npm run drive -- help'].join('\n'));
  }
  const servers = driveServersFor(process.env);
  if (!servers.ok) return usage(servers.error);
  const clock = options.clock === null ? null : parseLocalClock(options.clock);
  if (clock !== null && !clock.ok) return usage(clock.error);

  const out = options.out !== null ? fromInvocation(options.out) : defaultOutFor(runNameFor(read.lines.map((l) => l.line), options.profile, options.files));
  const reads = [...read.files, ...dropped];
  const checked = checkOut(out, reads);
  if (!checked.ok) return usage(checked.error);
  const comparison = options.compareWith === null ? null : otherRun(options.compareWith, out);
  if (comparison !== null && !comparison.ok) return usage(comparison.error);
  let prepared = false;

  const policy = loadPolicy({ ...readLoad(), ci: !!process.env.CI, env: process.env });
  const load = loadLine(policy);
  const server = serverFor(servers, options.profile);
  const treeState = readTreeState(DRIVE_TREE);
  let handle: ServerHandle | null = null;
  let session: Session | null = null;
  const records: StepRecord[] = planned.map((p) => ({
    index: p.index,
    line: p.line,
    kind: p.step.kind,
    expectation: isExpectation(p.step),
    source: p.source,
    result: 'not run',
    summary: '',
    details: [],
    files: [],
  }));
  const record: RunRecord = {
    driver: DRIVER_MARK,
    result: 'running',
    error: null,
    claim: options.claim,
    command: commandLine(argv, process.env),
    cwd: invocationDir(),
    profile: options.profile,
    clock: options.clock,
    tree: DRIVE_TREE,
    treeState,
    server: null,
    console: null,
    load: load.line,
    network: null,
    startedAt: new Date().toISOString(),
    tookSeconds: null,
    keepGoing: options.keepGoing,
    stoppedAt: null,
    failedExpectations: [],
    steps: records,
    replay: null,
    video: null,
  };
  let exitCode: number = EXIT.passed;
  let finished = false;
  let crash: string | null = null;
  let stopReason: string | null = null;
  let ending = '';

  const stopCommand = `${process.env.DRIVE_PORT_BASE ? `DRIVE_PORT_BASE=${servers.base} ` : ''}npm run drive -- stop`;
  const me = { pid: process.pid, keep: options.keep };
  const release = takeLease(leaseDirFor(server), me);
  let left = false;
  const leaveServer = async (): Promise<string> => {
    if (left) return '';
    left = true;
    release();
    if (handle === null) return '';
    const plan = endPlan({ me, started: handle.started, others: liveLeases(leaseDirFor(server), process.pid), owner: readOwner(ownerFileFor(server)) });
    if (plan.action === 'stop') {
      if (handle.started && handle.leaderPid !== null) {
        await stopGroup(handle.leaderPid, server);
        forgetOwner(server);
      } else {
        const problem = await stopByStamp(server, handle.stamp);
        if (problem !== null) return ` ${problem}`;
      }
    }
    return ` ${endText(plan, handle.started, options.profile, server.port, stopCommand)}`;
  };

  let reached: number | null = null;
  let interruption: number | null = null;
  let endedBy: NodeJS.Signals | null = null;
  let endedAt = 0;
  let browserReady = false;
  let startingLeader: number | null = null;
  let leavingUnrecorded: Promise<void> | null = null;
  const how = () => signalText(endedBy ?? 'SIGINT');
  const interrupted = (signal: NodeJS.Signals) => {
    if (endedBy !== null) {
      if (Date.now() - endedAt < SIGNAL_ECHO_MS) return;
      process.exit(EXIT.interrupted);
    }
    endedBy = signal;
    endedAt = Date.now();
    interruption = reached ?? 1;
    if (handle === null) {
      const leader = startingLeader;
      process.stderr.write(
        `\nInterrupted ${how()} before the dev server was ready. Nothing was recorded: the evidence folder was left as it was, so a record already in it is from an earlier run.${leader !== null ? ' Stopping the dev server this run was starting, then leaving.' : ''}\n`,
      );
      process.on('uncaughtException', () => undefined);
      leavingUnrecorded = (async () => {
        await leaveServer().catch(() => '');
        if (leader === null) return;
        const stopped = await stopGroup(leader, server).catch(() => false);
        forgetOwner(server);
        if (!stopped) process.stderr.write(`The dev server this run was starting could not be signalled; if it is up, end it with: ${stopCommand}\n`);
      })()
        .catch(() => undefined)
        .then(() => leaveAtOnce(EXIT.interrupted));
      return;
    }
    process.stderr.write(
      `\nInterrupted ${how()}${reached !== null ? ` at step ${reached}` : ' before the first step'}. Closing the browser, writing the record and the evidence page, and leaving or stopping the server as at any other end. Press Ctrl-C again, a second or more from now, to leave at once without them.\n`,
    );
    if (browserReady && session !== null) void session.close().catch(() => null);
  };
  outputMayClose();
  for (const signal of ENDING_SIGNALS) process.on(signal, interrupted);

  const writeRecords = (): void => {
    record.result = resultOf({ finished, exitCode, crash, interrupted: endedBy !== null, anyRan: records.some((r) => r.result !== 'not run') });
    record.error = crash ?? stopReason;
    record.server = handle === null ? null : { url: server.url, started: handle.started, head: handle.stamp.head };
    for (const [name, content] of recordFiles(record, transcript)) writeFileSync(path.join(out, name), content);
  };

  const reusedText = (h: ServerHandle): string => {
    if (h.started) return `started now, pid ${h.stamp.pid}`;
    if (h.owner === null) return `reused, pid ${h.stamp.pid}, started by a run the driver has no record of`;
    const still = liveLeases(leaseDirFor(server), process.pid).some((l) => l.pid === h.owner?.pid) ? ', still going' : '';
    return `reused, pid ${h.stamp.pid}, started by run pid ${h.owner.pid}${h.owner.keep ? ' with --keep' : ''}${still}`;
  };

  const started = Date.now();
  try {
    handle = await ensureServer(server, servers.base, options.keep, (leader) => {
      startingLeader = leader;
    });
    if (endedBy !== null) throw new DriveEnvironmentError('interrupted before the dev server was ready');
    const ready = prepareOut(out, reads);
    if (!ready.ok) throw new DriveEnvironmentError(ready.error);
    prepared = true;
    const copies = copyDroppedFiles(out, dropped);
    writeFileSync(path.join(out, REPLAY_FILE), replayText(planned, copies, options, out));
    writeFileSync(path.join(out, COMMAND_FILE), `${record.command}\n\nRun from: ${record.cwd}\n`);
    record.replay = REPLAY_FILE;
    const clockText = options.clock === null ? 'real clock' : `clock ${options.clock}`;
    say(`${'drive'.padEnd(STATUS_WIDTH)} ${options.profile} profile on ${server.url} (${reusedText(handle)}), ${clockText}, evidence in ${shown(out)}`);
    say(`${'tree'.padEnd(STATUS_WIDTH)} ${DRIVE_TREE} ${treeText(treeState, handle.stamp.head)}`);
    say(`${'load'.padEnd(STATUS_WIDTH)} ${load.line}`);
    if (ready.left.length > 0) {
      say(`${'note'.padEnd(STATUS_WIDTH)} the evidence folder also holds files the driver did not write, left as they were: ${ready.left.join(', ')}`);
    }
    if (options.claim !== null) say(`${'claim'.padEnd(STATUS_WIDTH)} ${options.claim}`);
    session = new Session({
      baseUrl: server.url,
      out,
      profile: options.profile,
      clock: clock !== null && clock.ok ? clock.date : null,
      headed: options.headed,
      video: options.video,
      timeoutMs: options.timeoutSeconds * 1000 * load.factor,
      expectMs: EXPECT_TIMEOUT_MS * load.factor,
      bootMs: BOOT_TIMEOUT_MS * load.factor,
      answerMs: ANSWER_TIMEOUT_MS * load.factor,
      allowNetwork: options.allowNetwork,
    });
    await session.start();
    browserReady = true;
    let passedCount = 0;
    let serverGone = false;
    const indexWidth = String(planned.length).length;
    for (const item of planned) {
      const number = String(item.index).padStart(indexWidth);
      reached = item.index;
      if (interruption !== null) {
        interruption = item.index;
        break;
      }
      const outcome: StepOutcome = await session.run(item.step, item.index, item.base);
      const step = records[item.index - 1];
      if (interruption !== null) {
        interruption = item.index;
        step.result = 'interrupted';
        step.summary = `interrupted ${how()} while this step ran, so its outcome is unknown`;
        say(`${'stop'.padEnd(STATUS_WIDTH)} ${number}  ${short(item.line)}  ->  ${step.summary}`);
        break;
      }
      step.files = (outcome.files ?? []).map((file) => evidenceFile(out, file));
      step.details = outcome.details ?? [];
      step.warnings = [...(outcome.warnings ?? [])];
      const warn = (warnings: readonly string[] = []) => {
        for (const warning of warnings) say(`${'warn'.padEnd(STATUS_WIDTH)} ${number}  ${warning}`);
      };
      if (outcome.ok) {
        passedCount += 1;
        step.result = 'passed';
        step.summary = outcome.summary;
        say(`${'ok'.padEnd(STATUS_WIDTH)} ${number}  ${short(item.line)}  ->  ${outcome.summary}`);
        warn(outcome.warnings);
        if (!(options.quiet && QUIET_KINDS.has(item.step.kind))) for (const line of outcome.details ?? []) detail(`| ${line}`);
        continue;
      }
      step.result = 'failed';
      step.summary = outcome.problem;
      step.next = outcome.next;
      say(`${'fail'.padEnd(STATUS_WIDTH)} ${number}  ${short(item.line)}  ->  ${outcome.problem}`);
      warn(outcome.warnings);
      for (const line of outcome.details ?? []) detail(`- ${line}`);
      detail(`next: ${outcome.next}`);
      if (REFUSED.test(outcome.problem) && (await probe(server)).kind === 'free') {
        serverGone = true;
        exitCode = EXIT.environment;
        stopReason = `the dev server on port ${server.port} went away during step ${item.index}`;
        record.stoppedAt = item.index;
        ending = `${'stop'.padEnd(STATUS_WIDTH)} ${stopReason}, so the run stopped after ${passedCount} passed. Another run or npm run drive -- stop may have ended it; run again once that is done.`;
        break;
      }
      const evidence = await session.failureEvidence(item.index);
      step.failure = {
        at: evidence.at,
        where: evidence.where,
        screenshot: evidence.screenshot !== null ? evidenceFile(out, evidence.screenshot) : null,
        snapshot: evidence.snapshotFile !== null ? evidenceFile(out, evidence.snapshotFile).path : null,
        excerpt: evidence.excerpt,
        outlined: evidence.outlined,
        ...(evidence.scrolledForShot === undefined ? {} : { scrolledForShot: evidence.scrolledForShot }),
      };
      detail(`what the page shows instead (${evidence.where} at ${evidence.at}):`);
      for (const line of evidence.excerpt) detail(`| ${line}`);
      detail(evidence.screenshot !== null ? `failure screenshot: ${shown(evidence.screenshot)}${failureShotNote(evidence)}` : 'failure screenshot: the page could not be captured');
      step.warnings.push(...(evidence.warnings ?? []));
      warn(evidence.warnings);
      exitCode = EXIT.failed;
      if (options.keepGoing && isExpectation(item.step)) {
        record.failedExpectations.push(item.index);
        detail('--keep-going: this expectation failed; the run goes on to the next step.');
        continue;
      }
      if (isExpectation(item.step)) record.failedExpectations.push(item.index);
      record.stoppedAt = item.index;
      ending = `${'stop'.padEnd(STATUS_WIDTH)} step ${item.index} of ${planned.length} failed after ${passedCount} passed.`;
      break;
    }
    finished = !serverGone && interruption === null;
    const took = Math.round((Date.now() - started) / 100) / 10;
    record.tookSeconds = took;
    if (interruption !== null) {
      exitCode = EXIT.interrupted;
      stopReason = `interrupted at step ${interruption}`;
      record.stoppedAt = interruption;
      const passedSoFar = records.filter((r) => r.result === 'passed').length;
      ending = `${'stop'.padEnd(STATUS_WIDTH)} interrupted ${how()} at step ${interruption} of ${planned.length}, after ${passedSoFar} passed; the record says did not finish.`;
    }
    const failedList = record.failedExpectations.map((i) => `step ${i} (${short(planned[i - 1].line, 50)})`).join(', ');
    if (serverGone || interruption !== null) {
      if (record.failedExpectations.length > 0) ending = `${ending} Expectations that failed before it: ${failedList}.`;
    } else if (exitCode === EXIT.passed) {
      const warned = records.filter((r) => (r.warnings ?? []).length > 0).map((r) => r.index);
      const warnedText = warned.length > 0 ? ` Read the warning${warned.length === 1 ? '' : 's'} on step${warned.length === 1 ? '' : 's'} ${warned.join(', ')}.` : '';
      ending = `${'done'.padEnd(STATUS_WIDTH)} ${planned.length} ${planned.length === 1 ? 'step' : 'steps'} passed in ${took} s.${warnedText}`;
    } else if (record.stoppedAt === null) {
      const count = record.failedExpectations.length;
      ending = `${'done'.padEnd(STATUS_WIDTH)} ${planned.length} steps ran in ${took} s; ${count} ${count === 1 ? 'expectation' : 'expectations'} failed: ${failedList}.`;
    } else if (options.keepGoing && record.failedExpectations.length > 0) {
      ending = `${ending} Expectations that failed before it: ${failedList}.`;
    }
  } catch (error) {
    if (endedBy !== null && !prepared) {
      exitCode = EXIT.interrupted;
    } else if (interruption !== null) {
      exitCode = EXIT.interrupted;
      stopReason = `interrupted at step ${interruption}`;
      record.stoppedAt = interruption;
      ending = `${'stop'.padEnd(STATUS_WIDTH)} interrupted ${how()} before step ${interruption} could run; the record says did not finish.`;
    } else if (!(error instanceof DriveEnvironmentError)) {
      crash = error instanceof Error ? error.message.split('\n')[0] : String(error);
      ending = `${'stop'.padEnd(STATUS_WIDTH)} the driver stopped on an unexpected problem${prepared ? `; ${shown(out)} records it as a driver error` : ''}.`;
      throw error;
    } else {
      process.stderr.write(`${error.message}\n`);
      exitCode = EXIT.environment;
      ending = `${'stop'.padEnd(STATUS_WIDTH)} nothing ran${prepared ? '' : `, and ${shown(out)} was left as it was`}.`;
    }
  } finally {
    if (endedBy !== null && !prepared) await leavingUnrecorded;
    else await endRun();
  }
  return exitCode;

  async function endRun(): Promise<void> {
    if (session !== null && prepared) {
      const summary = session.consoleSummary();
      writeFileSync(path.join(out, CONSOLE_FILE), summary.lines.length > 0 ? `${summary.lines.join('\n')}\n` : '');
      record.console = { errors: summary.errors, warnings: summary.warnings, pageErrors: summary.pageErrors, leftOut: summary.leftOut, file: CONSOLE_FILE };
      say(`${'console'.padEnd(STATUS_WIDTH)} ${summary.text}, saved ${shown(path.join(out, CONSOLE_FILE))}`);
      record.network = session.networkSummary();
      say(`${'network'.padEnd(STATUS_WIDTH)} ${networkLine(record.network)}`);
      const ended = await session.endHolds().catch(() => null);
      if (ended !== null) {
        const texts = ended.texts.map((text) => `"${text}"`).join(' or ');
        const count = ended.released.length;
        const what = count > 0 ? `let ${count} held ${count === 1 ? 'request' : 'requests'} go (${ended.released.join(', ')}) and ended it` : 'ended it; nothing was held then';
        say(`${'hold'.padEnd(STATUS_WIDTH)} the run ended with a hold on ${texts}, so the driver ${what}`);
      }
      const holds = session.holdsRecord();
      if (holds !== null) record.holds = holds;
    }
    const closing = session !== null ? session.close().catch(() => null) : Promise.resolve(null);
    const waited = new AbortController();
    const video = endedBy !== null ? await Promise.race([closing, sleep(INTERRUPTED_CLOSE_WAIT_MS, null, { signal: waited.signal }).catch(() => null)]) : await closing;
    waited.abort();
    const serverNote = await leaveServer().catch((problem: unknown) => ` The server could not be stopped: ${problem instanceof Error ? problem.message : String(problem)}`);
    if (interruption !== null && exitCode !== EXIT.interrupted && crash === null) {
      const last = records.filter((r) => r.result !== 'not run').at(-1)?.index ?? planned.length;
      exitCode = EXIT.interrupted;
      finished = false;
      stopReason = `interrupted after step ${last} of ${planned.length}, while the run was ending`;
      ending = `${'stop'.padEnd(STATUS_WIDTH)} interrupted ${how()} after step ${last} of ${planned.length}, while the run was ending; the record says did not finish, and each step keeps the result it had.`;
    }
    if (video !== null) record.video = path.relative(out, video);
    const videoNote = video !== null ? ` Video: ${shown(video)}.` : '';
    const reportNote = prepared ? ` Evidence in ${shown(out)}; read it as a page: ${shown(path.join(out, REPORT_FILE))}.` : '';
    const compareNote = prepared && comparison !== null && comparison.ok ? ` Side by side with ${shown(comparison.dir)}: ${shown(path.join(out, COMPARE_FILE))}.` : '';
    say(`${ending}${reportNote}${compareNote}${videoNote}${serverNote}`);
    if (prepared) {
      if (comparison !== null && comparison.ok) record.compareWith = comparison.relative;
      writeRecords();
      if (comparison !== null && comparison.ok) writeFileSync(path.join(out, COMPARE_FILE), compareHtml(record, comparison.record, comparison.relative));
    }
    if (endedBy === null) for (const signal of ENDING_SIGNALS) process.removeListener(signal, interrupted);
    else if (crash === null) await leaveAtOnce(exitCode);
  }
}
