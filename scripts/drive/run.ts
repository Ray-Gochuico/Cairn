import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadPolicy, readLoad } from '../../e2e/load-guard';
import type { RunOptions } from './args';
import { parseLocalClock } from './clock';
import {
  COMMAND_FILE,
  REPLAY_FILE,
  REPORT_FILE,
  RUN_MARKER,
  checkOut,
  commandLine,
  copyDroppedFiles,
  defaultOutFor,
  prepareOut,
  replayText,
  runNameFor,
} from './evidence';
import { findFeature } from './feature-format';
import { EXIT } from './help';
import { imageSize } from './image-size';
import { loadLine } from './load';
import { reportHtml, type EvidenceFile, type RunRecord, type StepRecord } from './report';
import { DriveEnvironmentError, ensureServer, stopGroup, type ServerHandle } from './server';
import { driveServersFor, serverFor } from './server-plan';
import { BOOT_TIMEOUT_MS, EXPECT_TIMEOUT_MS, Session, type StepOutcome } from './session';
import { groupStepArgs, isExpectation, misspeltWordsIn, parseStep, parseStepFile, type Step } from './steps';
import { DRIVE_TREE, fromInvocation, invocationDir, shown } from './tree';

interface StepSource {
  line: string;
  base: string;
  source: string;
}

interface PlannedStep extends StepSource {
  index: number;
  step: Step;
}

const STATUS_WIDTH = 6;
const QUIET_KINDS: ReadonlySet<string> = new Set(['snapshot', 'db', 'console']);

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
      return { ok: false, error: `The steps file ${file} does not exist. Paths are read from ${invocationDir()}.` };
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

