import { describe, expect, it } from 'vitest';
import { loadPolicy } from '../../e2e/load-guard';
import { compareHtml, recordFiles, reportHtml, resultOf, type RunRecord } from '../../scripts/drive/report';
import { loadLine } from '../../scripts/drive/load';

const base: RunRecord = {
  driver: 'cairn drive',
  result: 'failed',
  error: null,
  claim: 'Saving the review twice stores each row once',
  command: `npm run drive -- --keep-going open statement-review click Save x2 expect-text '<b>4 rows</b>'`,
  cwd: '/tmp/where',
  profile: 'seed',
  clock: '2026-12-11T09:00',
  tree: '/tree',
  treeState: { head: 'abc1234567890', changed: ['scripts/drive/run.ts'], diffHash: 'abcdef123456', problem: null },
  server: { url: 'http://localhost:1822/', started: true, head: 'abc1234567890' },
  console: { errors: 1, warnings: 2, pageErrors: 1, file: 'console.txt' },
  load: '1-min load 2.0 on 10 cores, below the soft line 7.0, so waits are as set',
  network: { mode: 'blocked', origin: 'http://localhost:1822', outside: [{ host: 'query1.finance.yahoo.com', count: 3 }] },
  startedAt: '2026-12-12T09:00:00.000Z',
  tookSeconds: 12.3,
  keepGoing: true,
  stoppedAt: null,
  failedExpectations: [3],
  replay: 'replay.steps',
  video: null,
  steps: [
    {
      index: 1,
      line: 'open statement-review',
      kind: 'open',
      expectation: false,
      source: 'command line',
      result: 'passed',
      summary: 'Review transactions at /spending',
      details: [],
      files: [{ path: 'files/statement-review/sample-statement.pdf' }],
    },
    {
      index: 2,
      line: 'screenshot review.png full',
      kind: 'screenshot',
      expectation: false,
      source: 'check.steps',
      result: 'passed',
      summary: 'saved review.png (1280x2496 px): the whole page',
      details: [],
      files: [{ path: 'review.png', image: { width: 1280, height: 2496 } }],
    },
    {
      index: 3,
      line: `expect-text '<b>4 rows</b>'`,
      kind: 'expect-text',
      expectation: true,
      source: 'command line',
      result: 'failed',
      summary: '"<b>4 rows</b>" is not shown after 5 s',
      next: 'Check the wording.',
      details: ['shown only in another case: "4 Rows"'],
      files: [],
      failure: {
        at: '/spending',
        where: 'the main area',
        screenshot: { path: 'failure-step-03.png', image: { width: 1280, height: 800 } },
        snapshot: 'failure-step-03.txt',
        excerpt: ['- main:', '  - heading "Spending" [level=1]'],
      },
    },
    {
      index: 4,
      line: 'expect-no-sideways-scroll',
      kind: 'expect-no-sideways-scroll',
      expectation: true,
      source: 'command line',
      result: 'not run',
      summary: '',
      details: [],
      files: [],
    },
  ],
};

