import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RunOptions } from './args';
import { parseLocalClock } from './clock';
import { RUN_MARKER, checkOut, defaultOutFor, prepareOut, runNameFor } from './evidence';
import { FEATURE_BY_ID } from './feature-map';
import { EXIT } from './help';
import { DriveEnvironmentError, ensureServer, stopGroup, type ServerHandle } from './server';
import { driveServersFor, serverFor } from './server-plan';
import { Session, type StepOutcome } from './session';
import { closestName, groupStepArgs, parseStep, parseStepFile, type Step } from './steps';
import { fromInvocation, invocationDir, shown } from './tree';

interface PlannedStep {
  index: number;
  line: string;
  step: Step;
}

interface StepRecord {
  index: number;
  line: string;
  result: 'passed' | 'failed' | 'not run';
  summary: string;
}

const STATUS_WIDTH = 6;

function readStepLines(options: RunOptions, args: readonly string[]): { ok: true; lines: string[] } | { ok: false; error: string } {
  const lines: string[] = [];
  if (options.file !== null) {
    if (options.file === '-') {
      lines.push(...parseStepFile(readFileSync(0, 'utf8')));
    } else {
      const file = fromInvocation(options.file);
      if (!existsSync(file) || !statSync(file).isFile()) {
        return { ok: false, error: `The steps file ${file} does not exist. Paths are read from ${invocationDir()}.` };
      }
      lines.push(...parseStepFile(readFileSync(file, 'utf8')));
    }
  }
  const grouped = groupStepArgs(args);
  if (!grouped.ok) return { ok: false, error: grouped.error };
  lines.push(...grouped.lines);
  if (lines.length === 0) return { ok: false, error: 'There are no steps to run. Give steps on the command line or in the --file.' };
  return { ok: true, lines };
}

function preflight(lines: readonly string[]): { planned: PlannedStep[]; problems: string[] } {
  const planned: PlannedStep[] = [];
  const problems: string[] = [];
  lines.forEach((line, i) => {
    const index = i + 1;
    const parsed = parseStep(line);
    if (!parsed.ok) {
      problems.push(`step ${index} (${line}): ${parsed.error}`);
      return;
    }
    const { step } = parsed;
    if (step.kind === 'open' && !step.target.startsWith('/') && !FEATURE_BY_ID.has(step.target)) {
      const near = closestName(step.target, [...FEATURE_BY_ID.keys()]);
      problems.push(
        `step ${index} (${line}): No feature has the id "${step.target}".${near ? ` Did you mean ${near}?` : ''} List the ids with: npm run drive -- features`,
      );
      return;
    }
    if (step.kind === 'drop') {
      for (const file of step.files) {
        const full = fromInvocation(file);
        if (!existsSync(full) || !statSync(full).isFile()) {
          problems.push(`step ${index} (${line}): The file ${full} does not exist. Paths are read from ${invocationDir()}.`);
        }
      }
    }
    planned.push({ index, line, step });
  });
  return { planned, problems };
}

function short(text: string, max = 70): string {
  const flat = text.replace(/\s+/g, ' ');
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
}

export async function runCommand(options: RunOptions, args: readonly string[]): Promise<number> {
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
  const { planned, problems } = preflight(read.lines);
  if (problems.length > 0) {
    return usage(['Nothing ran, because some steps need fixing first:', ...problems.map((p) => `  ${p}`), 'See the steps explained with: npm run drive -- help'].join('\n'));
  }
  const servers = driveServersFor(process.env);
  if (!servers.ok) return usage(servers.error);
  const clock = options.clock === null ? null : parseLocalClock(options.clock);
  if (clock !== null && !clock.ok) return usage(clock.error);

  const out = options.out !== null ? fromInvocation(options.out) : defaultOutFor(runNameFor(read.lines, options.profile, options.file));
  const checked = checkOut(out);
  if (!checked.ok) return usage(checked.error);
  let prepared = false;

  const server = serverFor(servers, options.profile);
  let handle: ServerHandle | null = null;
  let session: Session | null = null;
  const records: StepRecord[] = planned.map((p) => ({ index: p.index, line: p.line, result: 'not run', summary: '' }));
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
    writeFileSync(path.join(out, 'transcript.txt'), `${transcript.join('\n')}\n`);
    writeFileSync(
      path.join(out, RUN_MARKER),
      `${JSON.stringify(
        {
          result: exitCode === EXIT.passed ? 'passed' : exitCode === EXIT.failed ? 'failed' : 'did not start',
          profile: options.profile,
          clock: options.clock,
          server: handle === null ? null : { url: server.url, started: handle.started, head: handle.stamp.head },
          steps: records,
        },
        null,
        2,
      )}\n`,
    );
  };

  try {
    handle = await ensureServer(server, servers.base);
    const ready = prepareOut(out);
    if (!ready.ok) throw new DriveEnvironmentError(ready.error);
    prepared = true;
    const how = handle.started ? `started now, pid ${handle.stamp.pid}` : `reused, pid ${handle.stamp.pid}`;
    const clockText = options.clock === null ? 'real clock' : `clock ${options.clock}`;
    say(`${'drive'.padEnd(STATUS_WIDTH)} ${options.profile} profile on ${server.url} (${how}), ${clockText}, evidence in ${shown(out)}`);
    session = new Session({
      baseUrl: server.url,
      out,
      profile: options.profile,
      clock: clock !== null && clock.ok ? clock.date : null,
      headed: options.headed,
      video: options.video,
      timeoutMs: options.timeoutSeconds * 1000,
    });
    await session.start();
    const started = Date.now();
    let passedCount = 0;
    const indexWidth = String(planned.length).length;
    for (const item of planned) {
      const number = String(item.index).padStart(indexWidth);
      const outcome: StepOutcome = await session.run(item.step, item.index);
      const record = records[item.index - 1];
      if (outcome.ok) {
        passedCount += 1;
        record.result = 'passed';
        record.summary = outcome.summary;
        say(`${'ok'.padEnd(STATUS_WIDTH)} ${number}  ${short(item.line)}  ->  ${outcome.summary}`);
        for (const line of outcome.details ?? []) detail(`| ${line}`);
        continue;
      }
      record.result = 'failed';
      record.summary = outcome.problem;
      say(`${'fail'.padEnd(STATUS_WIDTH)} ${number}  ${short(item.line)}  ->  ${outcome.problem}`);
      detail(`next: ${outcome.next}`);
      const evidence = await session.failureEvidence(item.index);
      detail(`what the page shows instead (${evidence.where} at ${evidence.at}):`);
      for (const line of evidence.excerpt) detail(`| ${line}`);
      detail(evidence.screenshot !== null ? `failure screenshot: ${shown(evidence.screenshot)}` : 'failure screenshot: the page could not be captured');
      exitCode = EXIT.failed;
      ending = `${'stop'.padEnd(STATUS_WIDTH)} step ${item.index} of ${planned.length} failed after ${passedCount} passed.`;
      break;
    }
    if (exitCode === EXIT.passed) {
      const took = Math.round((Date.now() - started) / 100) / 10;
      ending = `${'done'.padEnd(STATUS_WIDTH)} ${planned.length} ${planned.length === 1 ? 'step' : 'steps'} passed in ${took} s.`;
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
    const videoNote = video !== null ? ` Video: ${shown(video)}.` : '';
    say(`${ending}${prepared ? ` Evidence in ${shown(out)}.` : ''}${videoNote}${serverNote}`);
    if (prepared) writeRecords();
  }
  return exitCode;
}
