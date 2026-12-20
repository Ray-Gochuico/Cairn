import { leftOutText } from './console-noise';
import { COMMAND_FILE, COMPARE_FILE, REPORT_FILE, RUN_MARKER, TRANSCRIPT_FILE } from './evidence';
import { networkLine, type NetworkSummary } from './network';
import { treeText, type TreeState } from './tree-state';

export interface EvidenceFile {
  path: string;
  image?: { width: number; height: number };
}

export interface StepRecord {
  index: number;
  line: string;
  kind: string;
  expectation: boolean;
  source: string;
  result: 'passed' | 'failed' | 'not run' | 'interrupted';
  summary: string;
  next?: string;
  details: string[];
  warnings?: string[];
  files: EvidenceFile[];
  failure?: { at: string; where: string; screenshot: EvidenceFile | null; snapshot: string | null; excerpt: string[]; outlined?: string | null; scrolledForShot?: boolean };
}

export interface ConsoleCounts {
  errors: number;
  warnings: number;
  pageErrors: number;
  leftOut?: number;
  file: string | null;
}

export interface HeldRequest {
  address: string;
  heldAt: number;
  end: 'held' | 'released' | 'given up' | 'left behind' | 'released when the run ended';
  endedAt: number | null;
}

export interface HoldsRecord {
  texts: string[];
  requests: HeldRequest[];
  endedWithRun: boolean;
}

export type RunResult = 'running' | 'passed' | 'failed' | 'did not start' | 'did not finish' | 'driver error';