describe('reportHtml', () => {
  const html = reportHtml(base);

  it('is one page with inline CSS, no script and no outside resources', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<style>');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
    expect(html).not.toMatch(/<link /);
  });

  it('reads in light and dark', () => {
    expect(html).toContain('color-scheme: light dark');
    expect(html).toContain('@media (prefers-color-scheme: dark)');
  });

  it('leads with the claim and the verdict, and lists each expectation', () => {
    expect(html).toContain('<h1>Saving the review twice stores each row once</h1>');
    expect(html).toMatch(/class="verdict failed">Failed: 1 expectation did not hold\./);
    expect(html).toContain('<a href="#step-3">step 3</a>');
  });

  it('shows each step with what it did and saw, screenshots inline in order with their real size, failures marked', () => {
    expect(html.indexOf('id="step-1"')).toBeLessThan(html.indexOf('id="step-2"'));
    expect(html).toContain('<img src="review.png" alt="Screenshot from step 2" width="1280" height="2496" loading="lazy">');
    expect(html).toContain('<li id="step-3" class="failed">');
    expect(html).toContain('src="failure-step-03.png"');
    expect(html).toContain('<li id="step-4" class="not-run">');
    expect(html).toContain('<span class="label">from check.steps</span>');
    expect(html).toContain('href="replay.steps"');
  });

  it('names a single steps file once at the top, and each step\'s source only when several sources were chained', () => {
    const fromFile = base.steps.map((step) => ({ ...step, source: '/Users/someone/steps/L1-b.steps' }));
    const single = reportHtml({ ...base, steps: fromFile });
    expect(single).toContain('<dt>Steps file</dt><dd>/Users/someone/steps/L1-b.steps</dd>');
    expect(single).not.toContain('<span class="label">from');
    expect(html).toContain('<dt>Steps from</dt><dd>the command line and check.steps</dd>');
    expect(html).toContain('<span class="label">from check.steps</span>');
  });

  it('escapes everything that came from the page or the command', () => {
    expect(html).not.toContain('<b>4 rows</b>');
    expect(html).toContain('&lt;b&gt;4 rows&lt;/b&gt;');
    expect(html).toContain('&#39;');
  });

  it('says plainly when no claim was given, and when the run passed', () => {
    const passed = reportHtml({ ...base, claim: null, result: 'passed', failedExpectations: [], steps: base.steps.slice(0, 2) });
    expect(passed).toContain('<h1>No claim was given</h1>');
    expect(passed).toContain('Passed: every one of the 2 steps did what it says.');
  });

  it('names the commit and the uncommitted files the run drove', () => {
    expect(html).toContain('/tree at abc1234567 with 1 uncommitted file (scripts/drive/run.ts; diff abcdef123456)');
  });

  it('lists what a failed step found apart from the page excerpt', () => {
    expect(html).toContain('shown only in another case: &quot;4 Rows&quot;');
    expect(html).toContain('heading &quot;Spending&quot; [level=1]');
  });

  it('gives console counts and how many lines it left out as known shim noise, and says only that noise was left out for a record that has no count', () => {
    expect(reportHtml({ ...base, console: { errors: 0, warnings: 0, pageErrors: 0, leftOut: 2, file: 'console.txt' } })).toContain(
      '<dt>Console</dt><dd>no page errors, no errors and 0 warnings, 2 lines of known shim noise left out (<a href="console.txt">console.txt</a>)</dd>',
    );
    expect(html).toContain('and 2 warnings, known shim noise left out (');
  });

  it('lists each held request with the step that held it and how it ended, and says when the run ended with a hold on', () => {
    const holds = {
      texts: ['/src/pages/NotFound.tsx'],
      requests: [
        { address: '/src/pages/NotFound.tsx', heldAt: 3, end: 'left behind' as const, endedAt: 4 },
        { address: '/src/pages/NotFound.tsx', heldAt: 4, end: 'released when the run ended' as const, endedAt: null },
      ],
      endedWithRun: true,
    };
    expect(reportHtml({ ...base, holds })).toContain(
      '<dt>Held requests</dt><dd>/src/pages/NotFound.tsx (held at step 3, left behind when the page loaded again at step 4); /src/pages/NotFound.tsx (held at step 4, released when the run ended); the run ended with a hold on, and the driver released it then</dd>',
    );
    expect(reportHtml({ ...base, holds: { texts: ['/a', '/b'], requests: [{ address: '/a?x=1', heldAt: 2, end: 'released', endedAt: 5 }, { address: '/b', heldAt: 2, end: 'given up', endedAt: 3 }], endedWithRun: false } })).toContain(
      '<dt>Held requests</dt><dd>/a?x=1 (held at step 2, released at step 5); /b (held at step 2, the page gave up on it at step 3)</dd>',
    );
    expect(reportHtml({ ...base, holds: { texts: ['/a', '/b'], requests: [], endedWithRun: false } })).toContain('<dt>Held requests</dt><dd>the holds on &quot;/a&quot; or &quot;/b&quot; held nothing</dd>');
    expect(reportHtml(base)).not.toContain('Held requests');
  });

  it('gives console counts, page errors in the failure colour', () => {
    expect(html).toMatch(/<dt>Console<\/dt><dd><span class="bad">1 page error<\/span>, <span class="bad">1 error<\/span> and 2 warnings[\s\S]*console\.txt/);
  });

  it('says in the caption when the failure shot was scrolled to an outlined control', () => {
    const steps = base.steps.map((step) => (step.failure ? { ...step, failure: { ...step.failure, outlined: 'textbox "balance for Partner Savings"' } } : step));
    expect(reportHtml({ ...base, steps })).toContain('What the page showed when step 3 failed, scrolled to textbox &quot;balance for Partner Savings&quot;, outlined in red');
  });

  it('says in the caption that the outlined box was shot where it was when the record says the page was not scrolled, and scrolled to when the record says it was', () => {
    const shot = (scrolledForShot: boolean) =>
      reportHtml({ ...base, steps: base.steps.map((step) => (step.failure ? { ...step, failure: { ...step.failure, outlined: 'the box that holds "BSV"', scrolledForShot } } : step)) });
    expect(shot(false)).toContain('What the page showed when step 3 failed, the box that holds &quot;BSV&quot; outlined in red where it was; the page was not scrolled for the shot');
    expect(shot(false)).not.toContain('scrolled to the box');
    expect(shot(true)).toContain('What the page showed when step 3 failed, scrolled to the box that holds &quot;BSV&quot;, outlined in red');
  });

  it('says which outside hosts were blocked, and says so for an older record that has no network line', () => {
    expect(html).toContain('<dt>Network</dt><dd>blocked 3 requests to 1 outside host (query1.finance.yahoo.com 3); only http, https and WebSocket connections to http://localhost:1822 were let through from the page, its frames and their dedicated workers.');
    expect(reportHtml({ ...base, network: undefined as unknown as null })).toContain('<dt>Network</dt><dd>not recorded</dd>');
  });
});

