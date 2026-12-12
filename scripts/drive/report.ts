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
  result: 'passed' | 'failed' | 'not run';
  summary: string;
  next?: string;
  details: string[];
  files: EvidenceFile[];
  failure?: { at: string; where: string; screenshot: EvidenceFile | null; snapshot: string | null };
}

export interface RunRecord {
  result: 'running' | 'passed' | 'failed' | 'did not start';
  claim: string | null;
  command: string;
  cwd: string;
  profile: string;
  clock: string | null;
  tree: string;
  server: { url: string; started: boolean; head: string | null } | null;
  load: string | null;
  startedAt: string;
  tookSeconds: number | null;
  keepGoing: boolean;
  stoppedAt: number | null;
  failedExpectations: number[];
  steps: StepRecord[];
  replay: string | null;
  video: string | null;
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
.did { margin: 6px 0 2px; } .saw { margin: 2px 0; } .next { margin: 2px 0; color: var(--bad); }
.label { color: var(--muted); font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; margin-right: 6px; }
figure { margin: 10px 0 4px; } figure img { max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: 4px; display: block; background: #fff; }
figcaption { color: var(--muted); font-size: 0.85rem; margin-top: 4px; }
.files a { margin-right: 12px; }
a { color: inherit; }
`;

function verdictOf(record: RunRecord): { cls: string; text: string } {
  const total = record.steps.length;
  const ran = record.steps.filter((s) => s.result !== 'not run').length;
  if (record.result === 'did not start') return { cls: 'stopped', text: 'Did not start: nothing ran.' };
  if (record.result === 'running') return { cls: 'stopped', text: 'Still running, or stopped before it could finish writing.' };
  if (record.result === 'passed') return { cls: 'passed', text: `Passed: every one of the ${total} steps did what it says.` };
  const failedExpectations = record.failedExpectations.length;
  const stopped = record.stoppedAt !== null ? ` The run stopped at step ${record.stoppedAt}; ${total - ran} ${total - ran === 1 ? 'step' : 'steps'} did not run.` : '';
  const expectationText =
    failedExpectations > 0 ? `${failedExpectations} ${failedExpectations === 1 ? 'expectation did' : 'expectations did'} not hold.` : 'A step failed.';
  return { cls: 'failed', text: `Failed: ${expectationText}${stopped}` };
}

function figure(file: { path: string; image?: { width: number; height: number } }, caption: string): string {
  const size = file.image ? ` width="${file.image.width}" height="${file.image.height}"` : '';
  const pixels = file.image ? `, ${file.image.width}x${file.image.height} px` : '';
  return `<figure><a href="${href(file.path)}"><img src="${href(file.path)}" alt="${escapeHtml(caption)}"${size} loading="lazy"></a><figcaption>${escapeHtml(caption)} (${escapeHtml(file.path)}${pixels})</figcaption></figure>`;
}

function stepItem(step: StepRecord): string {
  const cls = step.result === 'not run' ? 'not-run' : step.result;
  const parts: string[] = [];
  parts.push(
    `<li id="step-${step.index}" class="${cls}"><span class="number">${step.index}</span><span class="badge ${cls}">${escapeHtml(step.result)}</span>${step.expectation ? '<span class="label">expectation</span>' : ''}`,
  );
  parts.push(`<p class="did"><span class="label">did</span><code>${escapeHtml(step.line)}</code>${step.source !== 'command line' ? ` <span class="label">from ${escapeHtml(step.source)}</span>` : ''}</p>`);
  if (step.result !== 'not run') parts.push(`<p class="saw"><span class="label">saw</span>${escapeHtml(step.summary)}</p>`);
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
    if (step.failure.screenshot) parts.push(figure(step.failure.screenshot, `What the page showed when step ${step.index} failed`));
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
    ['Tree', `${escapeHtml(record.tree)}${record.server?.head ? ` at ${escapeHtml(record.server.head.slice(0, 10))}` : ''}`],
    ['Profile', escapeHtml(record.profile)],
    ['Clock', escapeHtml(record.clock ?? 'the real clock')],
    ['Started', escapeHtml(record.startedAt)],
    ['Took', record.tookSeconds === null ? 'unknown' : `${record.tookSeconds} s`],
    ['Machine load', escapeHtml(record.load ?? 'not read')],
    ['Mode', record.keepGoing ? 'kept going past failed expectations (--keep-going)' : 'stopped at the first failed step'],
  ];
  const links = ['transcript.txt', 'drive-run.json', 'command.txt', ...(record.replay ? [record.replay] : []), ...(record.video ? [record.video] : [])];
  const seen =
    expectations.length === 0
      ? '<p>No expectation steps in this run; read what each step saw below.</p>'
      : `<ul class="seen">${expectations
          .map(
            (s) =>
              `<li><span class="badge ${s.result === 'not run' ? 'not-run' : s.result}">${escapeHtml(s.result)}</span><a href="#step-${s.index}">step ${s.index}</a>: <code>${escapeHtml(s.line)}</code><br>${escapeHtml(s.result === 'not run' ? 'did not run' : s.summary)}</li>`,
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
${record.steps.map(stepItem).join('\n')}
</ol>
</main>
</body>
</html>
`;
}