export interface RunRecord {
  driver: string;
  result: RunResult;
  error: string | null;
  claim: string | null;
  command: string;
  cwd: string;
  profile: string;
  clock: string | null;
  tree: string;
  treeState: TreeState | null;
  server: { url: string; started: boolean; head: string | null } | null;
  console: ConsoleCounts | null;
  load: string | null;
  network: NetworkSummary | null;
  holds?: HoldsRecord | null;
  startedAt: string;
  tookSeconds: number | null;
  keepGoing: boolean;
  stoppedAt: number | null;
  failedExpectations: number[];
  steps: StepRecord[];
  replay: string | null;
  video: string | null;
  compareWith?: string | null;
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const href = (file: string): string => file.split('/').map(encodeURIComponent).join('/');

const STYLE = `
:root { color-scheme: light dark; --bg: #fbfaf8; --fg: #1d1d1b; --muted: #5b5a56; --line: #dedbd4; --card: #ffffff;
  --ok: #1d6b34; --ok-bg: #e8f3ea; --bad: #a3231b; --bad-bg: #fbeae8; --idle: #6b6a66; --idle-bg: #efede8; --code: #f1efea; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #151514; --fg: #ecebe7; --muted: #a9a7a1; --line: #3a3936; --card: #1e1e1c;
    --ok: #8fd19e; --ok-bg: #1d3323; --bad: #f2a29b; --bad-bg: #3d1f1c; --idle: #a9a7a1; --idle-bg: #2a2a27; --code: #2a2a27; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
main { max-width: 1100px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 1.5rem; margin: 0 0 4px; }
h2 { font-size: 1.1rem; margin: 32px 0 8px; }
.verdict { font-weight: 600; margin: 0 0 16px; }
.verdict.passed { color: var(--ok); } .verdict.failed, .verdict.stopped { color: var(--bad); }
.bad { color: var(--bad); font-weight: 600; }
dl.facts { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
dl.facts dt { color: var(--muted); } dl.facts dd { margin: 0; overflow-wrap: anywhere; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85rem; }
code { background: var(--code); padding: 1px 4px; border-radius: 4px; overflow-wrap: anywhere; }
pre { background: var(--code); padding: 8px 10px; border-radius: 6px; overflow-x: auto; margin: 6px 0; white-space: pre-wrap; overflow-wrap: anywhere; }
ul.seen { padding-left: 0; list-style: none; margin: 0; }
ul.seen li { padding: 4px 0; border-bottom: 1px solid var(--line); }
ol.steps { list-style: none; padding: 0; margin: 0; }
ol.steps > li { background: var(--card); border: 1px solid var(--line); border-left-width: 5px; border-radius: 6px; padding: 10px 12px; margin: 10px 0; }
ol.steps > li.passed { border-left-color: var(--ok); } ol.steps > li.failed { border-left-color: var(--bad); background: var(--bad-bg); } ol.steps > li.not-run { border-left-color: var(--idle); opacity: 0.8; }
.badge { display: inline-block; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; padding: 1px 6px; border-radius: 4px; margin-right: 6px; }
.badge.passed { color: var(--ok); background: var(--ok-bg); } .badge.failed { color: var(--bad); background: var(--card); border: 1px solid var(--bad); } .badge.not-run { color: var(--idle); background: var(--idle-bg); }
.number { color: var(--muted); margin-right: 6px; font-variant-numeric: tabular-nums; }
.did { margin: 6px 0 2px; } .saw { margin: 2px 0; } .next { margin: 2px 0; color: var(--bad); } .warn { margin: 2px 0; font-weight: 600; }
.label { color: var(--muted); font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; margin-right: 6px; }
figure { margin: 10px 0 4px; } figure img { max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: 4px; display: block; background: #fff; }
figcaption { color: var(--muted); font-size: 0.85rem; margin-top: 4px; }
.files a { margin-right: 12px; }
a { color: inherit; }
`;

export interface RunEnding {
  finished: boolean;
  exitCode: number;
  crash: string | null;
  interrupted: boolean;
  anyRan: boolean;
}

export function resultOf(end: RunEnding): RunResult {
  if (end.crash !== null) return 'driver error';
  if (end.interrupted) return 'did not finish';
  if (!end.finished) return end.anyRan ? 'did not finish' : 'did not start';
  return end.exitCode === 0 ? 'passed' : 'failed';
}

export function verdictOf(record: RunRecord): { cls: string; text: string } {
  const total = record.steps.length;
  const ran = record.steps.filter((s) => s.result === 'passed' || s.result === 'failed').length;
  const notRun = total - ran;
  const ranText = `${ran} of the ${total} ${total === 1 ? 'step' : 'steps'} ran.`;
  if (record.result === 'driver error') {
    return { cls: 'stopped', text: `The driver stopped on an unexpected problem: ${record.error ?? 'no message'}. ${ranText} Nothing here shows a pass.` };
  }
  if (record.result === 'did not start') return { cls: 'stopped', text: 'Did not start: nothing ran.' };
  if (record.result === 'did not finish') return { cls: 'stopped', text: `Did not finish: ${record.error ?? 'the run stopped part way'}. ${ranText}` };
  if (record.result === 'running') return { cls: 'stopped', text: 'Still running, or stopped before it could finish writing.' };
  if (record.result === 'passed' && (notRun > 0 || record.steps.some((s) => s.result === 'failed'))) {
    return { cls: 'stopped', text: `Not a pass: ${notRun} of the ${total} steps did not run.` };
  }
  if (record.result === 'passed') return { cls: 'passed', text: `Passed: every one of the ${total} steps did what it says.` };
  const failedExpectations = record.failedExpectations.length;
  const stopped = record.stoppedAt !== null ? ` The run stopped at step ${record.stoppedAt}; ${total - ran} ${total - ran === 1 ? 'step' : 'steps'} did not run.` : '';
  const expectationText =
    failedExpectations > 0 ? `${failedExpectations} ${failedExpectations === 1 ? 'expectation did' : 'expectations did'} not hold.` : 'A step failed.';
  return { cls: 'failed', text: `Failed: ${expectationText}${stopped}` };
}

function consoleText(counts: ConsoleCounts | null): string {
  if (counts === null) return 'not read';
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const page = counts.pageErrors > 0 ? `<span class="bad">${plural(counts.pageErrors, 'page error')}</span>, ` : 'no page errors, ';
  const errors = counts.errors > 0 ? `<span class="bad">${plural(counts.errors, 'error')}</span>` : 'no errors';
  const file = counts.file !== null ? ` (<a href="${href(counts.file)}">${escapeHtml(counts.file)}</a>)` : '';
  const noise = counts.leftOut === undefined ? 'known shim noise left out' : leftOutText(counts.leftOut);
  return `${page}${errors} and ${plural(counts.warnings, 'warning')}, ${noise}${file}`;
}

function heldText(request: HeldRequest): string {
  const ended =
    request.end === 'released'
      ? `released at step ${request.endedAt}`
      : request.end === 'given up'
        ? `the page gave up on it at step ${request.endedAt}`
        : request.end === 'left behind'
          ? `left behind when the page loaded again at step ${request.endedAt}`
          : request.end === 'released when the run ended'
            ? 'released when the run ended'
            : 'still held';
  return `${request.address} (held at step ${request.heldAt}, ${ended})`;
}

function holdsText(holds: HoldsRecord): string {
  const texts = holds.texts.map((text) => `"${text}"`).join(' or ');
  const held = holds.requests.length === 0 ? `the holds on ${texts} held nothing` : holds.requests.map(heldText).join('; ');
  const ended = holds.endedWithRun ? '; the run ended with a hold on, and the driver released it then' : '';
  return escapeHtml(`${held}${ended}`);
}

export function recordFiles(record: RunRecord, transcript: readonly string[]): Array<[string, string]> {
  return [
    [TRANSCRIPT_FILE, `${transcript.join('\n')}\n`],
    [RUN_MARKER, `${JSON.stringify(record, null, 2)}\n`],
    [REPORT_FILE, reportHtml(record)],
  ];
}

function figure(file: { path: string; image?: { width: number; height: number } }, caption: string): string {
  const size = file.image ? ` width="${file.image.width}" height="${file.image.height}"` : '';
  const pixels = file.image ? `, ${file.image.width}x${file.image.height} px` : '';
  return `<figure><a href="${href(file.path)}"><img src="${href(file.path)}" alt="${escapeHtml(caption)}"${size} loading="lazy"></a><figcaption>${escapeHtml(caption)} (${escapeHtml(file.path)}${pixels})</figcaption></figure>`;
}

const resultClass = (result: StepRecord['result']): string => (result === 'not run' || result === 'interrupted' ? 'not-run' : result);

function sourcesOf(record: RunRecord): string[] {
  return [...new Set(record.steps.map((s) => s.source))];
}

function stepItem(step: StepRecord, chained: boolean): string {
  const cls = resultClass(step.result);
  const parts: string[] = [];
  parts.push(
    `<li id="step-${step.index}" class="${cls}"><span class="number">${step.index}</span><span class="badge ${cls}">${escapeHtml(step.result)}</span>${step.expectation ? '<span class="label">expectation</span>' : ''}`,
  );
  parts.push(`<p class="did"><span class="label">did</span><code>${escapeHtml(step.line)}</code>${chained ? ` <span class="label">from ${escapeHtml(step.source)}</span>` : ''}</p>`);
  if (step.result !== 'not run') parts.push(`<p class="saw"><span class="label">saw</span>${escapeHtml(step.summary)}</p>`);
  for (const warning of step.warnings ?? []) parts.push(`<p class="warn"><span class="label">warning</span>${escapeHtml(warning)}</p>`);
  if (step.next) parts.push(`<p class="next"><span class="label">next</span>${escapeHtml(step.next)}</p>`);
  if (step.details.length > 0) {
    const body = `<pre>${escapeHtml(step.details.join('\n'))}</pre>`;
    parts.push(step.details.length > 12 ? `<details><summary>${step.details.length} lines of output</summary>${body}</details>` : body);
  }
  for (const file of step.files.filter((f) => f.image)) parts.push(figure(file, `Screenshot from step ${step.index}`));
  const texts = step.files.filter((f) => !f.image);
  if (texts.length > 0) parts.push(`<p class="files">${texts.map((f) => `<a href="${href(f.path)}">${escapeHtml(f.path)}</a>`).join('')}</p>`);
  if (step.failure) {
    parts.push(`<p class="saw"><span class="label">page</span>${escapeHtml(step.failure.where)} at ${escapeHtml(step.failure.at)} when it failed</p>`);
    if (step.failure.excerpt.length > 0) {
      const body = `<pre>${escapeHtml(step.failure.excerpt.join('\n'))}</pre>`;
      parts.push(`<details><summary>What the page showed instead (${step.failure.excerpt.length} lines)</summary>${body}</details>`);
    }
    if (step.failure.screenshot) {
      const outlined = !step.failure.outlined ? '' : step.failure.scrolledForShot === false ? `, ${step.failure.outlined} outlined in red where it was; the page was not scrolled for the shot` : `, scrolled to ${step.failure.outlined}, outlined in red`;
      parts.push(figure(step.failure.screenshot, `What the page showed when step ${step.index} failed${outlined}`));
    }
    if (step.failure.snapshot) parts.push(`<p class="files"><a href="${href(step.failure.snapshot)}">${escapeHtml(step.failure.snapshot)}</a></p>`);
  }
  parts.push('</li>');
  return parts.join('\n');
}

export function reportHtml(record: RunRecord): string {
  const verdict = verdictOf(record);
  const title = record.claim ?? record.steps.find((s) => s.kind === 'open')?.line ?? 'Drive run';
  const expectations = record.steps.filter((s) => s.expectation);
  const facts: Array<[string, string]> = [
    ['Command', `<code>${escapeHtml(record.command)}</code>`],
    ['Run from', escapeHtml(record.cwd)],
    ['Tree', `${escapeHtml(record.tree)} ${escapeHtml(record.treeState !== null ? treeText(record.treeState, record.server?.head ?? null) : 'at an unknown commit')}`],
    ['Profile', escapeHtml(record.profile)],
    ['Clock', escapeHtml(record.clock ?? 'the real clock')],
    ['Started', escapeHtml(record.startedAt)],
    ['Took', record.tookSeconds === null ? 'unknown' : `${record.tookSeconds} s`],
    ['Machine load', escapeHtml(record.load ?? 'not read')],
    ['Mode', record.keepGoing ? 'kept going past failed expectations (--keep-going)' : 'stopped at the first failed step'],
    ['Console', consoleText(record.console)],
    ['Network', escapeHtml(record.network ? networkLine(record.network) : 'not recorded')],
  ];
  if (record.holds) facts.push(['Held requests', holdsText(record.holds)]);
  if (record.compareWith) facts.push(['Compared with', `${escapeHtml(record.compareWith)} (<a href="${COMPARE_FILE}">side by side</a>)`]);
  const sources = sourcesOf(record);
  const files = sources.filter((source) => source !== 'command line');
  if (sources.length === 1 && files.length === 1) facts.splice(1, 0, ['Steps file', escapeHtml(files[0])]);
  if (sources.length > 1) facts.splice(1, 0, ['Steps from', escapeHtml(sources.map((source) => (source === 'command line' ? 'the command line' : source)).join(' and '))]);
  const links = [TRANSCRIPT_FILE, RUN_MARKER, COMMAND_FILE, ...(record.replay ? [record.replay] : []), ...(record.video ? [record.video] : []), ...(record.compareWith ? [COMPARE_FILE] : [])];
  const seen =
    expectations.length === 0
      ? '<p>No expectation steps in this run; read what each step saw below.</p>'
      : `<ul class="seen">${expectations
          .map(
            (s) =>
              `<li><span class="badge ${resultClass(s.result)}">${escapeHtml(s.result)}</span><a href="#step-${s.index}">step ${s.index}</a>: <code>${escapeHtml(s.line)}</code><br>${escapeHtml(s.result === 'not run' ? 'did not run' : s.summary)}${(s.warnings ?? []).map((w) => `<br><strong>warning:</strong> ${escapeHtml(w)}`).join('')}</li>`,
          )
          .join('\n')}</ul>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`Drive run: ${title}`)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${escapeHtml(record.claim ?? 'No claim was given')}</h1>
<p class="verdict ${verdict.cls}">${escapeHtml(verdict.text)}</p>
${record.claim === null ? '<p>The run did not say what it set out to show (add one with --claim). The steps below are what ran and what each one saw.</p>' : ''}
<dl class="facts">${facts.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${v}</dd>`).join('')}</dl>
<p class="files">${links.map((l) => `<a href="${href(l)}">${escapeHtml(l)}</a>`).join('')}</p>
<h2>What was checked</h2>
${seen}
<h2>Step by step: what was done and what was seen</h2>
<ol class="steps">
${record.steps.map((step) => stepItem(step, sources.length > 1)).join('\n')}
</ol>
</main>
</body>
</html>
`;
}

function pictures(step: StepRecord | undefined, prefix: string): string {
  if (step === undefined) return '';
  const located = (file: EvidenceFile): EvidenceFile => ({ ...file, path: prefix === '' ? file.path : `${prefix}/${file.path}` });
  const shots = step.failure?.screenshot ? [located(step.failure.screenshot)] : step.files.filter((f) => f.image).map(located);
  return shots.map((shot) => figure(shot, step.failure?.screenshot ? `Step ${step.index} when it failed` : `Screenshot from step ${step.index}`)).join('');
}

function stepCell(step: StepRecord | undefined, prefix: string): string {
  if (step === undefined) return '<td class="missing">not in this run</td>';
  const cls = resultClass(step.result);
  return `<td><span class="badge ${cls}">${escapeHtml(step.result)}</span> <span class="number">step ${step.index}</span><p class="saw">${escapeHtml(step.result === 'not run' ? 'did not run' : step.summary)}</p>${pictures(step, prefix)}</td>`;
}

function pairSteps(mine: readonly StepRecord[], theirs: readonly StepRecord[]): Array<{ line: string; mine?: StepRecord; theirs?: StepRecord }> {
  const used = new Set<number>();
  const rows: Array<{ line: string; mine?: StepRecord; theirs?: StepRecord }> = [];
  for (const step of mine) {
    const same = theirs.find((other) => !used.has(other.index) && other.line === step.line);
    if (same !== undefined) used.add(same.index);
    rows.push({ line: step.line, mine: step, theirs: same });
  }
  for (const other of theirs) if (!used.has(other.index)) rows.push({ line: other.line, theirs: other });
  return rows;
}

function sideSummary(record: RunRecord, heading: string): string {
  const verdict = verdictOf(record);
  const tree = record.treeState !== null ? treeText(record.treeState, record.server?.head ?? null) : 'at an unknown commit';
  return `<section class="side"><h2>${escapeHtml(heading)}</h2><p><strong>${escapeHtml(record.claim ?? 'No claim was given')}</strong></p><p class="verdict ${verdict.cls}">${escapeHtml(verdict.text)}</p><dl class="facts"><dt>Tree</dt><dd>${escapeHtml(record.tree)} ${escapeHtml(tree)}</dd><dt>Started</dt><dd>${escapeHtml(record.startedAt)}</dd></dl></section>`;
}

export function compareHtml(mine: RunRecord, theirs: RunRecord, theirFolder: string): string {
  const prefix = theirFolder.split('/').filter((part) => part !== '').map(encodeURIComponent).join('/');
  const rows = pairSteps(mine.steps, theirs.steps)
    .map((row) => {
      const note = row.mine === undefined ? ' <span class="label">only in the other run</span>' : row.theirs === undefined ? ' <span class="label">only in this run</span>' : '';
      return `<tr><th scope="row"><code>${escapeHtml(row.line)}</code>${note}</th>${stepCell(row.mine, '')}${stepCell(row.theirs, prefix)}</tr>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`Drive runs compared: ${mine.claim ?? 'two runs'}`)}</title>