describe('the run record never claims a pass it did not earn', () => {
  const notRun = base.steps.map((s) => ({ ...s, result: 'not run' as const, summary: '', failure: undefined }));

  it('calls a run a pass only when the step loop finished with every step passing', () => {
    expect(resultOf({ finished: true, exitCode: 0, crash: null, interrupted: false, anyRan: true })).toBe('passed');
    expect(resultOf({ finished: true, exitCode: 1, crash: null, interrupted: false, anyRan: true })).toBe('failed');
    expect(resultOf({ finished: false, exitCode: 0, crash: null, interrupted: false, anyRan: false })).toBe('did not start');
    expect(resultOf({ finished: false, exitCode: 3, crash: null, interrupted: false, anyRan: true })).toBe('did not finish');
    expect(resultOf({ finished: false, exitCode: 0, crash: 'EACCES: permission denied, copyfile', interrupted: false, anyRan: false })).toBe('driver error');
    expect(resultOf({ finished: true, exitCode: 0, crash: 'late', interrupted: false, anyRan: true })).toBe('driver error');
    expect(resultOf({ finished: false, exitCode: 130, crash: null, interrupted: true, anyRan: false })).toBe('did not finish');
    expect(resultOf({ finished: true, exitCode: 0, crash: null, interrupted: true, anyRan: true })).toBe('did not finish');
  });

  it('writes a driver error with its message, and no page that says passed', () => {
    const record: RunRecord = { ...base, result: 'driver error', error: 'EACCES: permission denied, copyfile', steps: notRun, failedExpectations: [] };
    const files = new Map(recordFiles(record, ['drive  seed profile']));
    expect(JSON.parse(files.get('drive-run.json') ?? '')).toMatchObject({ result: 'driver error', error: 'EACCES: permission denied, copyfile' });
    const page = files.get('index.html') ?? '';
    expect(page).toContain('The driver stopped on an unexpected problem: EACCES: permission denied, copyfile.');
    expect(page).not.toMatch(/class="verdict passed"/);
    expect(page).not.toContain('did what it says');
    expect(files.get('transcript.txt')).toBe('drive  seed profile\n');
  });

  it('refuses to call a record a pass while any step did not run', () => {
    const page = reportHtml({ ...base, result: 'passed', failedExpectations: [], steps: notRun });
    expect(page).not.toMatch(/class="verdict passed"/);
    expect(page).toContain('Not a pass: 4 of the 4 steps did not run.');
  });

  it('says a run that stopped part way did not finish, and why', () => {
    const steps = [{ ...base.steps[0] }, ...notRun.slice(1)];
    const page = reportHtml({ ...base, result: 'did not finish', error: 'the dev server on port 1822 went away during step 2', steps, failedExpectations: [] });
    expect(page).toContain('Did not finish: the dev server on port 1822 went away during step 2. 1 of the 4 steps ran.');
  });

  it('says a run ended with Ctrl-C did not finish at the step it was on, and shows that step as interrupted, not failed', () => {
    const interrupted = { ...notRun[1], result: 'interrupted' as const, summary: 'interrupted with Ctrl-C while this step ran, so its outcome is unknown' };
    const steps = [{ ...base.steps[0] }, interrupted, ...notRun.slice(2)];
    const page = reportHtml({ ...base, result: 'did not finish', error: 'interrupted at step 2', stoppedAt: 2, steps, failedExpectations: [] });
    expect(page).toContain('Did not finish: interrupted at step 2. 1 of the 4 steps ran.');
    expect(page).toContain('<li id="step-2" class="not-run"><span class="number">2</span><span class="badge not-run">interrupted</span>');
    expect(page).toContain('interrupted with Ctrl-C while this step ran, so its outcome is unknown');
    expect(page).not.toContain('Target page, context or browser has been closed');
  });
});