function preflight(lines: readonly StepSource[]): { planned: PlannedStep[]; problems: string[]; dropped: string[] } {
  const planned: PlannedStep[] = [];
  const problems: string[] = [];
  const dropped: string[] = [];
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
      for (const file of step.files) {
        const full = path.resolve(item.base, file);
        if (!existsSync(full) || !statSync(full).isFile()) {
          problems.push(`step ${index}${where} (${item.line}): The file ${full} does not exist. Paths are read from ${item.base}.`);
        } else {
          dropped.push(full);
        }
      }
    }
    planned.push({ ...item, index, step });
  });
  return { planned, problems, dropped };
}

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
  let prepared = false;

  const policy = loadPolicy({ ...readLoad(), ci: !!process.env.CI, env: process.env });
  const load = loadLine(policy);
  const server = serverFor(servers, options.profile);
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
    result: 'running',
    claim: options.claim,
    command: commandLine(argv, process.env),
    cwd: invocationDir(),
    profile: options.profile,
    clock: options.clock,
    tree: DRIVE_TREE,
    server: null,
    load: load.line,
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
  let ending = '';

  const stopCommand = `${process.env.DRIVE_PORT_BASE ? `DRIVE_PORT_BASE=${servers.base} ` : ''}npm run drive -- stop`;
  const stopStarted = async (): Promise<string> => {
    if (handle === null) return '';
    if (!handle.started) return ` The ${options.profile} server on port ${server.port} was already running from an earlier --keep run, so it stays up; stop it with: ${stopCommand}`;
    if (options.keep) return ` The ${options.profile} server stays up on port ${server.port} for the next run; stop it with: ${stopCommand}`;
    if (handle.leaderPid !== null) await stopGroup(handle.leaderPid, server);
    return ` Stopped the ${options.profile} server it started.`;
  };

  const interrupted = async () => {
    process.stderr.write('\nInterrupted. Closing the browser and the server the driver started.\n');
    await session?.close().catch(() => null);
    if (handle?.started && !options.keep && handle.leaderPid !== null) await stopGroup(handle.leaderPid, server);
    process.exit(130);
  };
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);

  const writeRecords = (): void => {
    record.result = exitCode === EXIT.passed ? 'passed' : exitCode === EXIT.failed ? 'failed' : 'did not start';
    record.server = handle === null ? null : { url: server.url, started: handle.started, head: handle.stamp.head };
    writeFileSync(path.join(out, 'transcript.txt'), `${transcript.join('\n')}\n`);
    writeFileSync(path.join(out, RUN_MARKER), `${JSON.stringify(record, null, 2)}\n`);
    writeFileSync(path.join(out, REPORT_FILE), reportHtml(record));
  };

  const started = Date.now();
  try {
    handle = await ensureServer(server, servers.base);
    const ready = prepareOut(out, reads);
    if (!ready.ok) throw new DriveEnvironmentError(ready.error);
    prepared = true;
    const copies = copyDroppedFiles(out, dropped);
    writeFileSync(path.join(out, REPLAY_FILE), replayText(planned, copies, options, out));
    writeFileSync(path.join(out, COMMAND_FILE), `${record.command}\n\nRun from: ${record.cwd}\n`);
    record.replay = REPLAY_FILE;
    const how = handle.started ? `started now, pid ${handle.stamp.pid}` : `reused, pid ${handle.stamp.pid}`;
    const clockText = options.clock === null ? 'real clock' : `clock ${options.clock}`;
    say(`${'drive'.padEnd(STATUS_WIDTH)} ${options.profile} profile on ${server.url} (${how}), ${clockText}, evidence in ${shown(out)}`);
    say(`${'load'.padEnd(STATUS_WIDTH)} ${load.line}`);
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
    });
    await session.start();
    let passedCount = 0;
    const indexWidth = String(planned.length).length;
    for (const item of planned) {
      const number = String(item.index).padStart(indexWidth);
      const outcome: StepOutcome = await session.run(item.step, item.index, item.base);
      const step = records[item.index - 1];
      step.files = (outcome.files ?? []).map((file) => evidenceFile(out, file));
      if (outcome.ok) {
        passedCount += 1;
        step.result = 'passed';
        step.summary = outcome.summary;
        step.details = outcome.details ?? [];
        say(`${'ok'.padEnd(STATUS_WIDTH)} ${number}  ${short(item.line)}  ->  ${outcome.summary}`);
        if (!(options.quiet && QUIET_KINDS.has(item.step.kind))) for (const line of outcome.details ?? []) detail(`| ${line}`);
        continue;
      }
      step.result = 'failed';
      step.summary = outcome.problem;
      step.next = outcome.next;
      say(`${'fail'.padEnd(STATUS_WIDTH)} ${number}  ${short(item.line)}  ->  ${outcome.problem}`);
      detail(`next: ${outcome.next}`);
      const evidence = await session.failureEvidence(item.index);
      step.failure = {
        at: evidence.at,
        where: evidence.where,
        screenshot: evidence.screenshot !== null ? evidenceFile(out, evidence.screenshot) : null,
        snapshot: evidence.snapshotFile !== null ? evidenceFile(out, evidence.snapshotFile).path : null,
      };
      step.details = evidence.excerpt;
      detail(`what the page shows instead (${evidence.where} at ${evidence.at}):`);
      for (const line of evidence.excerpt) detail(`| ${line}`);
      detail(evidence.screenshot !== null ? `failure screenshot: ${shown(evidence.screenshot)}` : 'failure screenshot: the page could not be captured');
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
    const took = Math.round((Date.now() - started) / 100) / 10;
    record.tookSeconds = took;
    const failedList = record.failedExpectations.map((i) => `step ${i} (${short(planned[i - 1].line, 50)})`).join(', ');
    if (exitCode === EXIT.passed) {
      ending = `${'done'.padEnd(STATUS_WIDTH)} ${planned.length} ${planned.length === 1 ? 'step' : 'steps'} passed in ${took} s.`;
    } else if (record.stoppedAt === null) {
      const count = record.failedExpectations.length;
      ending = `${'done'.padEnd(STATUS_WIDTH)} ${planned.length} steps ran in ${took} s; ${count} ${count === 1 ? 'expectation' : 'expectations'} failed: ${failedList}.`;
    } else if (options.keepGoing && record.failedExpectations.length > 0) {
      ending = `${ending} Expectations that failed before it: ${failedList}.`;
    }
  } catch (error) {
    if (!(error instanceof DriveEnvironmentError)) throw error;
    process.stderr.write(`${error.message}\n`);
    exitCode = EXIT.environment;
    ending = `${'stop'.padEnd(STATUS_WIDTH)} nothing ran${prepared ? '' : `, and ${shown(out)} was left as it was`}.`;
  } finally {
    const video = session !== null ? await session.close().catch(() => null) : null;
    const serverNote = await stopStarted();
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGTERM', interrupted);
    if (video !== null) record.video = path.relative(out, video);
    const videoNote = video !== null ? ` Video: ${shown(video)}.` : '';
    const reportNote = prepared ? ` Evidence in ${shown(out)}; read it as a page: ${shown(path.join(out, REPORT_FILE))}.` : '';
    say(`${ending}${reportNote}${videoNote}${serverNote}`);
    if (prepared) writeRecords();
  }
  return exitCode;
}
