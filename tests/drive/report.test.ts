import { describe, expect, it } from 'vitest';
import { loadPolicy } from '../../e2e/load-guard';
import { reportHtml, type RunRecord } from '../../scripts/drive/report';
import { loadLine } from '../../scripts/drive/load';

const base: RunRecord = {
  result: 'failed',
  claim: 'Saving the review twice stores each row once',
  command: `npm run drive -- --keep-going open statement-review click Save x2 expect-text '<b>4 rows</b>'`,
  cwd: '/tmp/where',
  profile: 'seed',
  clock: '2026-12-11T09:00',
  tree: '/tree',
  server: { url: 'http://localhost:1822/', started: true, head: 'abc1234567890' },
  load: '1-min load 2.0 on 10 cores, below the soft line 7.0, so waits are as set',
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
      details: ['- main:', '  - heading "Spending" [level=1]'],
      files: [],
      failure: { at: '/spending', where: 'the main area', screenshot: { path: 'failure-step-03.png', image: { width: 1280, height: 800 } }, snapshot: 'failure-step-03.txt' },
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