describe('loadLine', () => {
  const env = {};
  it('keeps waits as set below the soft line and doubles them above it, the way the e2e harness does', () => {
    const calm = loadLine(loadPolicy({ load1: 2, cores: 10, ci: false, env }));
    expect(calm.factor).toBe(1);
    expect(calm.line).toMatch(/below the soft line 7\.0, so waits are as set/);
    const busy = loadLine(loadPolicy({ load1: 9, cores: 10, ci: false, env }));
    expect(busy.factor).toBe(2);
    expect(busy.line).toMatch(/above the soft line 7\.0, so every wait is doubled/);
  });

  it('runs even past the hard line, where the e2e harness refuses', () => {
    const policy = loadPolicy({ load1: 40, cores: 10, ci: false, env });
    expect(policy.refuse).toBe(true);
    expect(loadLine(policy).factor).toBe(2);
  });

  it('says when the guard is off', () => {
    expect(loadLine(loadPolicy({ load1: 40, cores: 10, ci: false, env: { E2E_LOAD_GUARD: '0' } })).line).toMatch(/guard is off/);
  });
});

describe('compareHtml', () => {
  const before: RunRecord = {
    ...base,
    claim: 'BEFORE wave 4: Saving the review twice stores each row once',
    result: 'failed',
    steps: base.steps.map((step) => (step.index === 2 ? { ...step, line: 'screenshot before.png full', files: [{ path: 'before.png', image: { width: 1280, height: 900 } }] } : step)),
  };
  const after: RunRecord = {
    ...base,
    result: 'passed',
    failedExpectations: [],
    steps: base.steps.map((step) => ({ ...step, result: 'passed' as const, summary: `${step.line} held`, failure: undefined })),
  };
  const page = compareHtml(after, before, '../L1-b-before');

  it('puts the two claims and verdicts side by side', () => {
    expect(page).toContain('<h2>This run</h2>');
    expect(page).toContain('<h2>The other run</h2>');
    expect(page).toContain('Saving the review twice stores each row once');
    expect(page).toContain('BEFORE wave 4: Saving the review twice stores each row once');
    expect(page).toContain('Passed: every one of the 4 steps did what it says.');
    expect(page).toMatch(/Failed: 1 expectation did not hold\./);
  });

  it('pairs the same steps and shows each side\'s failing or matching picture, the other run\'s from its own folder', () => {
    expect(page).toContain('src="../L1-b-before/failure-step-03.png"');
    expect(page).toMatch(/<tr[^>]*>[\s\S]*expect-text[\s\S]*passed[\s\S]*failed[\s\S]*<\/tr>/);
    expect(page).toContain('src="review.png"');
  });

  it('lists a step that only one run has', () => {
    expect(page).toContain('only in this run');
    expect(page).toContain('only in the other run');
    expect(page).toContain('screenshot before.png full');
  });

  it('is one page with no script and no outside resources', () => {
    expect(page).not.toMatch(/<script/i);
    expect(page).not.toMatch(/(src|href)="(https?:)?\/\//);
  });
});