<style>${STYLE}
main { max-width: 1400px; }
.sides { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
.side { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 10px 12px; }
.side h2 { margin-top: 0; }
table.pairs { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 16px; }
table.pairs th, table.pairs td { border-top: 1px solid var(--line); padding: 8px; vertical-align: top; text-align: left; overflow-wrap: anywhere; }
table.pairs thead th { color: var(--muted); font-weight: 600; }
td.missing { color: var(--muted); }
@media (max-width: 720px) { table.pairs, table.pairs tbody, table.pairs tr, table.pairs th, table.pairs td { display: block; width: 100%; } table.pairs thead { display: none; } }
</style>
</head>
<body>
<main>
<h1>Two runs side by side</h1>
<p>This run is in this folder; the other run is in <code>${escapeHtml(theirFolder)}</code>. Steps are paired by their text, in order. <a href="${REPORT_FILE}">This run's own page</a>, <a href="${escapeHtml(prefix)}/${REPORT_FILE}">the other run's page</a>.</p>
<div class="sides">${sideSummary(mine, 'This run')}${sideSummary(theirs, 'The other run')}</div>
<table class="pairs">
<thead><tr><th scope="col">Step</th><th scope="col">This run</th><th scope="col">The other run</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</main>
</body>
</html>
`;
}
