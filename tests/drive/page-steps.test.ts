import { chromium, type Browser, type BrowserContext, type Frame, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer } from 'node:net';
import type { Duplex } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { imageSize } from '../../scripts/drive/image-size';
import { networkLine } from '../../scripts/drive/network';
import { ARIA_ROLES, LAYER_ATTR, mainAreasProbe } from '../../scripts/drive/page-probes';
import { Session, contextOptionsFor, countMutations, failureShotNote, type SessionOptions, type StepOutcome } from '../../scripts/drive/session';
import { parseStep } from '../../scripts/drive/steps';
import { MARKS_KEY, MARKS_VERSION, afterHold, installShimMarks, written } from '../../scripts/drive/shim-hooks/marks';
import { readSavedDatabase } from '../../scripts/drive/shim-db';
import initSqlJs from 'sql.js';
import { createRequire } from 'node:module';

const RUN = process.env.DRIVE_E2E === '1';
const VIEWPORT = { width: 1024, height: 700 };

let browser: Browser | null = null;
let context: BrowserContext | null = null;
let page: Page | null = null;
let out = '';

function shell(body: string, head = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:16px sans-serif;background:#fff;color:#111}</style>${head}</head><body><div id="root">${body}</div></body></html>`;
}

function appShell(mainBody: string, side = 'Sidebar'): string {
  return shell(
    `<div style="display:flex;flex-direction:column;height:100vh;overflow:hidden"><div style="display:flex;flex:1;min-height:0"><aside style="width:180px;overflow-y:auto;border-right:1px solid #ccc">${side}</aside><div style="flex:1;min-width:0;display:flex;flex-direction:column"><header style="height:40px">Header</header><main style="flex:1;min-width:0;overflow-y:auto">${mainBody}</main></div></div></div>`,
  );
}

const SIDEBAR = '<nav aria-label="Primary"><a href="#">Spending</a> <a href="#">Net Worth</a> <a href="#">Settings</a></nav>';

async function open(html: string, viewport = VIEWPORT, extra: Partial<SessionOptions> = {}): Promise<Session> {
  if (browser === null) throw new Error('no browser');
  context = await browser.newContext({ viewport });
  page = await context.newPage();
  await page.setContent(html);
  return Session.attach(page, {
    baseUrl: 'http://localhost/',
    out,
    profile: 'seed',
    clock: null,
    headed: false,
    video: false,
    timeoutMs: 2_000,
    expectMs: 1_000,
    bootMs: 5_000,
    ...extra,
  });
}

async function step(session: Session, line: string, index = 1): Promise<StepOutcome> {
  const parsed = parseStep(line);
  if (!parsed.ok) throw new Error(`"${line}" does not parse: ${parsed.error}`);
  return session.run(parsed.step, index, out);
}

function passed(outcome: StepOutcome): string {
  if (!outcome.ok) throw new Error(`expected a pass, got: ${outcome.problem} / ${outcome.next}`);
  return [outcome.summary, ...(outcome.details ?? [])].join('\n');
}

function failed(outcome: StepOutcome): string {
  if (outcome.ok) throw new Error(`expected a failure, got a pass: ${outcome.summary}`);
  expect(outcome.next.length).toBeGreaterThan(0);
  return outcome.problem;
}

const pageNow = (): Page => {
  if (page === null) throw new Error('no page');
  return page;
};

const globalPage = (opened: Page): void => {
  page = opened;
};

function emulateShim(): void {
  const marks = (window as unknown as Record<string, { tag(r: string, b: Uint8Array): Uint8Array; wrote(r: string): void; delayMs: number; held: number }>).__cairnDriveShim;
  let memory = 0;
  let current: Uint8Array | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const persist = (bytes: Uint8Array) =>
    new Promise<void>((resolve) => {
      const request = indexedDB.open('finance-app-shim', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('sqlite');
      request.onsuccess = () => {
        const tx = request.result.transaction('sqlite', 'readwrite');
        tx.objectStore('sqlite').put(bytes, 'finance.db');
        tx.oncomplete = () => {
          request.result.close();
          resolve();
        };
      };
    });
  const rawWrite = async () => {
    memory += 1;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void persist(marks.tag('finance.db', current ?? new Uint8Array([memory])));
    }, 250);
  };
  const write = () => {
    void rawWrite();
    marks.wrote('finance.db');
  };
  const hooks = (window as unknown as Record<string, { written(m: unknown, r: string, run: () => Promise<void>): Promise<void> }>).__driveHooks;
  (window as unknown as Record<string, unknown>).emu = {
    write,
    heldWrite: () => hooks.written(marks, 'finance.db', rawWrite),
    store: (...bytes: number[]) => {
      current = new Uint8Array(bytes);
      write();
    },
    memory: () => memory,
    burst: (everyMs: number, forMs: number) => {
      let left = Math.floor(forMs / everyMs);
      const tick = () => {
        write();
        left -= 1;
        if (left > 0) setTimeout(tick, everyMs);
      };
      tick();
    },
  };
}

async function sqliteBytes(statements: string): Promise<number[]> {
  const wasmBinary = readFileSync(createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm'));
  const SQL = await initSqlJs({ wasmBinary });
  const db = new SQL.Database();
  db.run(statements);
  const bytes = [...db.export()];
  db.close();
  return bytes;
}

async function shimSession(body = '<main>Saved page</main>'): Promise<Session> {
  if (browser === null) throw new Error('no browser');
  context = await browser.newContext({ viewport: VIEWPORT });
  await context.route('http://drive.test/**', (route) => route.fulfill({ contentType: 'text/html', body: shell(body) }));
  await context.addInitScript(installShimMarks, { key: MARKS_KEY, version: MARKS_VERSION, database: 'finance-app-shim', store: 'sqlite' });
  await context.addInitScript({ content: `${afterHold.toString()}\n${written.toString()}\nwindow.__driveHooks = { afterHold, written };` });
  await context.addInitScript(emulateShim);
  page = await context.newPage();
  await page.goto('http://drive.test/');
  return Session.attach(page, { baseUrl: 'http://drive.test/', out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs: 1_000, bootMs: 5_000 });
}

const emu = <T>(call: string, ...args: number[]): Promise<T> =>
  pageNow().evaluate(([name, values]) => (window as unknown as Record<string, Record<string, (...a: number[]) => T>>).emu[name](...values), [call, args] as const);

describe.skipIf(!RUN)('the round-2 steps on small fixture pages (DRIVE_E2E=1)', () => {
  beforeAll(async () => {
    browser = await chromium.launch();
    out = mkdtempSync(path.join(os.tmpdir(), 'drive-page-steps-'));
  }, 60_000);

  afterEach(async () => {
    await context?.close();
    context = null;
    page = null;
  });

  afterAll(async () => {
    await browser?.close();
    browser = null;
    if (out !== '') rmSync(out, { recursive: true, force: true });
  });

  describe('modal dialogs in every form the app or a browser makes', () => {
    const BEHIND = '<main><section aria-label="Spending"><h1>Spending</h1><p>Green Basket Market</p><button onclick="window.behindClicked=true">Edit Green Basket Market</button><label>Note behind <input></label></section><div role="status" aria-live="polite">Saved</div></main>';
    const INSIDE = '<h2 id="review-title">Review transactions</h2><p>HARBORVIEW GROCER</p><button onclick="window.saveClicked=true">Save</button>';
    const FORMS: Record<string, string> = {
      'aria-modal': `${BEHIND}<div role="dialog" aria-modal="true" aria-labelledby="review-title">${INSIDE}</div>`,
      alertdialog: `${BEHIND}<div role="alertdialog" aria-labelledby="review-title">${INSIDE}</div>`,
      'native showModal': `${BEHIND}<dialog id="native" aria-labelledby="review-title">${INSIDE}</dialog><script>document.getElementById('native').showModal()</script>`,
      'page hidden like Radix': `<div id="app">${BEHIND.replace('<main>', '<main aria-hidden="true" data-aria-hidden="true">').replace('<div role="status" aria-live="polite">Saved</div></main>', '</main><div role="status" aria-live="polite">Saved</div>')}</div><div aria-hidden="true" data-aria-hidden="true" style="position:fixed;inset:0;background:rgba(0,0,0,.5)"></div><div role="dialog" aria-labelledby="review-title" style="position:fixed;top:40px;left:40px;background:#fff;padding:12px">${INSIDE}</div>`,
      'page inert': `<div inert>${BEHIND}</div><div role="dialog" aria-labelledby="review-title" style="position:fixed;top:40px;left:40px;background:#fff;padding:12px">${INSIDE}</div>`,
    };
    const NOT_SEARCHED = 'dialog "Review transactions" (modal: the page behind "Review transactions" was not searched)';

    for (const [form, body] of Object.entries(FORMS)) {
      it(`searches only the dialog while it is open (${form}) and says so by name, pass or fail`, async () => {
        const session = await open(shell(body));
        expect(passed(await step(session, 'expect-text "HARBORVIEW GROCER"'))).toContain('(modal: the page behind "Review transactions" was not searched)');
        expect(failed(await step(session, 'expect-text "Green Basket Market"'))).toContain(NOT_SEARCHED);
        expect(passed(await step(session, 'expect-no-text "Green Basket Market"'))).toBe(`"Green Basket Market" is not shown in ${NOT_SEARCHED}`);
        expect(failed(await step(session, 'expect-no-text "HARBORVIEW GROCER"'))).toMatch(/is still shown in dialog "Review transactions"/);
        const behindToo = await step(session, 'expect-no-text "Green Basket Market" full');
        const behindText = behindToo.ok ? behindToo.summary : behindToo.problem;
        expect(behindText).toMatch(/"Green Basket Market" is (still (partly )?shown in (section "Spending"|the main area)|not shown in the whole page; it is present but not visible: it is covered by)/);
        expect(behindText).not.toContain('was not searched');
        expect(failed(await step(session, 'click "Edit Green Basket Market"'))).toContain(`Nothing clickable is named "Edit Green Basket Market" in ${NOT_SEARCHED}`);
        expect(await pageNow().evaluate(() => (window as unknown as { behindClicked?: boolean }).behindClicked ?? false)).toBe(false);
        expect(failed(await step(session, 'fill "Note behind" hello'))).toContain(NOT_SEARCHED);
        expect(passed(await step(session, 'click Save'))).toContain(`button "Save" in ${NOT_SEARCHED}`);
        expect(await pageNow().evaluate(() => (window as unknown as { saveClicked?: boolean }).saveClicked ?? false)).toBe(true);
        expect(passed(await step(session, 'screenshot modal.png'))).toContain('the window only, with dialog "Review transactions" open');
      });
    }

    it('keeps searching the page behind a dialog that is not modal, and says nothing about a modal dialog', async () => {
      const session = await open(shell(`${BEHIND}<div role="dialog" aria-labelledby="review-title" style="position:fixed;top:40px;right:20px;background:#fff">${INSIDE}</div>`));
      expect(passed(await step(session, 'expect-text "Green Basket Market"'))).not.toContain('modal');
      expect(passed(await step(session, 'click "Edit Green Basket Market"'))).not.toContain('modal');
      expect(await pageNow().evaluate(() => (window as unknown as { behindClicked?: boolean }).behindClicked ?? false)).toBe(true);
    });

    it('reaches a choice list the modal dialog portals outside itself, and one opened from the page with no dialog', async () => {
      const portaled = await open(
        shell(
          `<div aria-hidden="true" data-aria-hidden="true">${BEHIND}</div><div role="dialog" aria-labelledby="review-title" style="position:fixed;top:40px;left:40px;background:#fff">${INSIDE}<button role="combobox" aria-expanded="true" aria-controls="category-list">Category</button></div><div style="position:fixed;top:300px;left:40px;background:#fff"><div role="listbox" id="category-list"><div role="option" onclick="window.picked='Groceries'">Groceries</div></div></div>`,
        ),
      );
      expect(passed(await step(portaled, 'click Groceries'))).toContain('option "Groceries"');
      expect(await pageNow().evaluate(() => (window as unknown as { picked?: string }).picked)).toBe('Groceries');
      expect(passed(await step(portaled, 'expect-no-text "Green Basket Market"'))).toContain(NOT_SEARCHED);
      await context?.close();
      const plain = await open(
        shell(
          `<main><h1>Budget</h1><button role="combobox" aria-expanded="true" aria-controls="month-list">Month</button></main><div style="position:fixed;top:300px;left:40px;background:#fff"><div role="listbox" id="month-list"><div role="option" onclick="window.picked='December'">December</div></div></div>`,
        ),
      );
      expect(passed(await step(plain, 'click December'))).not.toContain('modal');
      expect(await pageNow().evaluate(() => (window as unknown as { picked?: string }).picked)).toBe('December');
    });

    const IN_MODAL_POPUPS = `<div aria-hidden="true" data-aria-hidden="true">${BEHIND}</div><div aria-hidden="true" data-aria-hidden="true" style="position:fixed;inset:0;background:rgba(0,0,0,.5)"></div><div role="dialog" aria-labelledby="review-title" style="position:fixed;top:20px;left:20px;width:400px;background:#fff;padding:8px">${INSIDE}<button role="combobox" aria-expanded="true" aria-controls="category-list">Category</button><button aria-expanded="true" aria-controls="term-pop">backdoor</button></div><div style="position:fixed;top:260px;left:20px;background:#fff;padding:8px"><div role="listbox" id="category-list"><div role="option">Groceries</div><div role="option">Dining out</div></div></div><div role="dialog" id="term-pop" style="position:fixed;top:400px;left:20px;background:#fff;padding:8px"><p>A two-step workaround for high earners</p></div>`;
    const UNLINKED_POPOVER = '<div role="dialog" style="position:fixed;top:500px;left:20px;background:#fff;padding:8px"><p>Opened with no link back to its button</p></div>';
    const POPUP_PLACE = 'in a list, popover or message over dialog "Review transactions"';

    it('searches the lists and popovers open over the modal dialog with text steps, and lists them in names and snapshot', async () => {
      const inPopup = async (session: Session, text: string) => {
        const found = passed(await step(session, `expect-text "${text}"`));
        expect(found, text).toContain(POPUP_PLACE);
        expect(found, text).toContain('(modal: the page behind "Review transactions" was not searched)');
        const still = failed(await step(session, `expect-no-text "${text}"`));
        expect(still, text).toMatch(/is still shown/);
        expect(still, text).toContain(POPUP_PLACE);
      };
      const session = await open(shell(IN_MODAL_POPUPS));
      for (const text of ['Dining out', 'A two-step workaround for high earners']) await inPopup(session, text);
      expect(passed(await step(session, 'expect-no-text "Green Basket Market"'))).toContain(NOT_SEARCHED);
      expect(failed(await step(session, 'expect-text "Green Basket Market"'))).toContain(`not shown in ${NOT_SEARCHED}, nor in the lists, popovers or messages open over it`);
      const named = passed(await step(session, 'names'));
      expect(named).toContain('and the lists, popovers or messages open over it');
      expect(named).toContain('listbox: nothing chosen (2 options)');
      expect(named).toContain('button "Save"');
      expect(passed(await step(session, 'snapshot'))).toContain('A two-step workaround for high earners');
      await context?.close();
      const unlinked = await open(shell(IN_MODAL_POPUPS).replace('</body>', `${UNLINKED_POPOVER}</body>`));
      await inPopup(unlinked, 'Opened with no link back to its button');
      expect(passed(await step(unlinked, 'expect-no-text "Green Basket Market"'))).toContain(NOT_SEARCHED);
    });

    it('searches a status message shown in a later layer over the modal dialog, and not a live region drawn too small to see', async () => {
      const status = '<div role="status" aria-live="polite" style="position:fixed;top:520px;left:20px;background:#fff;padding:8px">Saved 4 rows</div>';
      const announcer = '<div aria-live="assertive" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Announced only</div>';
      const session = await open(shell(IN_MODAL_POPUPS).replace('</body>', `${status}${announcer}</body>`));
      expect(passed(await step(session, 'expect-text "Saved 4 rows"'))).toContain(POPUP_PLACE);
      expect(failed(await step(session, 'expect-no-text "Saved 4 rows"'))).toContain(POPUP_PLACE);
      expect(passed(await step(session, 'expect-no-text "Announced only"'))).toContain(NOT_SEARCHED);
    });

    it('searches the page again while a dialog is closing, since a person sees the page through it', async () => {
      const session = await open(shell(`<div aria-hidden="true" data-aria-hidden="true">${BEHIND}</div><div role="dialog" aria-modal="true" data-state="closed" aria-labelledby="review-title" style="position:fixed;top:400px;left:40px;background:#fff;padding:12px">${INSIDE}</div>`));
      const shown = failed(await step(session, 'expect-no-text "Green Basket Market"'));
      expect(shown).toMatch(/is still shown/);
      expect(shown).not.toContain('was not searched');
    });

    it('names the modal dialog in the result of select', async () => {
      const session = await open(shell(`${BEHIND}<div role="dialog" aria-modal="true" aria-labelledby="review-title">${INSIDE}<label>As of month <select><option>Oct</option><option>Nov</option></select></label></div>`));
      expect(passed(await step(session, 'select "As of month" Nov'))).toContain(`chose "Nov" in combobox "As of month" in ${NOT_SEARCHED}`);
    });

    it('searches only the dialog for a region named inside it while it is open', async () => {
      const session = await open(shell(FORMS['page hidden like Radix']));
      expect(passed(await step(session, 'expect-text "HARBORVIEW GROCER" in "Review transactions"'))).toContain('HARBORVIEW GROCER');
      expect(failed(await step(session, 'expect-text "Green Basket Market" in "Spending"'))).toMatch(/No card, row, list item, section or dialog is named "Spending"/);
    });
  });

  describe('screenshot full', () => {
    const tall = appShell(`<div style="height:2400px;padding:8px">Top of the page<div style="position:absolute;top:2300px">Bottom line</div></div>`);

    it('captures what the main area scrolls, states the real pixel size, and puts the window back', async () => {
      const session = await open(tall);
      const result = passed(await step(session, 'screenshot tall.png full'));
      const size = imageSize(readFileSync(path.join(out, 'tall.png')));
      expect(size?.width).toBe(1024);
      expect(size?.height ?? 0).toBeGreaterThanOrEqual(2400);
      expect(result).toContain(`(${size?.width}x${size?.height} px): the whole page`);
      expect(result).toMatch(/the window grew to 1024x\d+ for the shot and is back to 1024x700/);
      expect(pageNow().viewportSize()).toEqual(VIEWPORT);
    });

    it('leaves out how much the main area scrolls while a dialog is open, since that is the page behind it', async () => {
      const session = await open(appShell(`<div style="height:2400px">Tall page</div><div role="dialog" aria-modal="true" aria-label="Review transactions" style="position:fixed;inset:80px;background:#fff">Rows</div>`));
      const result = passed(await step(session, 'screenshot dialog.png'));
      expect(result).toMatch(/\(1024x700 px\): the window only, with dialog "Review transactions" open$/);
    });

    it('says a plain screenshot is the window only and how much the main area hides', async () => {
      const session = await open(tall);
      const result = passed(await step(session, 'screenshot window.png'));
      expect(result).toMatch(/\(1024x700 px\): the window only; the main area scrolls [\d,]+ px more \(use full to capture it\)/);
    });

    it('fails, saving nothing, when a box keeps content scrolled inside itself', async () => {
      const session = await open(
        appShell(`<div style="height:1200px">Top<div style="height:200px;overflow-y:auto;border:1px solid"><div style="height:2000px">Long list</div></div></div>`),
      );
      const problem = failed(await step(session, 'screenshot stuck.png full'));
      expect(problem).toMatch(/Could not capture the whole page: <div> "Long list" keeps 1,8\d\d of its 2,0\d\d px scrolled inside itself/);
      expect(existsSync(path.join(out, 'stuck.png'))).toBe(false);
      expect(pageNow().viewportSize()).toEqual(VIEWPORT);
    });

    it('says when the whole-page image cannot show what the page scrolls sideways', async () => {
      const session = await open(appShell(`<div style="height:1200px;width:1400px">Tall and wide</div>`));
      expect(passed(await step(session, 'screenshot wide.png full'))).toMatch(/the whole page[\s\S]*; the page also scrolls 557 px sideways, which the image does not show/);
    });

    it('fails when the page is taller than one screenshot can hold', async () => {
      const session = await open(appShell(`<div style="height:20000px">Very tall</div>`));
      expect(failed(await step(session, 'screenshot huge.png full'))).toMatch(/taller than the 16,000 px one screenshot can hold/);
    });
  });

  describe('expect-no-sideways-scroll', () => {
    it('passes when everything fits, and lists a box that is meant to scroll sideways on its own', async () => {
      const session = await open(
        appShell(`<p>Fine</p><div aria-label="Holdings table" style="overflow-x:auto;width:300px"><table style="width:900px"><tr><td>Wide table</td></tr></table></div>`),
      );
      const result = passed(await step(session, 'expect-no-sideways-scroll'));
      expect(result).toMatch(/nothing scrolls sideways at 1024 px wide: the page, the main area fit/);
      expect(result).toMatch(/"Holdings table" scrolls sideways inside its own box by 600 px/);
    });

    it('fails when the main area can scroll sideways, naming the widest thing and by how much', async () => {
      const session = await open(appShell(`<div style="width:1400px">Wide banner</div>`));
      expect(failed(await step(session, 'expect-no-sideways-scroll'))).toMatch(
        /the main area can scroll sideways by 557 px at 1024 px wide; the worst offender is <div> "Wide banner", 557 px past the edge/,
      );
    });

    it('fails when the page itself can scroll sideways', async () => {
      const session = await open(shell(`<div style="width:1300px">Too wide</div>`));
      expect(failed(await step(session, 'expect-no-sideways-scroll'))).toMatch(/^the page can scroll sideways by 276 px/);
    });

    it('fails when something is cut off by the right edge even though nothing scrolls', async () => {
      const session = await open(
        shell(`<div style="width:100vw;height:100vh;overflow:hidden"><header style="display:flex"><span style="flex:none;width:1100px">A very long title</span><button style="flex:none;width:80px">Save</button></header></div>`),
      );
      const outcome = await step(session, 'expect-no-sideways-scroll');
      expect(failed(outcome)).toMatch(/hides 156 px of content past its right edge \(overflow hidden\) at 1024 px wide; the worst offender is button "Save", 156 px past the edge/);
      expect(!outcome.ok && outcome.details?.join('\n')).toMatch(/button "Save" is cut off by the right edge of the window by 156 px/);
    });

    it('fails when an open dialog can scroll sideways', async () => {
      const session = await open(
        appShell(
          `<p>Behind</p><div role="dialog" aria-label="Review transactions" style="position:fixed;left:100px;top:40px;width:600px;max-height:400px;overflow-y:auto;background:#fff;border:1px solid"><table style="width:900px"><tr><td>Row</td></tr></table></div>`,
        ),
      );
      expect(failed(await step(session, 'expect-no-sideways-scroll'))).toMatch(/dialog "Review transactions" can scroll sideways by 30\d px/);
    });
  });

  describe('expect-no-sideways-scroll, content hidden past a right edge', () => {
    it('fails a box that hides wide content behind overflow hidden inside the window', async () => {
      const session = await open(
        appShell(`<div style="margin-right:24px;overflow-x:hidden"><table style="width:1800px"><tr><td>Date</td><td style="text-align:right">Amount column far right</td></tr></table></div>`),
      );
      expect(failed(await step(session, 'expect-no-sideways-scroll'))).toMatch(/^<div> "Date Amount column far right" hides 9\d\d px of content past its right edge \(overflow hidden\) at 1024 px wide/);
    });

    it('fails a main area that hides its overflow', async () => {
      const session = await open(
        shell(`<div style="display:flex;height:100vh"><aside style="width:180px">Side</aside><main style="flex:1;min-width:0;overflow:hidden;margin-right:8px"><div style="width:1400px">Wide banner <button style="float:right">Save</button></div></main></div>`),
      );
      expect(failed(await step(session, 'expect-no-sideways-scroll'))).toMatch(/^the main area hides 5\d\d px of content past its right edge \(overflow hidden\)/);
    });

    it('leaves deliberate one-line truncation alone', async () => {
      const session = await open(appShell(`<p style="width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">A very long account name that is cut with an ellipsis on purpose</p>`));
      passed(await step(session, 'expect-no-sideways-scroll'));
    });

    it('lists every offender under the failure and names what sets the page width', async () => {
      const session = await open(shell(`<div style="position:absolute;left:1100px;width:200px;height:10px;opacity:0" aria-label="Far marker"></div><div style="width:100vw;overflow:hidden"><p style="white-space:nowrap;margin:0">${'Long unbroken words '.repeat(12)}</p></div>`));
      const outcome = await step(session, 'expect-no-sideways-scroll');
      expect(failed(outcome)).toMatch(/^the page can scroll sideways by 276 px at 1024 px wide; the worst offender is <div> "Far marker" \(not visible\) sets the page width, 276 px past the edge \(\d+ more listed below\)/);
      expect(!outcome.ok && outcome.details?.join('\n')).toMatch(/text "Long unbroken words[^"]*" in <p> "Long unbroken words[^"]*" is cut off by the right edge of the window by 8\d\d px/);
    });
  });


  describe('text fields that show only part of their value', () => {
    const rows = appShell(`<label>Merchant name for row 2 <input style="width:120px" value="HARBORVIEW GROCERY AND DELI MARKET #2214"></label> <label>Amount <input style="width:120px" value="45.67"></label>`);

    it('keeps the layout verdict about the page, and lists a field that holds more than it shows in its own words', async () => {
      const session = await open(rows);
      const outcome = await step(session, 'expect-no-sideways-scroll');
      expect(passed(outcome)).toMatch(/nothing scrolls sideways at 1024 px wide[\s\S]*1 text field shows only part of its value, listed below; check fields with expect-whole-values/);
      expect(outcome.ok && outcome.details).toContainEqual(expect.stringMatching(/^field: textbox "Merchant name for row 2" shows only part of its value: \d+ px of it is past its right edge/));
    });

    it('expect-whole-values fails on such a field and passes when every value fits', async () => {
      const session = await open(rows);
      expect(failed(await step(session, 'expect-whole-values'))).toMatch(/^textbox "Merchant name for row 2" shows only part of its value: \d+ px of it is past its right edge \("HARBORVIEW GROCERY/);
      expect(passed(await step(session, 'fill "Merchant name for row 2" HARBORVIEW'))).toMatch(/holds "HARBORVIEW"/);
      expect(passed(await step(session, 'expect-whole-values'))).toMatch(/every text field shown in the main area shows its whole value \(2 checked\)/);
    });
  });

  describe('screenshot full and boxes that scroll sideways inside themselves', () => {
    it('says the whole-page image does not show what boxes scroll sideways', async () => {
      const session = await open(appShell(`<div style="height:1200px"><div aria-label="Positions table" style="overflow-x:auto;width:300px"><table style="width:900px"><tr><td>Wide</td></tr></table></div></div>`));
      expect(passed(await step(session, 'screenshot inner.png full'))).toMatch(/; 1 box scrolls sideways inside itself \(<div> "Positions table"|"Positions table".*up to 600 px\), which the image does not show/);
    });
  });

  describe('expect-contrast refuses what it cannot measure', () => {
    it('refuses a veil drawn over the label from inside its own element', async () => {
      const session = await open(shell(`<button style="position:relative;background:#fff;color:#111;border:1px solid #111;padding:8px 16px">Save changes<span style="position:absolute;inset:0;background:rgba(255,255,255,0.85)"></span></button>`));
      expect(failed(await step(session, 'expect-contrast "Save changes"'))).toMatch(/Could not measure[\s\S]*something is drawn over "Save changes"/);
    });

    it('refuses a background layer drawn at less than full opacity', async () => {
      const session = await open(shell(`<div style="position:relative;height:40px;background:#fff"><div style="position:absolute;inset:0;background:#000;opacity:0.05"></div><p style="position:relative;margin:0;color:#888">Sibling layer text</p></div>`));
      expect(failed(await step(session, 'expect-contrast "Sibling layer text"'))).toMatch(/Could not measure[\s\S]*a layer behind the text \(<div>\) is drawn at 5% opacity/);
    });

    it('refuses an image behind, a filter, text outside the window, nothing opaque behind, and transparent text', async () => {
      const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
      const session = await open(
        `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:16px sans-serif;color:#111}</style></head><body><div id="root">
          <div style="position:relative;background:#fff"><img src="${pixel}" style="position:absolute;inset:0;width:100%;height:100%"><p style="position:relative;margin:0">Over a photo</p></div>
          <p style="background:#fff;filter:contrast(2)">Filtered words</p>
          <p style="background:#fff;position:fixed;top:1500px;left:0">Far below</p>
          <p>Nothing behind</p>
          <p style="background:#fff;color:transparent">Clear words</p>
        </div></body></html>`,
      );
      expect(failed(await step(session, 'expect-contrast "Over a photo"'))).toMatch(/an image \(<img>\) is drawn behind the text/);
      expect(failed(await step(session, 'expect-contrast "Filtered words"'))).toMatch(/a filter or blend mode on <p> "Filtered words" changes the colours/);
      expect(failed(await step(session, 'expect-contrast "Nothing behind"'))).toMatch(/nothing opaque is drawn behind the text/);
      expect(failed(await step(session, 'expect-contrast "Clear words"'))).toMatch(/is transparent/);
      expect(failed(await step(session, 'expect-contrast "Far below"'))).toMatch(/is outside the window/);
    });
  });

  describe('expect-contrast', () => {
    const swatches = shell(`
      <p style="color:#111;background:#fff">Readable text</p>
      <p style="color:#aaa;background:#fff">Faint text</p>
      <p style="font-size:24px;color:#888;background:#fff">Big grey</p>
      <p style="font-size:16px;color:#888;background:#fff">Small grey</p>
      <div style="background:#000"><p style="background:rgba(255,255,255,0.5);color:#000">Half white</p></div>
      <div style="background:linear-gradient(red, blue)"><span style="color:#fff">On a gradient</span></div>
      <p style="opacity:0.5;color:#000;background:#fff">Faded</p>
      <p style="color:oklch(0.25 0 0);background:#fff">Modern colour</p>
      <div style="position:relative"><p style="color:#000;background:#fff">Hidden under</p><div style="position:absolute;inset:0;background:#fff">Cover</div></div>`);

    it('passes readable text and prints the measured ratio and colours', async () => {
      const session = await open(swatches);
      expect(passed(await step(session, 'expect-contrast "Readable text"'))).toMatch(/has contrast 18\.\d\d:1 for "Readable text" \(#111111 on #ffffff, 16 px weight 400, normal text, needs 4\.5\)/);
    });

    it('fails text below 4.5:1', async () => {
      const session = await open(swatches);
      expect(failed(await step(session, 'expect-contrast "Faint text"'))).toMatch(/has contrast 2\.3\d:1 for "Faint text"[\s\S]*below the 4\.5:1 it needs/);
    });

    it('holds large text to 3:1 and normal text of the same colour to 4.5:1', async () => {
      const session = await open(swatches);
      expect(passed(await step(session, 'expect-contrast "Big grey"'))).toMatch(/3\.5\d:1[\s\S]*large text, needs 3\)/);
      expect(failed(await step(session, 'expect-contrast "Small grey"'))).toMatch(/3\.5\d:1[\s\S]*normal text, needs 4\.5/);
    });

    it('uses a ratio given in the step', async () => {
      const session = await open(swatches);
      expect(failed(await step(session, 'expect-contrast "Big grey" 4.5:1'))).toMatch(/needs 4\.5\)[\s\S]*below the 4\.5:1/);
    });

    it('measures text split over several elements once per colour', async () => {
      const session = await open(shell(`<p style="color:#333;background:#fff"><span>4</span> of <span>4</span> rows will be saved</p>`));
      const outcome = await step(session, 'expect-contrast "4 of 4 rows will be saved"');
      expect(passed(outcome)).toMatch(/for "4 of 4 rows will be saved" \(#333333 on #ffffff/);
      expect(outcome.ok && outcome.details).toBeUndefined();
    });

    it('composites a see-through background over what is behind it', async () => {
      const session = await open(swatches);
      expect(passed(await step(session, 'expect-contrast "Half white"'))).toMatch(/#000000 on #(7f7f7f|808080)/);
    });

    it('reads modern CSS colours through the browser', async () => {
      const session = await open(swatches);
      expect(passed(await step(session, 'expect-contrast "Modern colour"'))).toMatch(/for "Modern colour" \(#[0-9a-f]{6} on #ffffff/);
    });

    it('fails with "could not measure" when a decorative layer may sit behind the text', async () => {
      const session = await open(
        shell(`<div style="background:#fff"><p class="deco" style="position:relative;color:#000">Decorated</p></div>`, '<style>.deco::before{content:"";position:absolute;inset:0;background:#000;z-index:-1}</style>'),
      );
      expect(failed(await step(session, 'expect-contrast Decorated'))).toMatch(/Could not measure[\s\S]*decorative layer \(::before on <p> "Decorated"\)/);
    });

    it('fails with "could not measure" on a gradient or covered text, and measures a faded element through its opacity', async () => {
      const session = await open(swatches);
      expect(failed(await step(session, 'expect-contrast "On a gradient"'))).toMatch(/Could not measure the contrast of "On a gradient"[\s\S]*image or gradient/);
      expect(failed(await step(session, 'expect-contrast Faded'))).toMatch(/has contrast 3\.9\d:1 for "Faded" \(#(7f7f7f|808080) on #ffffff[\s\S]*through 50% opacity[\s\S]*below/);
      expect(failed(await step(session, 'expect-contrast "Hidden under"'))).toMatch(/Could not measure[\s\S]*something is drawn over/);
    });
  });


  describe('expect-contrast samples every line and both ends', () => {
    it('fails a paragraph whose second line sits on a dark band, and a line that runs from white onto one', async () => {
      const session = await open(
        shell(`
          <div style="position:relative;width:300px;background:#fff">
            <div style="position:absolute;left:0;right:0;top:24px;height:24px;background:#111"></div>
            <p style="position:relative;margin:0;line-height:24px;color:#222">Words on the first line that wrap onto a second line</p>
          </div>
          <div style="position:relative;width:600px;background:#fff;margin-top:16px">
            <div style="position:absolute;top:0;bottom:0;left:200px;right:0;background:#111"></div>
            <p style="position:relative;margin:0;white-space:nowrap;color:#222">Words that run from white onto the dark band</p>
          </div>`),
      );
      const wrapped = await step(session, 'expect-contrast "Words on the first line that wrap onto a second line"');
      expect(failed(wrapped)).toMatch(/has contrast 1\.\d\d:1 for "Words on the first line that wrap onto a second[^"]*" \(#222222 on #111111[\s\S]*of line 2\)[\s\S]*below the 4\.5:1 it needs/);
      const across = await step(session, 'expect-contrast "Words that run from white onto the dark band"');
      expect(failed(across)).toMatch(/has contrast 1\.\d\d:1 [\s\S]*#222222 on #111111[\s\S]*at the right end of line 1[\s\S]*below/);
    });

    it('says how many points it measured on how many lines', async () => {
      const session = await open(shell(`<p style="width:200px;line-height:24px;color:#111;background:#fff">A readable paragraph that wraps onto more than one line of text</p>`));
      expect(passed(await step(session, 'expect-contrast "A readable paragraph that wraps onto more than one line of text"'))).toMatch(/the worst of \d+ points measured on [2-9] lines/);
    });
  });

  describe('expect-contrast through a faded box', () => {
    it('blends a faded row over the plain colour behind it and measures the colours a person sees', async () => {
      const session = await open(
        shell(`<div style="background:#fff">
          <div style="opacity:0.6"><p style="margin:0;color:#111;background:#fff">Duplicate row</p></div>
          <div style="opacity:0.6"><p style="margin:0;color:#777;background:#fff">Faint duplicate</p></div>
        </div>`),
      );
      expect(passed(await step(session, 'expect-contrast "Duplicate row"'))).toMatch(/for "Duplicate row" \(#707070 on #ffffff, [\s\S]*through 60% opacity/);
      expect(failed(await step(session, 'expect-contrast "Faint duplicate"'))).toMatch(/for "Faint duplicate" \(#adadad on #ffffff[\s\S]*through 60% opacity[\s\S]*below the 4\.5:1 it needs/);
    });

    it('still refuses a faded box over an image, where the colour behind cannot be read', async () => {
      const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
      const session = await open(shell(`<div style="position:relative;background:#fff"><img src="${pixel}" style="position:absolute;inset:0;width:100%;height:100%"><div style="position:relative;opacity:0.6"><p style="margin:0;color:#111">Faded over a photo</p></div></div>`));
      expect(failed(await step(session, 'expect-contrast "Faded over a photo"'))).toMatch(/Could not measure[\s\S]*an image \(<img>\) is drawn behind the text/);
    });
  });


  describe('the failure screenshot shows what failed', () => {
    const far = appShell(`<div style="height:1600px">Top of the check-in</div><div style="border:1px solid #ccc;padding:8px">Partner Savings<br><label>balance for Partner Savings <input value="12000"></label></div><div style="height:600px"></div>`);
    const inView = () =>
      pageNow().evaluate(() => {
        const input = document.querySelector('input');
        if (input === null) return false;
        const rect = input.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= window.innerHeight;
      });

    it('scrolls the failing control into view, outlines it for the shot, and leaves no outline behind', async () => {
      const session = await open(far);
      expect(await inView()).toBe(false);
      failed(await step(session, 'expect-empty "balance for Partner Savings"', 2));
      const evidence = await session.failureEvidence(2);
      expect(evidence.outlined).toBe('textbox "balance for Partner Savings"');
      expect(await inView()).toBe(true);
      expect(await pageNow().evaluate(() => document.querySelectorAll('[data-cairn-drive-outline]').length)).toBe(0);
      expect(evidence.screenshot !== null && existsSync(evidence.screenshot)).toBe(true);
    });

    it('records nothing about scrolling for the shot of a control step, since that shot is not measured, and keeps its line', async () => {
      const session = await open(far);
      failed(await step(session, 'expect-empty "balance for Partner Savings"', 2));
      await session.failureEvidence(2);
      expect(await inView()).toBe(true);
      failed(await step(session, 'expect-empty "balance for Partner Savings"', 3));
      const again = await session.failureEvidence(3);
      expect(again.outlined).toBe('textbox "balance for Partner Savings"');
      expect('scrolledForShot' in again).toBe(false);
      expect(JSON.parse(JSON.stringify(again))).not.toHaveProperty('scrolledForShot');
      expect(failureShotNote(again)).toBe(' (scrolled to textbox "balance for Partner Savings" and outlined it in red)');
    });

    it('outlines the region when the step named one and nothing inside it was found', async () => {
      const session = await open(far);
      failed(await step(session, 'expect-text "Saved" in "Partner Savings"', 3));
      expect((await session.failureEvidence(3)).outlined).toBe('card "Partner Savings"');
    });

    it('says nothing was outlined when the step had no target on the page', async () => {
      const session = await open(far);
      failed(await step(session, 'expect-text "Nowhere at all"', 4));
      expect((await session.failureEvidence(4)).outlined).toBeNull();
    });
  });

  describe('the driver leaves no mark in the page when a step ends', () => {
    const CARD = '<div style="border:1px solid #999;padding:8px;margin:8px 0"><div>Gas</div><p>Partner Car · all payers</p><button>Edit gas categories</button></div>';
    const BODY = `<h2>Vehicles</h2><p>Partner Car</p>${CARD}<label>Name <input value="Partner Car" size="30"></label> <label>Note <input></label>`;
    const BODIES: Record<string, string> = {
      'nothing open': shell(`<main>${BODY}</main>`),
      'a dialog open': shell(
        `<div aria-hidden="true"><main><h2>Behind</h2></main></div><div role="dialog" aria-modal="true" aria-label="Edit vehicle" style="position:fixed;top:10px;left:10px;right:10px;background:#fff;padding:12px;border:1px solid #999">${BODY} <button role="combobox" aria-expanded="true" aria-controls="payers">Payer</button></div><div role="listbox" id="payers" aria-label="Payers" style="position:fixed;bottom:10px;left:10px;background:#fff;border:1px solid #999;padding:8px"><div role="option" aria-selected="false">Ray</div></div>`,
      ),
      'a popover open': shell(`<main>${BODY}</main><div role="dialog" aria-label="Pick a payer" style="position:fixed;top:10px;right:10px;background:#fff;padding:8px;border:1px solid #999"><p>Ray</p><label>Search <input value="Ray"></label></div>`),
    };
    const FIELDS = '<input value="in a frame"><textarea>notes</textarea><div contenteditable="true" style="color:#333">free text</div>';
    const SHADOW = '<div class="host"></div><script>document.querySelector(".host").attachShadow({ mode: "open" }).innerHTML = "<input><textarea></textarea>";</script>';
    const serving = (page_: (address: string) => string): Promise<{ port: number; close: () => Promise<void> }> =>
      new Promise((resolve) => {
        const server = createHttpServer((request, response) => {
          const html = page_((request.url ?? '/').split('?')[0]);
          response.writeHead(html === '' ? 404 : 200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
          response.end(html);
        });
        server.listen(0, '127.0.0.1', () => {
          const address = server.address();
          resolve({
            port: typeof address === 'object' && address !== null ? address.port : 0,
            close: () =>
              new Promise<void>((done) => {
                server.closeAllConnections();
                server.close(() => done());
              }),
          });
        });
      });
    let own = { port: 0, close: async () => undefined as void };
    let away = { port: 0, close: async () => undefined as void };
    beforeAll(async () => {
      if (!RUN) return;
      away = await serving(() => shell(`${FIELDS}${SHADOW}`));
      const frames = () => `<iframe src="/inner" width="300" height="90"></iframe><iframe src="http://localhost:${away.port}/away" width="300" height="90"></iframe><iframe srcdoc="<input>" width="200" height="40"></iframe>`;
      own = await serving((address) =>
        address === '/frames'
          ? shell(`<main>${BODY}${frames()}${SHADOW}</main>`)
          : address === '/inner'
            ? shell(`${FIELDS}<iframe src="/deep" width="200" height="30"></iframe>`)
            : address === '/deep'
              ? shell('<input value="deep">')
              : address === '/k8-data.json'
                ? '{}'
                : '',
      );
    });
    afterAll(async () => {
      await context?.close();
      context = null;
      await own.close();
      await away.close();
    });
    const openFrames = async (extra: Partial<SessionOptions> = {}, from = browser): Promise<Session> => {
      if (from === null) throw new Error('no browser');
      context = await from.newContext({ viewport: VIEWPORT });
      const opened = await context.newPage();
      globalPage(opened);
      const baseUrl = `http://127.0.0.1:${own.port}/`;
      await opened.goto(`${baseUrl}frames`, { waitUntil: 'load' });
      expect(opened.frames().map((frame) => frame.url())).toEqual([`${baseUrl}frames`, `${baseUrl}inner`, `http://localhost:${away.port}/away`, 'about:srcdoc', `${baseUrl}deep`]);
      return Session.attach(opened, { baseUrl, out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs: 1_000, bootMs: 5_000, allowNetwork: true, ...extra });
    };
    const PAGES: Record<string, () => Promise<Session>> = {
      ...Object.fromEntries(Object.entries(BODIES).map(([state, body]) => [state, () => open(body)])),
      'frames of every kind in it': () => openFrames(),
    };
    const STEPS: Array<[string, 'pass' | 'fail', string?, string[]?]> = [
      ['expect-text "Partner Car"', 'pass'],
      ['expect-text "Zebra crossing"', 'fail'],
      ['expect-text "Partner Car · all payers" in "Gas"', 'pass'],
      ['expect-text "Zebra crossing" in "Gas"', 'fail'],
      ['expect-no-text "Zebra"', 'pass'],
      ['expect-no-text "Partner Car"', 'fail'],
      ['snapshot', 'pass'],
      ['snapshot in "Gas"', 'pass'],
      ['names', 'pass'],
      ['expect-enabled "Edit gas categories" in "Gas"', 'pass'],
      ['expect-disabled "Edit gas categories" in "Gas"', 'fail'],
      ['expect-contrast "Vehicles"', 'pass'],
      ['expect-whole-values', 'pass'],
      ['expect-no-sideways-scroll', 'pass'],
      ['screenshot leave.png', 'pass'],
      ['screenshot leave-full.png full', 'pass'],
      ['console', 'pass'],
      ['expect-no-console-errors', 'pass'],
      ['expect-no-console-errors', 'fail', "console.error('[browser-shim/dialog] save dialog stubbed')"],
      ['expect-no-console-warnings', 'pass'],
      ['expect-no-console-warnings', 'fail', "console.warn('The width(0) and height(0) of chart should be greater than 0')"],
      ['expect-one-main-area', 'pass'],
      ['expect-one-main-area', 'fail', "document.getElementById('root').append(Object.assign(document.createElement('main'), { textContent: 'A second main area' }))"],
      ['hold-requests /k8-data.json', 'pass'],
      ['hold-requests /frames', 'pass'],
      ['expect-text "Partner Car"', 'pass', undefined, ['hold-requests /k8-data.json']],
      ['expect-text "Zebra crossing"', 'fail', undefined, ['hold-requests /k8-data.json']],
      ['click "Edit gas categories"', 'pass', undefined, ['hold-requests /k8-data.json']],
      ['release-requests', 'fail'],
      ['release-requests', 'pass', "void (window.k8 = fetch(new URL('/k8-data.json', location.protocol === 'http:' ? location.href : 'http://localhost/')).catch(() => null))", ['hold-requests /k8-data.json']],
    ];
    const html = async (): Promise<string> => {
      const read = () => {
        const roots: Array<Document | ShadowRoot> = [document];
        const parts = [document.documentElement.outerHTML];
        for (let i = 0; i < roots.length; i += 1) {
          for (const el of Array.from(roots[i].querySelectorAll('*'))) {
            if (el.shadowRoot === null) continue;
            roots.push(el.shadowRoot);
            parts.push(`in a shadow root: ${el.shadowRoot.innerHTML}`);
          }
        }
        return parts.join('\n');
      };
      const frames = pageNow().frames();
      const parts = await Promise.all(frames.map((frame) => frame.evaluate(read)));
      return parts.map((part, i) => `${frames[i].url()}: ${part}`).join('\n');
    };
    const changed = (before: string, after: string): string | null => {
      if (before === after) return null;
      let at = 0;
      while (at < before.length && before[at] === after[at]) at += 1;
      return `the page differs at character ${at}: before ...${before.slice(Math.max(0, at - 80), at + 80)}... after ...${after.slice(Math.max(0, at - 80), at + 80)}...`;
    };
    const fresh = async (opening: () => Promise<Session>): Promise<Session> => {
      await context?.close();
      return opening();
    };
    const prepare = async (session: Session, setup: string | undefined, prelude: string[] | undefined): Promise<void> => {
      if (prelude !== undefined) {
        await context?.route('http://localhost/**', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
        for (const line of prelude) passed(await step(session, line, 1));
      }
      if (setup !== undefined) await pageNow().evaluate(setup);
      for (let tries = 0; prelude !== undefined && setup !== undefined && session.heldNow().length === 0 && tries < 40; tries += 1) await pageNow().waitForTimeout(50);
    };

    const POPUP = (role: string) => `<div role="${role}" aria-label="Payer" style="position:fixed;top:10px;right:10px;background:#fff;padding:8px;border:1px solid #999">Partner</div>`;
    const behind = (body: string) => BODIES['nothing open'].replace('<main>', '<main aria-hidden="true">').replace('</main></div>', `</main></div>${body}`);
    const HIDE = "document.querySelector('main').setAttribute('aria-hidden', 'true')";
    const ROWS: Array<[string, () => Promise<Session>, ...(typeof STEPS)[number]]> = [
      ...Object.entries(PAGES).flatMap(([state, opening]) => STEPS.map((row): [string, () => Promise<Session>, ...(typeof STEPS)[number]] => [state, opening, ...row])),
      ['the main area in a closed details', () => open(BODIES['nothing open'].replace('<main>', '<p>Partner Car</p><details><summary>More</summary><main>').replace('</main>', '</main></details>')), 'expect-one-main-area', 'fail'],
      ['a second main area written MAIN', () => open(BODIES['nothing open'].replace('</main>', '</main><div role="MAIN">Two</div>')), 'expect-one-main-area', 'fail'],
      ['the main area hidden and nothing open', () => open(behind('')), 'expect-one-main-area', 'fail'],
      ['the main area hidden and a menu open beside other words', () => open(behind(`<p>Other words</p>${POPUP('menu')}`)), 'expect-one-main-area', 'fail'],
      ['the main area hidden and frames of every kind in it', PAGES['frames of every kind in it'], 'expect-one-main-area', 'fail', HIDE],
      ['the main area hidden behind an open menu', () => open(behind(POPUP('menu'))), 'expect-one-main-area', 'pass'],
      ['the main area hidden behind an open list', () => open(behind(POPUP('listbox'))), 'expect-one-main-area', 'pass'],
      ['the main area hidden behind an open popover', PAGES['a popover open'], 'expect-one-main-area', 'pass', HIDE],
    ];
    for (const [state, opening, line, result, setup, prelude] of ROWS) {
      it(`${line}, with ${state}${prelude === undefined ? '' : ` after ${prelude.join(', ')}`}: the page after the step${result === 'fail' ? ' and its failure evidence' : ''} is the page before it`, async () => {
        const session = await fresh(opening);
        await prepare(session, setup, prelude);
        const before = await html();
        const outcome = await step(session, line, 2);
        if (result === 'pass') passed(outcome);
        else {
          failed(outcome);
          await session.failureEvidence(2);
        }
        expect(changed(before, await html())).toBeNull();
      });
      if (result === 'fail') {
        it(`${line}, with ${state}: a failure whose caller takes no evidence leaves nothing either, nor does a passing step after it`, async () => {
          const session = await fresh(opening);
          await prepare(session, setup, prelude);
          const before = await html();
          failed(await step(session, line, 2));
          expect(changed(before, await html())).toBeNull();
          passed(await step(session, 'expect-text "Partner Car"', 3));
          expect(changed(before, await html())).toBeNull();
        });
      }
    }

    it('leaves a page that open or reload loads as the server gave it, passing and failing, with and without failure evidence', async () => {
      const session = await openFrames({ bootMs: 1_500, expectMs: 500 });
      const given = await html();
      passed(await step(session, 'reload', 2));
      await pageNow().waitForLoadState('load');
      expect(changed(given, await html())).toBeNull();

      const SEARCH = '<label>Search <input value="Ray"></label>';
      const served: Record<string, string> = {
        '/spending': `<html><head></head><body><div id="root"><main><h1>Spending</h1><p>Green Basket Market</p><p>Top merchants</p>${SEARCH}</main></div></body></html>`,
        '/net-worth': `<html><head></head><body><div id="root"><main><h1>Net Worth</h1>${SEARCH}</main></div></body></html>`,
        '/roadmap': `<html><head></head><body><div id="root"></div>${SEARCH}</body></html>`,
      };
      await pageNow().route(
        (url) => url.pathname in served,
        (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html>${served[new URL(route.request().url()).pathname]}` }),
      );
      const asServed = async (address: string): Promise<void> => {
        expect(await pageNow().evaluate(() => [location.pathname, document.documentElement.outerHTML])).toEqual([address, served[address]]);
      };
      for (const line of ['open spending', 'reload']) {
        passed(await step(session, line, 3));
        await asServed('/spending');
      }
      for (const [line, address, why] of [
        ['open net-worth', '/net-worth', /"expect-text Breakdown" failed/],
        ['open roadmap', '/roadmap', /the app did not start/],
        ['reload', '/roadmap', /the app did not start/],
      ] as const) {
        expect(failed(await step(session, line, 4))).toMatch(why);
        expect((await session.failureEvidence(4)).screenshot).not.toBeNull();
        await asServed(address);
        failed(await step(session, line, 5));
        await asServed(address);
        passed(await step(session, `expect-url ${address}`, 6));
        await asServed(address);
      }
    }, 60_000);

    const keepBusy = async (frame: Frame): Promise<void> => {
      await frame.evaluate(() => {
        setTimeout(() => {
          for (;;);
        }, 0);
      });
      await new Promise((done) => setTimeout(done, 100));
    };

    it('names the frame whose marks the driver could not take out, when that frame alone does not answer', async () => {
      const apart = await chromium.launch({ args: ['--site-per-process'] });
      try {
        const session = await openFrames({ answerMs: 1_000 }, apart);
        const frame = pageNow().frames()[2];
        await keepBusy(frame);
        const outcome = await step(session, 'expect-text "Partner Car"');
        expect(passed(outcome)).toMatch(/^found/);
        expect(outcome.warnings).toEqual([`the driver could not take its marks out of the frame at ${frame.url()}, because it did not answer for 1 s; they may still be in it`]);
      } finally {
        await apart.close();
      }
    }, 60_000);

    it('names the page and every frame of it when none of them answers', async () => {
      const session = await openFrames({ answerMs: 1_000 });
      const [inner, other, written, deep] = pageNow().frames().slice(1).map((frame) => `the frame at ${frame.url()}`);
      passed(await step(session, 'hold-requests /nothing-asks-for-this.js'));
      await keepBusy(pageNow().mainFrame());
      const outcome = await step(session, 'hold-requests /nor-for-this.js');
      expect(passed(outcome)).toMatch(/^holding every request/);
      expect(outcome.warnings).toEqual([
        `the driver could not take its marks out of the page, ${inner}, ${other}, ${written} and ${deep}, because they did not answer for 1 s; they may still be in them`,
      ]);
    }, 60_000);
  });

  describe('a frame with no document of its own yet', () => {
    it('neither holds a step up nor leaves a warning, and the frames that have one are left as they were', async () => {
      const html = '<!doctype html><html><body><div id="root"><main><p>Partner Car</p><input><iframe srcdoc="<input>"></iframe></main></div></body></html>';
      const session = await open(html);
      await pageNow().waitForFunction(() => document.querySelector('iframe')?.contentDocument?.querySelector('input') !== null);
      await pageNow().context().route('http://frame.test/never-arrives', () => undefined);
      await pageNow().evaluate(() => document.querySelector('main')?.append(Object.assign(document.createElement('iframe'), { src: 'http://frame.test/never-arrives' })));
      const frames = pageNow().frames();
      expect(frames.map((frame) => frame.url())).toEqual(['about:blank', 'about:srcdoc', '']);
      const read = () => Promise.all(frames.slice(0, 2).map((frame) => frame.evaluate(() => document.documentElement.outerHTML)));
      const before = await read();
      const start = performance.now();
      for (const [line, result] of [['screenshot held-frame.png', 'pass'], ['expect-text "Partner Car"', 'pass'], ['expect-text "Zebra crossing"', 'fail']] as const) {
        const outcome = await step(session, line, 2);
        if (result === 'pass') passed(outcome);
        else {
          failed(outcome);
          expect((await session.failureEvidence(2)).screenshot).not.toBeNull();
        }
        expect(outcome.warnings).toBeUndefined();
        expect(await read()).toEqual(before);
      }
      expect(performance.now() - start).toBeLessThan(5_000);
    });
  });

  describe('text checks look where a person looks', () => {
    it('leaves the sidebar out unless full is given, and says where the text is instead', async () => {
      const session = await open(appShell('<h1>Settings</h1><p>Pick a theme.</p>', SIDEBAR));
      const problem = failed(await step(session, 'expect-text Spending'));
      expect(problem).toMatch(/"Spending" is not shown outside the sidebar; it is shown in the sidebar \(navigation "Primary"\), link "Spending"/);
      expect(passed(await step(session, 'expect-text "Spending" full'))).toMatch(/found "Spending" in the sidebar \(navigation "Primary"\), link "Spending"/);
      expect(passed(await step(session, 'expect-text Settings'))).toMatch(/found "Settings" in the main area, heading "Settings"/);
    });

    it('does with words, regions and controls inside a shadow root what Limits says', async () => {
      const inside = (kind: string) => `<section aria-label="${kind} card"><p>${kind} words</p><button>${kind} button</button><label>${kind} field <input></label></section>`;
      const session = await open(shell('<main><p>Light words</p><div id="open"></div><div id="closed"></div></main>'), VIEWPORT, { timeoutMs: 500, expectMs: 300 });
      await pageNow().evaluate(([openHtml, closedHtml]) => {
        document.getElementById('open')!.attachShadow({ mode: 'open' }).innerHTML = openHtml;
        document.getElementById('closed')!.attachShadow({ mode: 'closed' }).innerHTML = closedHtml;
      }, [inside('Open'), inside('Closed')]);
      for (const kind of ['Open', 'Closed']) {
        for (const line of [`expect-text "${kind} words"`, `wait-text "${kind} words"`]) expect(failed(await step(session, line))).toContain(`"${kind} words" is not shown in the page outside the sidebar`);
        expect(passed(await step(session, `expect-no-text "${kind} words"`))).toBe(`"${kind} words" is not shown in the whole page`);
        expect(failed(await step(session, `expect-text "${kind} words" in "${kind} card"`))).toContain(`is named "${kind} card" here`);
      }
      expect(passed(await step(session, 'click "Open button"'))).toBe('clicked button "Open button" in the main area');
      expect(passed(await step(session, 'fill "Open field" "12"'))).toBe('textbox "Open field" holds "12" in the main area');
      expect(failed(await step(session, 'expect-enabled "Open button"'))).toMatch(/a person cannot use it: it is covered by <div>/);
      expect(failed(await step(session, 'click "Closed button"'))).toContain('Nothing clickable is named "Closed button" in the page.');
      expect(failed(await step(session, 'fill "Closed field" "12"'))).toContain('has the label "Closed field" in the page.');
    });

    it('searches a navigation that is not the sidebar beside the main area, as on a page with no main area, and names it by its own name', async () => {
      const session = await open(shell('<div><nav aria-label="Setup progress"><span>About you</span> <span>Work &amp; pay</span> <span>Accounts</span></nav><h1>Tell us about you</h1><p>Your first name.</p></div>'));
      const found = await step(session, 'expect-text "Work & pay"');
      expect(passed(found)).toBe('found "Work & pay" in navigation "Setup progress", <span> "Work & pay"');
      const gone = await step(session, 'expect-no-text "Work & pay"');
      expect(failed(gone)).toMatch(/^"Work & pay" is still shown in navigation "Setup progress", <span> "Work & pay" after 1 s /);
      expect(passed(await step(session, 'expect-text "Work & pay" full'))).toBe('found "Work & pay" in navigation "Setup progress", <span> "Work & pay"');
      expect([passed(found), failed(gone)].join('\n')).not.toContain('sidebar');
    });

    it('searches a navigation in the header beside the sidebar, and still leaves the sidebar out', async () => {
      const session = await open(appShell('<h1>Settings</h1>', SIDEBAR).replace('<header style="height:40px">Header</header>', '<header style="height:40px"><nav aria-label="Account"><a href="#">Sign out</a></nav></header>'));
      expect(passed(await step(session, 'expect-text "Sign out"'))).toBe('found "Sign out" in navigation "Account", link "Sign out"');
      expect(failed(await step(session, 'expect-text "Net Worth"'))).toMatch(/^"Net Worth" is not shown outside the sidebar; it is shown in the sidebar \(navigation "Primary"\), link "Net Worth"/);
    });

    it('counts text a person reaches by scrolling the main area as shown, and scrolls it into view to check what covers it', async () => {
      const session = await open(appShell('<div style="height:2000px">Top</div><p>Far down the list</p>'));
      expect(passed(await step(session, 'expect-text "Far down the list"'))).toMatch(/found "Far down the list" in the main area, paragraph "Far down the list"$/);
      expect(failed(await step(session, 'expect-no-text "Far down the list"'))).toMatch(/still shown in the main area/);
    });

    it('leaves every box scrolled as it found it, so a list that draws only the rows near the window keeps the rows a person saw', async () => {
      const rows = 'Array.from({length:40},function(_,i){return i})';
      const session = await open(
        appShell(`<div id="virtual" style="height:200px;overflow-y:auto"><div id="rows" style="position:relative;height:1600px"></div></div><div style="height:1500px"></div><p>Far footer</p>
          <script>(function(){var box=document.getElementById('virtual');var holder=document.getElementById('rows');function draw(){holder.innerHTML=${rows}.filter(function(i){return i*40>=box.scrollTop-50&&i*40<box.scrollTop+400}).map(function(i){return '<div style="position:absolute;top:'+(i*40)+'px;height:40px">Row '+(i+1)+'</div>'}).join('')}box.addEventListener('scroll',draw);draw()})()</script>`),
      );
      expect(passed(await step(session, 'expect-text "Row 1"'))).toMatch(/found "Row 1"/);
      expect(passed(await step(session, 'expect-text "Row 9"'))).toMatch(/found "Row 9" in the main area, <div> "Row 9"$/);
      expect(passed(await step(session, 'expect-text "Far footer"'))).toMatch(/found "Far footer"/);
      await pageNow().waitForTimeout(100);
      expect(await pageNow().evaluate(() => [(document.getElementById('virtual') as HTMLElement).scrollTop, (document.querySelector('main') as HTMLElement).scrollTop])).toEqual([0, 0]);
      expect(passed(await step(session, 'expect-text "Row 1"'))).toMatch(/found "Row 1"/);
    });

    it('reads words under a sticky bar as shown once they are brought to the middle, and puts the scroll back', async () => {
      const session = await open(
        appShell(`<div style="position:sticky;top:0;height:40px;background:#fff;border-bottom:1px solid #ccc">286 of 286 tickers</div>${Array.from({ length: 80 }, (_, i) => `<p style="margin:0;height:24px">${i === 40 ? 'MVV' : `Ticker ${i + 1}`}</p>`).join('')}`),
      );
      const parked = await pageNow().evaluate(() => {
        const main = document.querySelector('main') as HTMLElement;
        const row = Array.from(main.querySelectorAll('p')).find((p) => p.textContent === 'MVV') as HTMLElement;
        main.scrollTop = row.offsetTop - main.offsetTop - 10;
        return main.scrollTop;
      });
      expect(parked).toBeGreaterThan(0);
      expect(passed(await step(session, 'expect-text MVV'))).toMatch(/found "MVV" in the main area/);
      expect(failed(await step(session, 'expect-no-text MVV'))).toMatch(/^"MVV" is still shown in the main area/);
      expect(await pageNow().evaluate(() => (document.querySelector('main') as HTMLElement).scrollTop)).toBe(parked);
    });

    it('looks only inside an open modal dialog, not at the page behind it', async () => {
      const session = await open(
        shell(
          `<main><p>Balance $5,000 behind</p></main><div style="position:fixed;inset:0;background:rgba(0,0,0,.8)"></div><div role="dialog" aria-modal="true" aria-label="Edit" style="position:fixed;top:50px;left:50px;background:#fff;border:1px solid"><p>Dialog body</p><button>Save</button></div>`,
        ),
      );
      expect(failed(await step(session, 'expect-text "Balance $5,000 behind"'))).toMatch(/not shown in dialog "Edit"/);
      expect(passed(await step(session, 'expect-text "Dialog body"'))).toMatch(/found "Dialog body" in dialog "Edit", paragraph "Dialog body"/);
      expect(passed(await step(session, 'expect-no-text "Balance $5,000 behind"'))).toBe('"Balance $5,000 behind" is not shown in dialog "Edit" (modal: the page behind "Edit" was not searched)');
    });

    it('matches whole words in the case given, and names the paragraph a match sits in', async () => {
      const session = await open(appShell('<p>Reopens guided setup with your saved answers filled in.</p><p>AAPL Apple Inc</p>'));
      expect(failed(await step(session, 'expect-text Saved'))).toMatch(/"Saved" is not shown as whole words in that case; the page shows "saved" in the main area, inside paragraph "Reopens guided setup/);
      expect(failed(await step(session, 'expect-text apple'))).toMatch(/the page shows "Apple"/);
      expect(failed(await step(session, 'expect-text guide'))).toMatch(/the page shows "guided" in the main area, inside paragraph/);
      expect(passed(await step(session, 'expect-text saved'))).toMatch(/found "saved" in the main area, inside paragraph "Reopens guided setup with your saved answers filled in\."/);
    });

    it('fails expect-no-text on another case or part of a word, since a person still sees it', async () => {
      const session = await open(appShell('<p role="alert">Could not save your changes</p>'));
      expect(failed(await step(session, 'expect-no-text "could not save"'))).toMatch(/still shown as "Could not save" in the main area, inside alert/);
      expect(passed(await step(session, 'expect-no-text "Import failed"'))).toMatch(/"Import failed" is not shown in the whole page/);
    });
  });

  describe('an amount is whole words only where no digit, point, comma or sign joins it', () => {
    it('fails an amount that is part of a signed or longer one and says what the page shows there, and lets a left-out currency mark through', async () => {
      const session = await open(appShell('<h1>Positions</h1><p>Day change <span>−</span><span>$114.00</span></p><p>Up 2.5% this year</p><p>Balance $1,250</p>'));
      expect(failed(await step(session, 'expect-text "$114.00"'))).toMatch(/^"\$114\.00" is not shown as whole words in that case; the page shows "−\$114\.00" in the main area, <span> "\$114\.00"\.$/);
      expect(failed(await step(session, 'expect-text "5%"'))).toMatch(/^"5%" is not shown as whole words in that case; the page shows "2\.5%" in the main area, inside paragraph "Up 2\.5% this year"\.$/);
      expect(passed(await step(session, 'expect-text "1,250"'))).toMatch(/^found "1,250" in the main area, inside paragraph "Balance \$1,250"$/);
      expect(passed(await step(session, 'expect-text "−$114.00"'))).toMatch(/^found "−\$114\.00" in the main area, inside paragraph "Day change −\$114\.00"$/);
      expect(failed(await step(session, 'expect-no-text "$114.00"'))).toMatch(/^"\$114\.00" is still shown as "−\$114\.00" in the main area, <span> "\$114\.00" after /);
    });

    it('reads a - that follows a letter, a digit or a closing bracket as a hyphen, so the number after it stands whole, and keeps the other signs', async () => {
      const session = await open(
        appShell(
          '<h1>Hyphens</h1><p>iShares 7-10 Year Treasury Bond ETF</p><p>Balance on 2026-11-30</p><p>Open a solo-401(k) first</p><p>The 1871-to-2022 replay</p><p>for the 2025-26 academic year</p><p>Plan for 10-20 years</p><p>Day loss -$20</p><p>Change (-10%)</p><p>Net −$5,732</p>',
        ),
      );
      expect(passed(await step(session, 'expect-text "10 Year Treasury Bond ETF"'))).toBe('found "10 Year Treasury Bond ETF" in the main area, inside paragraph "iShares 7-10 Year Treasury Bond ETF"');
      expect(passed(await step(session, 'expect-text "11-30"'))).toBe('found "11-30" in the main area, inside paragraph "Balance on 2026-11-30"');
      expect(passed(await step(session, 'expect-text "401(k)"'))).toBe('found "401(k)" in the main area, inside paragraph "Open a solo-401(k) first"');
      expect(passed(await step(session, 'expect-text "2022 replay"'))).toBe('found "2022 replay" in the main area, inside paragraph "The 1871-to-2022 replay"');
      expect(passed(await step(session, 'expect-text "26 academic year"'))).toBe('found "26 academic year" in the main area, inside paragraph "for the 2025-26 academic year"');
      expect(passed(await step(session, 'expect-text "20 years"'))).toBe('found "20 years" in the main area, inside paragraph "Plan for 10-20 years"');
      expect(failed(await step(session, 'expect-text "$20"'))).toBe('"$20" is not shown as whole words in that case; the page shows "-$20" in the main area, inside paragraph "Day loss -$20".');
      expect(failed(await step(session, 'expect-text "10%"'))).toBe('"10%" is not shown as whole words in that case; the page shows "-10%" in the main area, inside paragraph "Change (-10%)".');
      expect(failed(await step(session, 'expect-text "$5,732"'))).toBe('"$5,732" is not shown as whole words in that case; the page shows "−$5,732" in the main area, inside paragraph "Net −$5,732".');
    });
  });

  describe('every place where the letters occur is found', () => {
    const CLIPPED = (copies: number, words: string) => `<div style="height:20px;overflow:hidden"><p style="margin:0;height:20px">Status of the car loan:</p>${Array.from({ length: copies }, () => `<p style="margin:0">${words}</p>`).join('')}</div>`;

    it('judges whole words in the case given first, so a symbol after far more than thirty looser places is found', async () => {
      const rows = Array.from({ length: 40 }, (_, i) => `<p style="margin:0">Account ${i + 1} cash and cards</p>`).join('');
      const session = await open(appShell(`<h1>Tickers</h1>${rows}<table><tr><td>C</td><td>Citigroup Inc</td></tr><tr><td>V</td><td>Visa Inc</td></tr></table>`));
      expect(passed(await step(session, 'expect-text "C"'))).toBe('found "C" in the main area, cell "C"');
      expect(passed(await step(session, 'expect-text "V"'))).toBe('found "V" in the main area, cell "V"');
    });

    it('fails expect-no-text and passes expect-text on the copy on show after thirty hidden copies', async () => {
      const session = await open(appShell(`<h1>Car loan</h1>${CLIPPED(30, 'Paid in full')}<p>Paid in full</p>`));
      expect(failed(await step(session, 'expect-no-text "Paid in full"'))).toMatch(/^"Paid in full" is still shown in the main area, paragraph "Paid in full" after 1 s /);
      expect(passed(await step(session, 'expect-text "Paid in full"'))).toBe('found "Paid in full" in the main area, paragraph "Paid in full"');
    });

    it('says how many places it left unjudged, and expect-no-text fails as not sure while any is left', async () => {
      const session = await open(appShell(`<h1>Car loan</h1>${CLIPPED(45, 'Paid in full')}<p>Paid in full</p>`));
      const text = failed(await step(session, 'expect-text "Paid in full"'));
      expect(text).toMatch(/^"Paid in full" is present in the main area, paragraph "Paid in full", but a person cannot see it: it is clipped away by <div> /);
      expect(text).toContain(' The driver judged 40 places where the letters occur and left 6 more unjudged, 6 of them whole words in that case, so it cannot be sure none of those is on show.');
      expect(failed(await step(session, 'expect-no-text "Paid in full"'))).toMatch(
        /^The driver cannot say "Paid in full" is gone from the whole page: a person sees none of the 40 places where the letters occur that it judged, but it left 6 more unjudged\.$/,
      );
    });

    it('treats accessible names the same way: whole words first, the ones left unjudged counted', async () => {
      const named = (n: number) => Array.from({ length: n }, (_, i) => `<span role="img" aria-label="Paid in full ${i + 1}" style="display:block;width:10px;height:10px"></span>`).join('');
      const session = await open(appShell(`<h1>Car loan</h1><div style="height:20px;overflow:hidden"><p style="margin:0;height:20px">Status of the car loan:</p>${named(45)}</div><button aria-label="Paid in full">✓</button>`));
      const text = failed(await step(session, 'expect-text "Paid in full"'));
      expect(text).toContain('left 6 more unjudged, 6 of them whole words in that case');
      expect(failed(await step(session, 'expect-no-text "Paid in full"'))).toMatch(/^The driver cannot say "Paid in full" is gone from the whole page: .* but it left 6 more unjudged\.$/);
    });

    it('says how many places it left unjudged when expect-no-text fails on a copy on show', async () => {
      const rows = Array.from({ length: 400 }, (_, i) => `<p style="margin:0">Row ${i + 1}: the other brother gathers there</p>`).join('');
      const session = await open(appShell(`<h1>Rows</h1>${rows}`));
      expect(failed(await step(session, 'expect-no-text "her"'))).toMatch(
        /^"her" is still shown as "other" in the main area, inside paragraph "Row 1: the other brother gathers there" after 1 s \(at [^)]*\)\. The driver judged 40 places where the letters occur and left 1560 more unjudged\.$/,
      );
    });

    it('says how many places it left unjudged when expect-no-text fails on a copy only partly on show', async () => {
      const cut = Array.from({ length: 45 }, () => '<p style="margin:0;width:70px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Paid in full</p>').join('');
      const session = await open(appShell(`<h1>Rows</h1>${cut}`));
      expect(failed(await step(session, 'expect-no-text "Paid in full"'))).toMatch(
        /^"Paid in full" is still partly shown in the main area, paragraph "Paid in full" after 1 s \(at [^)]*\): a person sees "Paid in", and the rest is cut off with an ellipsis by paragraph "Paid in full"\. The driver judged 40 places where the letters occur and left 5 more unjudged, 5 of them whole words in that case, so it cannot be sure none of those is on show\.$/,
      );
    });

    it('says how many places it left unjudged when expect-no-text could not look on a loading page', async () => {
      const session = await open(appShell(`<h1>Rows</h1><div role="status" aria-label="Loading page">Loading</div>${CLIPPED(45, 'Paid in full')}`));
      expect(failed(await step(session, 'expect-no-text "Paid in full"'))).toMatch(
        /^Could not look for "Paid in full": the page is still loading \(it shows the loading skeleton\), after 1 s \(at [^)]*\)\. The driver judged 40 places where the letters occur and left 5 more unjudged, 5 of them whole words in that case, so it cannot be sure none of those is on show\.$/,
      );
    });

    it('says how many places it left unjudged when expect-text finds no place it can name, every one it judged crossing elements', async () => {
      const session = await open(appShell(`<h1>Rows</h1>${Array.from({ length: 45 }, () => '<div><p style="margin:0">Paid</p><p style="margin:0">in full</p></div>').join('')}`));
      expect(failed(await step(session, 'expect-text "Paid in full"'))).toMatch(
        /^"Paid in full" is not shown in the page outside the sidebar after 1 s \(at [^)]*\)\. The driver judged 40 places where the letters occur and left 5 more unjudged, 5 of them whole words in that case, so it cannot be sure none of those is on show\.$/,
      );
    });
  });

  describe('text a person cannot see', () => {
    const hidden = appShell(`<h1>Totals</h1>
       <span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Saved for screen readers</span>
       <p style="opacity:0">Invisible ink</p>
       <p style="color:transparent">Transparent words</p>
       <p style="position:absolute;left:-9999px">Far off screen</p>
       <div aria-hidden="true">Hidden from assistive tech</div>
       <div style="height:20px;overflow:hidden"><p style="margin-top:60px">Clipped away</p></div>
       <div style="position:relative"><p>Covered words</p><div style="position:absolute;inset:0;background:#fff"></div></div>
       <div style="position:relative"><p>Veiled words</p><div style="position:absolute;inset:0;background:rgba(255,255,255,0.6)"></div></div>
       <button aria-label="Delete row"><svg width="10" height="10"></svg></button>`);

    it('fails expect-text on text that is present but not drawn for a person, saying why', async () => {
      const session = await open(hidden);
      expect(failed(await step(session, 'expect-text "Invisible ink"'))).toMatch(/present in the main area, paragraph "Invisible ink", but a person cannot see it: it is drawn at 0% opacity/);
      expect(failed(await step(session, 'expect-text "Transparent words"'))).toMatch(/cannot see it: its text colour is transparent/);
      expect(failed(await step(session, 'expect-text "Far off screen"'))).toMatch(/cannot see it: it is placed outside the page/);
      expect(failed(await step(session, 'expect-text "Clipped away"'))).toMatch(/cannot see it: it is clipped away by <div>/);
      expect(failed(await step(session, 'expect-text "Covered words"'))).toMatch(/cannot see it: it is covered by <div>/);
      const veiled = failed(await step(session, 'expect-text "Veiled words"'));
      expect(veiled).toMatch(/but the driver cannot be sure a person sees it: something see-through is drawn over it/);
      expect(veiled).not.toContain('a person cannot see it');
    });

    it('passes screen-reader-only text, aria-hidden text and accessible names only with a note that says so', async () => {
      const session = await open(hidden);
      expect(passed(await step(session, 'expect-text "Saved for screen readers"'))).toMatch(/; it is screen-reader-only text, clipped to a box too small to draw it/);
      expect(passed(await step(session, 'expect-text "Hidden from assistive tech"'))).toMatch(/; it is drawn, but hidden from screen readers \(aria-hidden\)/);
      expect(passed(await step(session, 'expect-text "Delete row"'))).toMatch(/; it is the accessible name of button "Delete row", not text drawn on screen/);
    });

    it('passes the accessible name of a box too big to show whole, and of a control with an opaque part of its own, with the note', async () => {
      const session = await open(
        appShell(`<section aria-label="Tall named section" style="height:1400px"><p>Inside the tall section</p></section>
          <div style="overflow-x:auto;width:300px"><table aria-label="Positions wide" style="width:900px"><tr><td>Wide cell</td></tr></table></div>
          <button role="switch" aria-checked="false" aria-label="Toggle visibility of Learn" style="position:relative;width:40px;height:20px;padding:0;border:0;background:#ccc"><span style="position:absolute;left:2px;top:2px;width:16px;height:16px;border-radius:50%;background:#fff"></span></button>`),
      );
      expect(passed(await step(session, 'expect-text "Tall named section"'))).toMatch(/; it is the accessible name of <section> "Tall named section", not text drawn on screen/);
      expect(passed(await step(session, 'expect-text "Positions wide"'))).toMatch(/; it is the accessible name of table "Positions wide", not text drawn on screen/);
      expect(passed(await step(session, 'expect-text "Toggle visibility of Learn"'))).toMatch(/; it is the accessible name of switch "Toggle visibility of Learn", not text drawn on screen/);
      expect(failed(await step(session, 'expect-no-text "Toggle visibility of Learn"'))).toMatch(/still shown[\s\S]*accessible name/);
    });

    it('passes expect-no-text on text no person can see, and fails it on text a person or a screen reader still gets', async () => {
      const session = await open(hidden);
      for (const text of ['Invisible ink', 'Transparent words', 'Far off screen', 'Clipped away', 'Covered words']) {
        expect(passed(await step(session, `expect-no-text "${text}"`)), text).toMatch(/is not shown in the whole page; it is present but not visible: /);
      }
      expect(failed(await step(session, 'expect-no-text "Saved for screen readers"'))).toMatch(/still shown[\s\S]*screen-reader-only/);
      expect(failed(await step(session, 'expect-no-text "Delete row"'))).toMatch(/still shown[\s\S]*accessible name/);
      expect(failed(await step(session, 'expect-no-text "Veiled words"'))).toMatch(/a person may still see it/);
    });
  });

  describe('a box its layout squeezes to a sliver hides its words; only a box written as screen-reader-only text is one', () => {
    const CARD = 'border:1px solid #e2e8f0;border-radius:8px;background:#fff;color:#0f172a';
    const HEADER = 'display:flex;flex-direction:column;padding:24px 24px 12px';
    const TITLE = 'font-size:16px;line-height:1;font-weight:600;letter-spacing:-0.025em';
    const SUBTITLE = 'font-size:12px;line-height:16px;color:#64748b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    const property = appShell(`<h1>Property</h1><div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;width:680px">
        <div style="${CARD}"><div style="${HEADER}"><div style="${TITLE}">Sample Home</div></div><div style="padding:0 24px 24px">Current value $850,000</div></div>
        <div style="${CARD}"><div style="${HEADER}"><div style="${TITLE}">Expenses</div><div style="${SUBTITLE};margin-top:6px">Sample Home · all payers</div></div><div style="padding:0 24px 24px">12-mo rolling $0</div></div>
        <div style="${CARD}"><div style="${HEADER}"><div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px"><div style="min-width:0"><div style="${TITLE}">Utilities</div><div style="${SUBTITLE}">Sample Home · all payers</div></div><div style="position:relative;display:inline-block"><button type="button" style="display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;border-radius:6px;font-size:12px;font-weight:500;height:32px;padding:0 12px;border:1px solid #e2e8f0;background:#fff">Edit utilities categories (3/5)</button></div></div></div><div style="padding:0 24px 24px"><div>Average monthly</div><div>$0.00</div></div></div>
      </div>`);

    it('fails expect-text and passes expect-no-text on the Utilities subtitle its button squeezes to nothing, naming the squeeze', async () => {
      const session = await open(property);
      const width = await pageNow().evaluate(() => {
        const subtitle = Array.from(document.querySelectorAll('div')).filter((el) => el.textContent === 'Sample Home · all payers')[1];
        return subtitle.getBoundingClientRect().width;
      });
      expect(width).toBe(0);
      expect(failed(await step(session, 'expect-text "Sample Home · all payers" in "Utilities"'))).toBe(
        '"Sample Home · all payers" is present in card "Utilities", <div> "Sample Home · all payers", but a person cannot see it: it is clipped away by <div> "Sample Home · all payers", squeezed to 0 px wide.',
      );
      expect(passed(await step(session, 'expect-no-text "Sample Home · all payers" in "Utilities"'))).toBe(
        '"Sample Home · all payers" is not shown in card "Utilities"; it is present but not visible: it is clipped away by <div> "Sample Home · all payers", squeezed to 0 px wide (<div> "Sample Home · all payers")',
      );
    });

    it('still passes Tailwind sr-only, Radix VisuallyHidden, Tailwind 4 sr-only and a box of 2 px or less placed out of the flow as screen-reader-only text', async () => {
      const session = await open(
        appShell(`<h1>Totals</h1>
          <span style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0">Tailwind screen reader words</span>
          <span style="position:absolute;border:0;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;word-wrap:normal">Radix hidden words</span>
          <span style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border-width:0">Tailwind four words</span>
          <div style="position:absolute;width:1px;height:1px;overflow:hidden">One pixel box words</div>
          <div style="position:fixed;top:0;left:0;width:2px;height:2px;overflow:hidden">Fixed two pixel words</div>`),
      );
      for (const text of ['Tailwind screen reader words', 'Radix hidden words', 'Tailwind four words', 'One pixel box words', 'Fixed two pixel words']) {
        expect(passed(await step(session, `expect-text "${text}"`)), text).toMatch(/; it is screen-reader-only text, clipped to a box too small to draw it$/);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(/still shown[\s\S]*; it is screen-reader-only text, clipped to a box too small to draw it\.$/);
      }
    });

    it('reads a box squeezed in the flow, or placed out of it but squeezed one way only, as hiding its words, and a clip on a box in the flow as clipping nothing', async () => {
      const session = await open(
        appShell(`<h1>Rows</h1>
          <div style="display:flex;width:300px"><div style="flex:0 0 1px;overflow:hidden;white-space:nowrap">Flex item words</div><div style="flex:1">Rest of the row</div></div>
          <div style="width:1px;height:1px;overflow:hidden">In flow pixel words</div>
          <div style="height:2px;overflow:hidden">Short strip words</div>
          <div style="position:absolute;top:320px;left:400px;width:1px;height:20px;overflow:hidden;white-space:nowrap">Tall sliver words</div>
          <p style="clip:rect(0,0,0,0)">Clip without position</p>
          <div style="display:contents;overflow:hidden"><section aria-label="Wrapped notes"><p>Words in a section whose wrapper draws no box</p></section></div>`),
      );
      for (const [text, squeeze] of [
        ['Flex item words', '1 px wide'],
        ['In flow pixel words', '1 px wide and 1 px high'],
        ['Short strip words', '2 px high'],
        ['Tall sliver words', '1 px wide'],
      ]) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, <div> "${text}", but a person cannot see it: it is clipped away by <div> "${text}", squeezed to ${squeeze}.`);
        expect(passed(await step(session, `expect-no-text "${text}"`)), text).toBe(`"${text}" is not shown in the whole page; it is present but not visible: it is clipped away by <div> "${text}", squeezed to ${squeeze} (<div> "${text}")`);
      }
      expect(passed(await step(session, 'expect-text "Clip without position"'))).toBe('found "Clip without position" in the main area, paragraph "Clip without position"');
      expect(failed(await step(session, 'expect-no-text "Clip without position"'))).toMatch(/^"Clip without position" is still shown in the main area, paragraph "Clip without position" after 1 s \(at [^)]*\)\.$/);
      expect(passed(await step(session, 'expect-text "Words in a section whose wrapper draws no box" in "Wrapped notes"'))).toBe(
        'found "Words in a section whose wrapper draws no box" in section "Wrapped notes", paragraph "Words in a section whose wrapper draws no box"',
      );
    });

    it('reads a box 2 px or less on a side it clips as hiding its words whether or not it would scroll them, names only the sides it clips, and is still not sure of words in a list 3 px high or wide', async () => {
      const session = await open(
        appShell(`<h1>Lists</h1>
          <div style="height:0;overflow:auto">Alpha words in a list at zero height</div>
          <div style="height:1px;overflow:auto">Bravo words in a list one pixel high</div>
          <div style="height:2px;overflow:hidden auto">Delta words in a list two pixels high</div>
          <div style="width:0;overflow-x:auto;white-space:nowrap">Gamma words in a list at zero width</div>
          <div style="display:flex;width:300px"><div style="flex:0 0 0;min-width:0;overflow:auto;white-space:nowrap">Kappa words in a flex item that scrolls</div><div style="flex:none;width:300px">Wide neighbour</div></div>
          <div style="display:flex;flex-direction:column;height:60px;width:300px"><div style="flex:none;height:60px">Top block of the column</div><ul style="flex:1;min-height:0;overflow:auto;margin:0"><li>Sigma row of a list with no room</li></ul></div>
          <div style="height:2px;width:300px;overflow:auto;margin-top:8px"><p style="margin:0">Nu words in a paragraph inside a two pixel list</p></div>
          <div style="width:0;height:1px;overflow-y:clip;white-space:nowrap;margin-top:8px">Upright clip words in a one pixel strip</div>
          <div style="height:0;width:120px;overflow-x:clip;white-space:nowrap;margin:20px 0 40px">Sideways clip only words that run on and on</div>
          <div style="height:3px;overflow:auto">Zeta words in a list three pixels high</div>
          <div style="width:3px;overflow-x:auto;white-space:nowrap;margin-top:8px">Eta words in a list three pixels wide</div>
          <div style="position:absolute;top:40px;left:700px;width:1px;height:1px;overflow:auto;white-space:nowrap">Iota words in a placed pixel that scrolls</div>`),
        { width: 1024, height: 800 },
      );
      for (const [text, holder, by, squeeze] of [
        ['Alpha words in a list at zero height', '<div>', '<div>', '0 px high'],
        ['Bravo words in a list one pixel high', '<div>', '<div>', '1 px high'],
        ['Delta words in a list two pixels high', '<div>', '<div>', '2 px high'],
        ['Gamma words in a list at zero width', '<div>', '<div>', '0 px wide'],
        ['Kappa words in a flex item that scrolls', '<div>', '<div>', '0 px wide'],
        ['Sigma row of a list with no room', 'listitem', '<ul>', '0 px high'],
        ['Nu words in a paragraph inside a two pixel list', 'paragraph', '<div>', '2 px high'],
        ['Upright clip words in a one pixel strip', '<div>', '<div>', '1 px high'],
      ]) {
        const where = `it is clipped away by ${by} "${text}", squeezed to ${squeeze}`;
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, ${holder} "${text}", but a person cannot see it: ${where}.`);
        expect(passed(await step(session, `expect-no-text "${text}"`)), text).toBe(`"${text}" is not shown in the whole page; it is present but not visible: ${where} (${holder} "${text}")`);
      }
      const sideways = '"Sideways clip only words that run on and on"';
      expect(failed(await step(session, `expect-text ${sideways}`))).toMatch(new RegExp(`^${sideways} is only partly on show in the main area, <div> ${sideways}: a person sees "[^"]+", and the rest is cut off by <div> ${sideways}\\.$`));
      expect(failed(await step(session, `expect-no-text ${sideways}`))).toMatch(new RegExp(`^${sideways} is still partly shown in the main area, <div> ${sideways} after 1 s \\(at [^)]*\\): a person sees "[^"]+", and the rest is cut off by <div> ${sideways}\\.$`));
      for (const text of ['Zeta words in a list three pixels high', 'Eta words in a list three pixels wide']) {
        const why = 'part of it could not be brought into the window to check what is drawn over it';
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, <div> "${text}", but the driver cannot be sure a person sees it: ${why}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, <div> "${text}" after 1 s \\(at [^)]*\\); a person may still see it: ${why}\\.$`));
      }
      expect(passed(await step(session, 'expect-text "Iota words in a placed pixel that scrolls"'))).toBe('found "Iota words in a placed pixel that scrolls" in the main area, <div> "Iota words in a placed pixel that scrolls"; it is screen-reader-only text, clipped to a box too small to draw it');
    }, 60_000);

    it('measures a box whose overflow is clip both ways out to its overflow-clip-margin, from the box that margin names, and is not sure of words past it where the margin cannot be read', async () => {
      const session = await open(
        appShell(`<h1>Margins</h1>
          <div style="height:60px"><div style="height:0;overflow:clip;overflow-clip-margin:40px"><span>Alpha flat clip with a margin</span></div></div>
          <div style="height:60px"><div style="height:2px;overflow:clip;overflow-clip-margin:content-box 40px"><span>Bravo two high clip with a content-box margin</span></div></div>
          <div style="height:60px"><div style="height:0;overflow:clip"><span>Delta flat clip no margin</span></div></div>
          <div style="height:60px"><div style="height:0;overflow-y:clip;overflow-clip-margin:40px"><span>Gamma flat clip one way with a margin</span></div></div>
          <div style="height:60px"><div style="height:0;overflow:hidden;overflow-clip-margin:40px"><span>Kappa flat hidden with a margin</span></div></div>
          <div style="height:60px"><div style="height:0;overflow:clip;overflow-clip-margin:1px"><span>Sigma flat clip with a one pixel margin</span></div></div>
          <div style="height:60px"><div style="height:20px;overflow:clip;overflow-clip-margin:16px"><span style="position:relative;top:12px">Theta words below a clip with a margin</span></div></div>
          <div style="height:60px"><div style="height:20px;overflow:clip"><span style="position:relative;top:12px">Omega words below a clip with no margin</span></div></div>
          <div style="height:80px"><div style="height:30px;width:300px;padding:20px 0;overflow:clip;overflow-clip-margin:content-box"><span style="position:relative;top:-20px">Lambda words in the padding</span></div></div>
          <div style="height:80px"><div style="height:30px;width:300px;padding:20px 0;overflow:clip"><span style="position:relative;top:-20px">Mu words in the padding</span></div></div>
          <div style="height:60px"><div style="height:20px;width:300px;border-top:20px solid #cde;overflow:clip;overflow-clip-margin:border-box"><span style="position:relative;top:-20px">Rho words over the border</span></div></div>
          <div style="height:60px"><div style="height:20px;width:300px;border-top:20px solid #cde;overflow:clip"><span style="position:relative;top:-20px">Tau words over the border</span></div></div>
          <div style="height:60px"><div style="height:0;overflow:clip;overflow-clip-margin:30px"><span>Chi words past a margin not read</span></div></div>
          <div style="height:60px"><div style="height:40px;overflow:clip;overflow-clip-margin:30px"><span>Psi words inside a margin not read</span></div></div>
          <div style="height:60px"><div style="height:0;padding:20px 0;overflow:clip;overflow-clip-margin:content-box"><span>Nu content box with no room</span></div></div>
          <div style="height:60px"><div style="height:2px;overflow:clip;overflow-clip-margin:40px"><span>Eta two high clip with a margin</span></div></div>
          <div style="height:60px"><div style="height:0;overflow:clip;overflow-clip-margin:content-box 40px"><span>Iota flat clip with a content-box margin</span></div></div>
          <div style="height:60px"><div style="height:2px;overflow:clip"><span>Zeta two high clip no margin</span></div></div>
          <div style="height:60px"><div style="height:2px;overflow-y:clip;overflow-clip-margin:40px"><span>Xi two high clip one way with a margin</span></div></div>
          <div style="height:60px"><div style="height:2px;overflow:hidden;overflow-clip-margin:40px"><span>Upsilon two high hidden with a margin</span></div></div>
          <div style="position:absolute;top:40px;left:700px;width:1px;height:1px;overflow:clip;overflow-clip-margin:400px;white-space:nowrap">Pi words in a placed pixel with a margin</div>`),
        { width: 1024, height: 1000 },
      );
      await pageNow().evaluate(() => {
        const read = CSSStyleDeclaration.prototype.getPropertyValue;
        CSSStyleDeclaration.prototype.getPropertyValue = function (this: CSSStyleDeclaration, name: string) {
          const value = read.call(this, name);
          return name === 'overflow-clip-margin' && value === '30px' ? 'margin-box 30px' : value;
        };
      });
      for (const [text, holder] of [
        ['Alpha flat clip with a margin', '<span>'],
        ['Bravo two high clip with a content-box margin', '<span>'],
        ['Eta two high clip with a margin', '<span>'],
        ['Iota flat clip with a content-box margin', '<span>'],
        ['Theta words below a clip with a margin', '<span>'],
        ['Mu words in the padding', '<span>'],
        ['Rho words over the border', '<span>'],
        ['Psi words inside a margin not read', '<span>'],
        ['Pi words in a placed pixel with a margin', '<div>'],
      ]) {
        expect(passed(await step(session, `expect-text "${text}"`)), text).toBe(`found "${text}" in the main area, ${holder} "${text}"`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, ${holder} "${text}" after 1 s \\(at [^)]*\\)\\.$`));
      }
      for (const [text, squeeze] of [
        ['Delta flat clip no margin', ', squeezed to 0 px high'],
        ['Gamma flat clip one way with a margin', ', squeezed to 0 px high'],
        ['Kappa flat hidden with a margin', ', squeezed to 0 px high'],
        ['Zeta two high clip no margin', ', squeezed to 2 px high'],
        ['Xi two high clip one way with a margin', ', squeezed to 2 px high'],
        ['Upsilon two high hidden with a margin', ', squeezed to 2 px high'],
        ['Sigma flat clip with a one pixel margin', ', squeezed to 2 px high'],
        ['Lambda words in the padding', ''],
        ['Tau words over the border', ''],
        ['Nu content box with no room', ', squeezed to 0 px high'],
      ]) {
        const where = `it is clipped away by <div> "${text}"${squeeze}`;
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, <span> "${text}", but a person cannot see it: ${where}.`);
        expect(passed(await step(session, `expect-no-text "${text}"`)), text).toBe(`"${text}" is not shown in the whole page; it is present but not visible: ${where} (<span> "${text}")`);
      }
      const below = '"Omega words below a clip with no margin"';
      expect(failed(await step(session, `expect-text ${below}`))).toMatch(new RegExp(`^${below} is only partly on show in the main area, <span> ${below}: a person sees none of it whole: part of it is cut off by <div> ${below}\\.$`));
      expect(failed(await step(session, `expect-no-text ${below}`))).toMatch(new RegExp(`^${below} is still partly shown in the main area, <span> ${below} after 1 s \\(at [^)]*\\): a person sees none of it whole: part of it is cut off by <div> ${below}\\.$`));
      const past = 'Chi words past a margin not read';
      const why = `it is past the content edge of <div> "${past}", whose overflow-clip-margin the driver cannot read`;
      expect(failed(await step(session, `expect-text "${past}"`))).toBe(`"${past}" is present in the main area, <span> "${past}", but the driver cannot be sure a person sees it: ${why}.`);
      expect(failed(await step(session, `expect-no-text "${past}"`))).toMatch(new RegExp(`^"${past}" is still shown in the main area, <span> "${past}" after 1 s \\(at [^)]*\\); a person may still see it: ${why}\\.$`));
    }, 90_000);

    it('is not sure of words past the content edge of a box whose overflow-clip-margin lies under a transform, a translate toward the viewer, a scale, a rotate, an offset-path, a zoom or an SVG drawing, and still measures it where a box is only moved', async () => {
      const margin = 'overflow:clip;overflow-clip-margin:40px';
      type Row = [string, string, string, number, number];
      const unsure: Row[] = [
        ['Alpha halved by a transform past the screen edge', 'transform:scale(0.5)', margin, 90, 70],
        ['Bravo halved by the scale property past the screen edge', 'scale:0.5', margin, 90, 70],
        ['Delta zoomed to half past the screen edge', 'zoom:0.5', margin, 90, 70],
        ['Gamma doubled in the screen margin', 'transform:scale(2)', margin, 50, 150],
        ['Kappa turned in the margin', 'rotate:2deg', margin, 60, 90],
        ['Omega moved along a path in the margin', "offset-path:path('M 0 0 L 100 0')", margin, 60, 90],
        ['Zeta brought nearer by a translate in the margin', 'perspective:500px;perspective-origin:0 0', `${margin};translate:0 0 100px`, 60, 120],
      ];
      const measured: Row[] = [
        ['Sigma moved by a translation in the margin', 'transform:translate(20px, 0)', margin, 60, 90],
        ['Tau at a scale of 1 and a rotate of 0 in the margin', 'scale:1;rotate:0deg', margin, 60, 90],
      ];
      const plain = 'Theta halved with no margin past the screen edge';
      const drawn = 'Psi halved by its SVG drawing past the screen edge';
      const row = ([words, around, clip, top, height]: Row) =>
        `<div style="height:${height}px;position:relative"><div style="${around};transform-origin:0 0;width:600px"><div style="height:40px;font-size:16px;line-height:16px;${clip}"><span style="position:relative;top:${top}px;white-space:nowrap">${words}</span></div></div></div>`;
      const svg = `<svg width="600" height="140" viewBox="0 0 1200 280" style="display:block"><foreignObject width="1200" height="280"><div style="height:40px;font-size:16px;line-height:16px;${margin}"><span style="position:relative;top:90px;white-space:nowrap">${drawn}</span></div></foreignObject></svg>`;
      const rows: Row[] = [...unsure, ...measured, [plain, 'transform:scale(0.5)', 'overflow:clip', 90, 70]];
      const session = await open(appShell(`<h1>Scaled margins</h1>${rows.map(row).join('')}${svg}`), { width: 1024, height: 1600 });
      for (const text of [...unsure.map(([words]) => words), drawn]) {
        const why = `it is past the content edge of <div> "${text}", whose overflow-clip-margin the driver does not measure under a transform, a zoom or an SVG drawing`;
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, <span> "${text}", but the driver cannot be sure a person sees it: ${why}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, <span> "${text}" after 1 s \\(at [^)]*\\); a person may still see it: ${why}\\.$`));
      }
      for (const [text] of measured) {
        expect(passed(await step(session, `expect-text "${text}"`)), text).toBe(`found "${text}" in the main area, <span> "${text}"`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, <span> "${text}" after 1 s \\(at [^)]*\\)\\.$`));
      }
      expect(failed(await step(session, `expect-text "${plain}"`))).toBe(`"${plain}" is present in the main area, <span> "${plain}", but a person cannot see it: it is clipped away by <div> "${plain}".`);
      expect(passed(await step(session, `expect-no-text "${plain}"`))).toBe(`"${plain}" is not shown in the whole page; it is present but not visible: it is clipped away by <div> "${plain}" (<span> "${plain}")`);
    }, 90_000);

    it('does not read words in a box shown with display contents unless the step names a region inside it, as Limits says', async () => {
      const session = await open(appShell('<h1>Notes</h1><div style="display:contents"><section aria-label="Inner notes"><p>Words a contents box holds</p></section></div>'));
      expect(failed(await step(session, 'expect-text "Words a contents box holds"'))).toMatch(/^"Words a contents box holds" is not shown in the page outside the sidebar after 1 s \(at [^)]*\)\.$/);
      expect(passed(await step(session, 'expect-no-text "Words a contents box holds"'))).toBe('"Words a contents box holds" is not shown in the whole page');
      expect(passed(await step(session, 'expect-text "Words a contents box holds" in "Inner notes"'))).toBe('found "Words a contents box holds" in section "Inner notes", paragraph "Words a contents box holds"');
    });
  });

  describe('the driver brings the letters of the words to the middle, not the box that holds them', () => {
    it('passes words at the end of one paragraph taller than the main area, and fails expect-no-text on them', async () => {
      const filler = Array.from({ length: 70 }, (_, i) => `Filler sentence number ${i + 1} goes here.`).join(' ');
      const session = await open(appShell(`<p style="margin:0;line-height:24px;width:300px">Opening words of the long note. ${filler} Closing words of the long note.</p>`));
      expect(passed(await step(session, 'expect-text "Closing words of the long note"'))).toMatch(/^found "Closing words of the long note" in the main area, inside paragraph "Opening words of the long note\./);
      expect(failed(await step(session, 'expect-no-text "Closing words of the long note"'))).toMatch(/^"Closing words of the long note" is still shown in the main area, inside paragraph "Opening words [^"]*" after 1 s \(at [^)]*\)\.$/);
      expect(passed(await step(session, 'expect-text "Opening words of the long note"'))).toMatch(/^found "Opening words of the long note" in the main area/);
      expect(await pageNow().evaluate(() => (document.querySelector('main') as HTMLElement).scrollTop)).toBe(0);
    });

    it('passes words at the far end of a line wider than the box that scrolls it sideways, and words placed straight in a box that scrolls', async () => {
      const lines = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the box`).join('<br>');
      const session = await open(
        appShell(
          `<div id="across" style="overflow-x:auto;width:300px"><p style="white-space:nowrap;margin:0">Start of the long line ${'and more words '.repeat(40)}End of the long line</p></div><div id="direct" style="height:100px;overflow-y:auto;line-height:20px">${lines}<br>Last words straight in the box</div>`,
        ),
      );
      expect(passed(await step(session, 'expect-text "End of the long line"'))).toMatch(/^found "End of the long line" in the main area, inside paragraph "Start of the long line/);
      expect(failed(await step(session, 'expect-no-text "End of the long line"'))).toMatch(/^"End of the long line" is still shown in the main area, inside paragraph "Start of the long line [^"]*" after 1 s \(at [^)]*\)\.$/);
      expect(passed(await step(session, 'expect-text "Last words straight in the box"'))).toMatch(/^found "Last words straight in the box" in the main area/);
      expect(await pageNow().evaluate(() => [(document.getElementById('across') as HTMLElement).scrollLeft, (document.getElementById('direct') as HTMLElement).scrollTop])).toEqual([0, 0]);
    });
  });

  describe('words under a box that sticks beside them are brought out from under it, sideways too', () => {
    const cells = ['Alpha cell', 'Bravo cell', 'Charlie cell', 'Delta cell', 'Echo cell', 'Foxtrot cell', 'Golf cell'].map((text) => `<td style="width:150px;min-width:150px">${text}</td>`).join('');
    const wide = `<h1>Positions</h1><div id="wide" style="overflow-x:auto;width:400px"><table style="border-collapse:collapse"><tr><td style="position:sticky;left:0;background:#fff;width:150px;min-width:150px">Account name</td>${cells}</tr></table></div>`;
    const sideways = () => pageNow().evaluate(() => (document.getElementById('wide') as HTMLElement).scrollLeft);

    it('passes words scrolled sideways under a column that sticks at the left, fails expect-no-text on them, and puts the scroll back', async () => {
      const session = await open(appShell(wide));
      await pageNow().evaluate(() => {
        (document.getElementById('wide') as HTMLElement).scrollLeft = 130;
      });
      expect(passed(await step(session, 'expect-text "Alpha cell"'))).toBe('found "Alpha cell" in the main area, cell "Alpha cell"');
      expect(failed(await step(session, 'expect-no-text "Alpha cell"'))).toMatch(/^"Alpha cell" is still shown in the main area, cell "Alpha cell" after 1 s /);
      expect(await sideways()).toBe(130);
    });

    it('passes words under a bar fixed at the foot of the window once the page is scrolled to them, and fails expect-no-text on them', async () => {
      const session = await open(
        shell(
          '<main><h1>Report</h1><div style="height:560px">Top</div><p style="margin:0;line-height:30px">Words under the fixed bar</p><div style="height:900px"></div></main><div style="position:fixed;left:0;right:0;bottom:0;height:160px;background:#fff;border-top:1px solid #333">Fixed bar</div>',
        ),
      );
      expect(passed(await step(session, 'expect-text "Words under the fixed bar"'))).toBe('found "Words under the fixed bar" in the main area, paragraph "Words under the fixed bar"');
      expect(failed(await step(session, 'expect-no-text "Words under the fixed bar"'))).toMatch(/^"Words under the fixed bar" is still shown in the main area, paragraph "Words under the fixed bar" after 1 s /);
      expect(await pageNow().evaluate(() => document.scrollingElement?.scrollTop)).toBe(0);
    });

    it('still reads words under a box fixed over the whole window as covered', async () => {
      const session = await open(shell('<main><h1>Report</h1><p>Words under a full cover</p><div style="height:1400px"></div></main><div style="position:fixed;inset:0;background:#fff"></div>'));
      expect(failed(await step(session, 'expect-text "Words under a full cover"'))).toMatch(/but a person cannot see it: it is covered by <div>\.$/);
      expect(passed(await step(session, 'expect-no-text "Words under a full cover"'))).toMatch(/it is present but not visible: it is covered by <div>/);
    });
  });

  describe('a list that draws its rows again as the driver scrolls', () => {
    const all = (outcome: StepOutcome): string => [outcome.ok ? outcome.summary : outcome.problem, ...(outcome.details ?? [])].join('\n');
    const virtual = (labels: string[], row = 'text') => `<div id="virtual" style="height:300px;overflow:auto;position:relative"><div id="rows" style="height:4000px;position:relative"></div></div>
      <script>(function(){var labels=${JSON.stringify(labels)};var box=document.getElementById('virtual');var holder=document.getElementById('rows');
      function draw(){var from=box.scrollTop-60,to=box.scrollTop+900;var html='';for(var i=0;i<100;i++){var top=i*40;if(top>=from&&top<to){var text=labels[i]||('Row '+(i+1));html+='<div style="position:absolute;top:'+top+'px;height:40px">'+(${JSON.stringify(row)}==='field'?'<input aria-label="Merchant '+(i+1)+'" value="Shop '+(i+1)+'"> <button aria-label="Edit row '+(i+1)+'">e</button>':text)+'</div>'}}holder.innerHTML=html}
      box.addEventListener('scroll',draw);draw()})()</script>`;
    const below = (label: (i: number, draws: number) => string) => `<div style="position:relative;height:60px"><p style="margin:0;line-height:60px">Coffee Stand</p><div style="position:absolute;inset:0;background:#fff"></div></div><div style="height:1500px">Filler above the list</div>
      <div id="rows" style="position:relative;height:4000px"></div>
      <script>(function(){var main=document.querySelector('main');var holder=document.getElementById('rows');var draws=0;var label=${label.toString()};
      function draw(){var start=holder.offsetTop-main.offsetTop;var from=main.scrollTop-100,to=main.scrollTop+900;var html='';for(var i=0;i<100;i++){var top=start+i*40;if(top>=from&&top<to){html+='<div style="position:absolute;top:'+(i*40)+'px;height:40px">'+label(i,draws)+'</div>'}}holder.innerHTML=html;if(window.counting)draws+=1}
      main.addEventListener('scroll',draw);draw()})()</script>`;
    const scrolledDown = async (): Promise<void> => {
      await pageNow().evaluate(() => {
        (document.querySelector('main') as HTMLElement).scrollTop = 1500;
      });
      await pageNow().waitForTimeout(100);
      await pageNow().evaluate(() => {
        (window as unknown as { counting: boolean }).counting = true;
      });
    };

    it('looks a copy up again when an earlier scroll took its row off the page, before it reads it, so it is never read as drawn at 0% opacity', async () => {
      const labels: string[] = [];
      labels[12] = 'Coffee Stand refund<span style="position:absolute;left:0;top:0;width:400px;height:40px;background:#fff"></span>';
      labels[13] = 'Coffee Stand';
      const session = await open(appShell(virtual(labels)));
      const shown = await step(session, 'expect-text "Coffee Stand"');
      expect(passed(shown)).toBe('found "Coffee Stand" in the main area, <div> "Coffee Stand"');
      const gone = await step(session, 'expect-no-text "Coffee Stand"');
      expect(failed(gone)).toMatch(/^"Coffee Stand" is still shown in the main area, <div> "Coffee Stand" after 1 s /);
      expect(all(shown) + all(gone)).not.toContain('0% opacity');
    });

    it('judges the copy a list draws in place of words that a scroll for other words took off the page, and names their place where they were', async () => {
      const session = await open(appShell(below((i) => (i === 3 ? 'Coffee Stand' : `Row ${i + 1}`))));
      await scrolledDown();
      const gone = await step(session, 'expect-no-text "Coffee Stand"');
      expect(failed(gone)).toMatch(/^"Coffee Stand" is still shown in the main area, <div> "Coffee Stand" after 1 s /);
      const shown = await step(session, 'expect-text "Coffee Stand"');
      expect(passed(shown)).toBe('found "Coffee Stand" in the main area, <div> "Coffee Stand"');
      expect(all(shown) + all(gone)).not.toMatch(/0% opacity|outside the main area/);
    });

    it('of several copies judges the one drawn where the words were', async () => {
      const session = await open(appShell(below((i) => (i === 3 || i === 8 ? 'Coffee Stand' : `Row ${i + 1}`))));
      await scrolledDown();
      const gone = await step(session, 'expect-no-text "Coffee Stand"');
      expect(failed(gone)).toMatch(/^"Coffee Stand" is still shown in the main area, <div> "Coffee Stand" after 1 s /);
      expect(passed(await step(session, 'expect-text "Coffee Stand"'))).toBe('found "Coffee Stand" in the main area, <div> "Coffee Stand"');
      expect(all(gone)).not.toMatch(/0% opacity|outside the main area|drew it again/);
    });

    it('looks up a field value and an accessible name in a row the list drew again, as it does text', async () => {
      const session = await open(appShell(virtual([], 'field')));
      const value = await step(session, 'expect-text "Shop 14"');
      expect(passed(value)).toBe('found "Shop 14" in the main area, inside textbox');
      expect(failed(await step(session, 'expect-no-text "Shop 14"'))).toMatch(/^"Shop 14" is still shown in the main area, inside textbox after 1 s \(at [^)]*\)\.$/);
      expect(passed(await step(session, 'expect-text "Edit row 14"'))).toBe('found "Edit row 14" in the main area, button "Edit row 14"; it is the accessible name of button "Edit row 14", not text drawn on screen');
      expect(failed(await step(session, 'expect-no-text "Edit row 14"'))).toMatch(/^"Edit row 14" is still shown in the main area, button "Edit row 14" after 1 s \(at [^)]*\); it is the accessible name of button "Edit row 14", not text drawn on screen\.$/);
      expect(all(value)).not.toMatch(/drew it again|outside the main area/);
    });

    it('cannot be sure when no copy lies where the words were, names their place where they were, and does not let expect-no-text pass', async () => {
      const session = await open(appShell(below((i, draws) => ((i - (draws % 3) + 3) % 3 === 0 && i < 12 ? 'Coffee Stand' : `Row ${i + 1}`))));
      await scrolledDown();
      const gone = await step(session, 'expect-no-text "Coffee Stand"');
      expect(failed(gone)).toMatch(
        /^"Coffee Stand" is still shown in the main area, <div> "Coffee Stand" after 1 s \(at [^)]*\); a person may still see it: the page drew it again while the driver scrolled, and the driver could not tell which copy, if any, now stands for it, so what a person sees there could not be checked\.$/,
      );
      const shown = await step(session, 'expect-text "Coffee Stand"');
      expect(failed(shown)).toMatch(/^"Coffee Stand" is present in the main area, <div> "Coffee Stand", but the driver cannot be sure a person sees it: the page drew it again while the driver scrolled, /);
      expect(all(shown) + all(gone)).not.toMatch(/0% opacity|outside the main area/);
    });
  });

  describe('a box shown inline clips nothing, whatever its overflow', () => {
    it('reads words in an inline box with overflow hidden as a browser draws them, and still clips an inline-block', async () => {
      const session = await open(
        appShell(`<h1>Accounts</h1><p>Before <span style="overflow:hidden">Inline words</span> after</p>
          <p>Name: <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:160px">Truncate class on an inline span</span></p>
          <p>Bold: <span style="overflow:hidden"><b>Words in a child of the inline box</b></span></p>
          <p>Control: <span style="display:inline-block;overflow:hidden;width:0">Inline block cut words</span></p>`),
      );
      expect(passed(await step(session, 'expect-text "Inline words"'))).toBe('found "Inline words" in the main area, <span> "Inline words"');
      expect(passed(await step(session, 'expect-text "Before Inline words after"'))).toBe('found "Before Inline words after" in the main area, paragraph "Before Inline words after"');
      expect(passed(await step(session, 'expect-text "Truncate class on an inline span"'))).toBe('found "Truncate class on an inline span" in the main area, <span> "Truncate class on an inline span"');
      expect(passed(await step(session, 'expect-text "Words in a child of the inline box"'))).toBe('found "Words in a child of the inline box" in the main area, <b> "Words in a child of the inline box"');
      for (const text of ['Inline words', 'Truncate class on an inline span', 'Words in a child of the inline box']) {
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, `));
      }
      expect(failed(await step(session, 'expect-text "Inline block cut words"'))).toMatch(/, but a person cannot see it: it is clipped away by <span> "Inline block cut words", squeezed to 0 px wide\.$/);
    });
  });

  describe('an SVG shape, a border and a layer drawn with ::before or ::after cover words', () => {
    const LAYERS =
      '<style>.veil{position:relative;width:320px}.veil::after{content:"";position:absolute;inset:0;background:#1d4ed8}.lid{position:absolute;inset:0}.lid::before{content:"";position:absolute;inset:0;background:#1d4ed8}.own{position:relative;width:320px;margin:0;line-height:40px}.own::after{content:"";position:absolute;inset:0;background:#1d4ed8}.tint::after{content:"";position:absolute;inset:0;background:rgba(29,78,216,.5)}.stretch{position:relative;width:320px}.stretch a::after{content:"";position:absolute;inset:0}.under::before{content:"";position:absolute;inset:0;background:#fde68a;z-index:-1}</style>';
    const covered = appShell(`${LAYERS}<h1>Covers</h1>
      <div style="position:relative;width:320px"><p style="margin:0;line-height:40px">Harbor words here</p><svg style="position:absolute;left:0;top:0" width="320" height="40"><rect width="320" height="40" fill="#1d4ed8"/></svg></div>
      <div class="veil"><p style="margin:0;line-height:40px">Veiled by its card</p></div>
      <div style="position:relative;width:320px"><p style="margin:0;line-height:40px">Under a neighbour layer</p><div class="lid"></div></div>
      <div style="position:relative;width:320px;margin-top:20px"><p style="margin:0;line-height:40px">Under a thick border</p><div style="position:absolute;left:0;top:0;width:0;height:0;border:20px solid #1d4ed8;border-width:20px 160px"></div></div>
      <p class="own">Under its own layer</p>
      <div class="tint" style="position:relative;width:320px"><p style="margin:0;line-height:40px">Tinted by its card</p></div>`);
    const clear = appShell(`${LAYERS}<h1>Not covers</h1>
      <div class="stretch"><p style="margin:0;line-height:40px">Card with a stretched link</p><a href="#">Open</a></div>
      <div style="position:relative;width:320px"><p style="margin:0;line-height:40px;padding:0 8px">Framed by a thin border</p><div style="position:absolute;inset:0;border:1px solid #1d4ed8"></div></div>
      <div style="position:relative;width:320px"><p style="margin:0;line-height:40px;padding:0 8px">Framed by an SVG outline</p><svg style="position:absolute;left:0;top:0" width="320" height="40"><rect x="1" y="1" width="318" height="38" fill="none" stroke="#1d4ed8"/></svg></div>
      <p class="under" style="position:relative;width:320px;margin:0;line-height:40px">Over its own layer below</p>`);

    it('fails expect-text on words under an SVG shape, a border or a layer that paints, and says what covers them', async () => {
      const session = await open(covered);
      expect(failed(await step(session, 'expect-text "Harbor words here"'))).toMatch(/^"Harbor words here" is present in the main area, paragraph "Harbor words here", but a person cannot see it: it is covered by <rect>\.$/);
      expect(failed(await step(session, 'expect-text "Veiled by its card"'))).toMatch(/but a person cannot see it: it is covered by a layer that <div> "Veiled by its card" draws with ::after\.$/);
      expect(failed(await step(session, 'expect-text "Under a neighbour layer"'))).toMatch(/but a person cannot see it: it is covered by a layer that <div> draws with ::before\.$/);
      expect(failed(await step(session, 'expect-text "Under a thick border"'))).toMatch(/but a person cannot see it: it is covered by <div>\.$/);
      expect(failed(await step(session, 'expect-text "Under its own layer"'))).toMatch(/but a person cannot see it: it is covered by a layer that paragraph "Under its own layer" draws with ::after\.$/);
      expect(failed(await step(session, 'expect-text "Tinted by its card"'))).toMatch(/but the driver cannot be sure a person sees it: something see-through is drawn over it \(a layer that <div> "Tinted by its card" draws with ::after\)\.$/);
    });

    it('passes expect-no-text on words such a cover hides, and fails it on words a see-through layer leaves in sight', async () => {
      const session = await open(covered);
      for (const text of ['Harbor words here', 'Veiled by its card', 'Under a neighbour layer', 'Under a thick border', 'Under its own layer']) {
        expect(passed(await step(session, `expect-no-text "${text}"`)), text).toMatch(/is not shown in the whole page; it is present but not visible: it is covered by /);
      }
      expect(failed(await step(session, 'expect-no-text "Tinted by its card"'))).toMatch(/a person may still see it: something see-through is drawn over it/);
    });

    it('cannot be sure of words drawn through a clip-path, a mask or a filter on their element or a box around it, and passes words under a shadow filter', async () => {
      const session = await open(
        appShell(`<h1>Clipping</h1><p style="clip-path:circle(0)">Clipped words</p><p style="filter:opacity(0)">Filtered words</p>
          <p style="-webkit-mask-image:linear-gradient(transparent,transparent);mask-image:linear-gradient(transparent,transparent)">Masked words</p>
          <div style="filter:brightness(0)"><p>Words in a darkened card</p></div><div style="filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))"><p>Words in a shadowed card</p></div>
          <span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Read aloud only</span>`),
      );
      const notSure = (what: string) => new RegExp(`but the driver cannot be sure a person sees it: it is drawn through ${what}, which the driver does not read\\.$`);
      expect(failed(await step(session, 'expect-text "Clipped words"'))).toMatch(notSure('a clip-path on paragraph "Clipped words"'));
      expect(failed(await step(session, 'expect-text "Filtered words"'))).toMatch(notSure('a filter on paragraph "Filtered words"'));
      expect(failed(await step(session, 'expect-text "Masked words"'))).toMatch(notSure('a mask on paragraph "Masked words"'));
      expect(failed(await step(session, 'expect-text "Words in a darkened card"'))).toMatch(notSure('a filter on <div> "Words in a darkened card"'));
      for (const text of ['Clipped words', 'Filtered words', 'Masked words', 'Words in a darkened card']) {
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(/a person may still see it: it is drawn through a /);
      }
      expect(passed(await step(session, 'expect-text "Words in a shadowed card"'))).toBe('found "Words in a shadowed card" in the main area, paragraph "Words in a shadowed card"');
      expect(passed(await step(session, 'expect-text "Read aloud only"'))).toMatch(/; it is screen-reader-only text, clipped to a box too small to draw it$/);
    });

    it('passes expect-text on words under a layer, a frame or an outline that draws nothing over them, and on words over a layer drawn below them', async () => {
      const session = await open(clear);
      for (const text of ['Card with a stretched link', 'Framed by a thin border', 'Framed by an SVG outline', 'Over its own layer below']) {
        expect(passed(await step(session, `expect-text "${text}"`)), text).toMatch(new RegExp(`^found "${text}" in the main area, paragraph "${text}"$`));
      }
    });

    const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const THIN = (what: string) => `a line or edge of ${what} is drawn through it, and the driver cannot tell what of it a person still reads`;

    it('cannot be sure of words with a thin line or edge drawn through their middle, never says a person cannot see them, and fails expect-no-text on them', async () => {
      const line = (words: string, cover: string) => `<div style="position:relative;width:320px;height:40px"><p style="margin:0;line-height:40px">${words}</p>${cover}</div>`;
      const svg = (inner: string) => `<svg style="position:absolute;left:0;top:0" width="320" height="40">${inner}</svg>`;
      const session = await open(
        appShell(`<h1>Lines</h1>
          ${line('Struck by a 1 px SVG line', svg('<line x1="0" y1="20" x2="320" y2="20" stroke="#c00" stroke-width="1"/>'))}
          ${line('Struck by a 3 px SVG line', svg('<line x1="0" y1="20" x2="320" y2="20" stroke="#c00" stroke-width="3"/>'))}
          ${line('Struck by a 2 px SVG rect', svg('<rect x="0" y="19" width="320" height="2" fill="#c00"/>'))}
          ${line('Struck by a 1 px border edge', '<div style="position:absolute;left:0;top:-20.5px;width:318px;height:40px;border-bottom:1px solid #333"></div>')}
          ${line('Struck by a 1 px HTML box', '<div style="position:absolute;left:0;top:19.5px;width:320px;height:1px;background:#c00"></div>')}
          <svg width="400" height="60" style="display:block"><text x="10" y="30" dominant-baseline="central" font-size="12">$2,250 mirrored tick</text><line x1="0" y1="30" x2="400" y2="30" stroke="#bbb" stroke-width="1"/></svg>
          <svg width="400" height="80" style="display:block"><text id="slab" x="20" y="45" font-size="14">Slanted line label</text><path id="slant" d="M0 70 L 400 8" fill="none" stroke="#1d4ed8" stroke-width="2"/></svg>`),
      );
      await pageNow().evaluate(() => {
        const label = (document.getElementById('slab') as Element).getBoundingClientRect();
        const frame = ((document.getElementById('slab') as Element).closest('svg') as SVGSVGElement).getBoundingClientRect();
        const x = (label.left + label.right) / 2 - frame.left;
        const y = (label.top + label.bottom) / 2 - frame.top;
        (document.getElementById('slant') as Element).setAttribute('d', `M${x - 120} ${y + 18} L ${x + 120} ${y - 18}`);
      });
      for (const [text, holder, what] of [
        ['Struck by a 1 px SVG line', 'paragraph', '<line>'],
        ['Struck by a 3 px SVG line', 'paragraph', '<line>'],
        ['Struck by a 2 px SVG rect', 'paragraph', '<rect>'],
        ['Struck by a 1 px border edge', 'paragraph', '<div>'],
        ['Struck by a 1 px HTML box', 'paragraph', '<div>'],
        ['$2,250 mirrored tick', '<text>', '<line>'],
        ['Slanted line label', '<text>', '<path>'],
      ]) {
        const shown = failed(await step(session, `expect-text "${text}"`));
        expect(shown, text).toBe(`"${text}" is present in the main area, ${holder} "${text}", but the driver cannot be sure a person sees it: ${THIN(what)}.`);
        expect(shown, text).not.toContain('a person cannot see it');
        const gone = failed(await step(session, `expect-no-text "${text}"`));
        expect(gone, text).toMatch(new RegExp(`^"${esc(text)}" is still shown in the main area, ${esc(holder)} "${esc(text)}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(THIN(what))}\\.$`));
      }
    }, 30_000);

    it('cannot be sure of words with a line narrower than a letter drawn from top to bottom through one of them, and reads a cover as wide as the letter as hiding it', async () => {
      const row = (id: string, words: string, cover: string) => `<div style="position:relative;width:420px;height:40px;margin:10px 0"><p id="${id}" style="margin:0;line-height:40px">${words}</p>${cover}</div>`;
      const session = await open(
        appShell(`<h1>Upright lines</h1>
          ${row('w1', 'Words with an upright SVG line', '<svg style="position:absolute;left:0;top:0" width="420" height="40"><line id="l1" x1="0" y1="0" x2="0" y2="40" stroke="#c00" stroke-width="1"/></svg>')}
          ${row('w2', 'Words with an upright HTML line', '<div id="l2" style="position:absolute;top:0;width:1px;height:40px;background:#c00"></div>')}
          ${row('w3', 'Words under a letter-wide box', '<div id="l3" style="position:absolute;top:0;height:40px;background:#223"></div>')}`),
      );
      await pageNow().evaluate(() => {
        for (const [w, l] of [['w1', 'l1'], ['w2', 'l2'], ['w3', 'l3']]) {
          const words = document.getElementById(w) as Element;
          const range = document.createRange();
          range.selectNodeContents(words);
          const r = range.getClientRects()[0];
          const left = (words.parentElement as Element).getBoundingClientRect().left;
          const x = (r.left + r.right) / 2 - left;
          const line = document.getElementById(l) as HTMLElement;
          if (l === 'l1') {
            line.setAttribute('x1', String(x));
            line.setAttribute('x2', String(x));
          } else if (l === 'l2') line.style.left = `${x - 0.5}px`;
          else {
            const text = words.firstChild as Text;
            for (let i = 0; i < text.length; i++) {
              range.setStart(text, i);
              range.setEnd(text, i + 1);
              const g = range.getBoundingClientRect();
              if (g.left - left <= x && g.right - left >= x) {
                line.style.left = `${g.left - left - 1}px`;
                line.style.width = `${g.right - g.left + 2}px`;
              }
            }
          }
        }
      });
      for (const [text, what] of [
        ['Words with an upright SVG line', '<line>'],
        ['Words with an upright HTML line', '<div>'],
      ]) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but the driver cannot be sure a person sees it: ${THIN(what)}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, paragraph "${text}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(THIN(what))}\\.$`));
      }
      expect(failed(await step(session, 'expect-text "Words under a letter-wide box"'))).toMatch(
        /^"Words under a letter-wide box" is only partly on show in the main area, paragraph "Words under a letter-wide box": a person sees "[^"]+", "[^"]+", and the rest is covered by <div>\.$/,
      );
    });

    it('names the letters under a thin line as under a line or edge, beside letters a solid box hides, when words are only partly on show', async () => {
      const session = await open(
        appShell(`<h1>Partly</h1><div style="position:relative;width:max-content"><p style="margin:0;line-height:40px">Harborview Grocer and Bakery</p>
          <svg style="position:absolute;left:0;top:0" width="60" height="40"><line x1="0" y1="20" x2="60" y2="20" stroke="#c00" stroke-width="1"/></svg>
          <div style="position:absolute;top:0;bottom:0;right:0;width:30%;background:#fff"></div></div>`),
      );
      const rest = `, and the rest is under a line or edge of <line> and covered by <div>.`;
      const shown = failed(await step(session, 'expect-text "Harborview Grocer and Bakery"'));
      expect(shown).toMatch(new RegExp(`^"Harborview Grocer and Bakery" is only partly on show in the main area, paragraph "Harborview Grocer and Bakery": a person sees "[^"]+"${esc(rest)}$`));
      expect(shown).not.toContain('covered by <line>');
      const gone = failed(await step(session, 'expect-no-text "Harborview Grocer and Bakery"'));
      expect(gone).toMatch(new RegExp(`^"Harborview Grocer and Bakery" is still partly shown in the main area, paragraph "Harborview Grocer and Bakery" after 1 s \\(at [^)]*\\): a person sees "[^"]+"${esc(rest)}$`));
    });

    it('reads words as covered where covers in solid colours leave no gap over them between the fifths of the line, as a popover with a line across them and two boxes that meet across them do, and not sure where they leave one', async () => {
      const box = (words: string, cover: string) => `<div style="position:relative;width:420px;height:40px;margin:12px 0"><p style="margin:0;line-height:40px">${words}</p>${cover}</div>`;
      const session = await open(
        appShell(`<h1>Under lines</h1>
          ${box('Under a popover with a divider', '<div role="dialog" aria-label="Glossary" style="position:absolute;left:0;top:-10px;width:420px;height:60px;background:#fff;border:1px solid #333"><div id="divider" style="position:absolute;left:0;right:0;top:29.5px;height:1px;background:#ddd"></div></div>')}
          ${box('Under a card with a seam', '<div style="position:absolute;inset:0;background:#fff"><div style="height:24px;background:#fff"></div><div style="height:16px;background:#f1f1f1"></div></div>')}
          ${box('Under two halves', '<div style="position:absolute;inset:0"><div style="height:24px;background:#fff"></div><div style="height:16px;background:#f1f1f1"></div></div>')}
          ${box('Under halves with a gap between them', '<div style="position:absolute;inset:0"><div style="height:22px;background:#fff"></div><div style="height:2px"></div><div style="height:16px;background:#f1f1f1"></div></div>')}
          <div style="position:relative;width:420px;margin:12px 0"><p id="striped" style="margin:0;line-height:40px">Under three thin lines</p><svg id="stripes" style="position:absolute;left:0;top:0" width="420" height="40"></svg></div>
          <div style="position:relative;width:420px;margin:12px 0"><p id="banded" style="margin:0;line-height:40px">Under one striped path</p><svg id="bands" style="position:absolute;left:0;top:0" width="420" height="40"></svg></div>`),
      );
      await pageNow().evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.getElementById('striped') as Element);
        const words = range.getClientRects()[0];
        const frame = (document.getElementById('stripes') as Element).getBoundingClientRect();
        const top = words.top - frame.top;
        const height = words.bottom - words.top;
        (document.getElementById('stripes') as Element).innerHTML = [top + height / 5, top + height / 2, top + height - height / 5]
          .map((y) => `<line x1="0" y1="${y}" x2="420" y2="${y}" stroke="#c00" stroke-width="1"/>`)
          .join('');
        const banded = document.createRange();
        banded.selectNodeContents(document.getElementById('banded') as Element);
        const lettered = banded.getClientRects()[0];
        const bandTop = lettered.top - (document.getElementById('bands') as Element).getBoundingClientRect().top;
        const bandHeight = lettered.bottom - lettered.top;
        const bands = [bandTop + bandHeight / 5, bandTop + bandHeight / 2, bandTop + bandHeight - bandHeight / 5].map((y) => `M0 ${y - 0.5} H420 V${y + 0.5} H0 Z`).join(' ');
        (document.getElementById('bands') as Element).innerHTML = `<path d="${bands}" fill="#c00"/>`;
        const divider = document.getElementById('divider') as HTMLElement;
        const under = document.createRange();
        under.selectNodeContents((divider.closest('div[style*="relative"]') as Element).querySelector('p') as Element);
        const line = under.getClientRects()[0];
        const popover = (divider.parentElement as Element).getBoundingClientRect();
        divider.style.top = `${(line.top + line.bottom) / 2 - 0.5 - popover.top - 1}px`;
      });
      expect(failed(await step(session, 'expect-text "Under a popover with a divider"'))).toBe('"Under a popover with a divider" is present in the main area, paragraph "Under a popover with a divider", but a person cannot see it: it is covered by dialog "Glossary".');
      expect(passed(await step(session, 'expect-no-text "Under a popover with a divider"'))).toBe('"Under a popover with a divider" is not shown in the whole page; it is present but not visible: it is covered by dialog "Glossary" (paragraph "Under a popover with a divider")');
      expect(failed(await step(session, 'expect-text "Under a card with a seam"'))).toBe('"Under a card with a seam" is present in the main area, paragraph "Under a card with a seam", but a person cannot see it: it is covered by <div>.');
      expect(passed(await step(session, 'expect-no-text "Under a card with a seam"'))).toMatch(/^"Under a card with a seam" is not shown in the whole page; it is present but not visible: it is covered by <div> /);
      expect(failed(await step(session, 'expect-text "Under two halves"'))).toBe('"Under two halves" is present in the main area, paragraph "Under two halves", but a person cannot see it: it is covered by <div>.');
      expect(passed(await step(session, 'expect-no-text "Under two halves"'))).toMatch(/^"Under two halves" is not shown in the whole page; it is present but not visible: it is covered by <div> /);
      for (const [text, what] of [
        ['Under halves with a gap between them', '<div>'],
        ['Under three thin lines', '<line>'],
        ['Under one striped path', '<path>'],
      ]) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but the driver cannot be sure a person sees it: ${THIN(what)}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, paragraph "${text}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(THIN(what))}\\.$`));
      }
    }, 30_000);

    it('cannot be sure of words under a cover drawn through a blend mode, a mask or a filter, or under an image, a canvas, a frame or an SVG image, whatever it draws there', async () => {
      const row = (words: string, cover: string) => `<div style="position:relative;width:420px;height:40px;margin:8px 0"><p style="margin:0;line-height:40px">${words}</p>${cover}</div>`;
      const see = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
      const at = 'position:absolute;left:0;top:0;width:420px;height:40px';
      const session = await open(
        appShell(`<h1>Effects</h1>
          ${row('Words under a multiplied highlight', '<div style="position:absolute;left:0;top:8px;width:420px;height:24px;background:#fde047;mix-blend-mode:multiply"></div>')}
          ${row('Words under a plain highlight', '<div style="position:absolute;left:0;top:8px;width:420px;height:24px;background:#fde047"></div>')}
          ${row('Words under a blended card', `<div style="${at};mix-blend-mode:screen"><div style="height:40px;background:#fff"></div></div>`)}
          ${row('Words under a masked box', `<div style="${at};background:#223;-webkit-mask-image:linear-gradient(transparent,transparent);mask-image:linear-gradient(transparent,transparent)"></div>`)}
          ${row('Words under a faded filter', `<div style="${at};background:#223;filter:opacity(0)"></div>`)}
          ${row('Words under a see-through image', `<img src="${see}" style="${at}">`)}
          ${row('Words under an opaque image', `<img id="solid" style="${at}">`)}
          ${row('Words under a contained image', `<img id="contained" style="${at};object-fit:contain">`)}
          ${row('Words under a turned image', `<img id="turned" style="${at};transform:rotate(180deg)">`)}
          ${row('Words under a halved image', `<div style="${at};transform:scale(0.5);transform-origin:0 0"><img id="halved" style="width:840px;height:80px;display:block"></div>`)}
          ${row('Words under a painted canvas', `<canvas id="painted" width="420" height="40" style="${at}"></canvas>`)}
          ${row('Words under a blank canvas', `<canvas width="420" height="40" style="${at}"></canvas>`)}
          ${row('Words under a frame', `<iframe srcdoc="<p>Inner</p>" style="${at};border:0"></iframe>`)}
          ${row('Words under an SVG image', `<svg style="position:absolute;left:0;top:0" width="420" height="40"><image href="${see}" width="420" height="40" preserveAspectRatio="none"/></svg>`)}`),
        { width: 1024, height: 900 },
      );
      await pageNow().evaluate(async () => {
        const painted = (document.getElementById('painted') as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D;
        painted.fillStyle = '#223';
        painted.fillRect(0, 0, 420, 40);
        const solid = document.createElement('canvas');
        solid.width = 4;
        solid.height = 4;
        const s = solid.getContext('2d') as CanvasRenderingContext2D;
        s.fillStyle = '#223';
        s.fillRect(0, 0, 4, 4);
        const url = solid.toDataURL('image/png');
        await Promise.all(
          ['solid', 'contained', 'turned', 'halved'].map(
            (id) =>
              new Promise((resolve) => {
                const img = document.getElementById(id) as HTMLImageElement;
                img.onload = resolve;
                img.src = url;
              }),
          ),
        );
      });
      const notSure = (text: string, holder: string, why: string) => `"${text}" is present in the main area, ${holder} "${text}", but the driver cannot be sure a person sees it: ${why}.`;
      const unread = (what: string) => `${what} is drawn over it, and the driver cannot read what it draws there`;
      for (const [text, why] of [
        ['Words under a multiplied highlight', '<div> is drawn over it through a blend mode, which the driver does not read'],
        ['Words under a blended card', '<div> is drawn over it through a blend mode on <div>, which the driver does not read'],
        ['Words under a masked box', '<div> is drawn over it through a mask, which the driver does not read'],
        ['Words under a faded filter', '<div> is drawn over it through a filter, which the driver does not read'],
        ['Words under a see-through image', unread('img')],
        ['Words under an opaque image', unread('img')],
        ['Words under a contained image', unread('img')],
        ['Words under a turned image', unread('img')],
        ['Words under a halved image', unread('img')],
        ['Words under a painted canvas', unread('<canvas>')],
        ['Words under a blank canvas', unread('<canvas>')],
        ['Words under a frame', unread('<iframe>')],
        ['Words under an SVG image', unread('<image>')],
      ]) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(notSure(text, 'paragraph', why));
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${esc(text)}" is still shown in the main area, paragraph "${esc(text)}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(why)}\\.$`));
      }
      expect(failed(await step(session, 'expect-text "Words under a plain highlight"'))).toBe('"Words under a plain highlight" is present in the main area, paragraph "Words under a plain highlight", but a person cannot see it: it is covered by <div>.');
      expect(passed(await step(session, 'expect-no-text "Words under a plain highlight"'))).toBe('"Words under a plain highlight" is not shown in the whole page; it is present but not visible: it is covered by <div> (paragraph "Words under a plain highlight")');
    }, 60_000);

    it('cannot be sure of words under a picture mirrored by the scale property, on itself or on a box around it, turned along an offset path or made larger, whatever it shows there', async () => {
      const half = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='460' height='40'><rect width='230' height='40' fill='%231d4ed8'/></svg>";
      const at = 'position:absolute;left:0;top:0;width:460px;height:40px';
      const row = (words: string, cover: string, right: boolean) =>
        `<div style="position:relative;width:460px;height:40px;margin:4px 0"><p style="margin:0;line-height:40px;white-space:nowrap${right ? ';text-align:right' : ''}">${words}</p>${cover}</div>`;
      const wrapped = `<div style="${at};scale:-1 1"><img alt="" src="${half}" style="width:460px;height:40px;display:block"></div>`;
      const rows: Array<[string, string, boolean]> = [
        ['Delta scale left', `<img alt="" src="${half}" style="${at};scale:-1 1">`, false],
        ['Sigma scale right', `<img alt="" src="${half}" style="${at};scale:-1 1">`, true],
        ['Kappa wrapper left', wrapped, false],
        ['Omega wrapper right', wrapped, true],
        ['Chi percent mirror left', `<img alt="" src="${half}" style="${at};scale:-100% 100%">`, false],
        ['Pi path left', `<img alt="" src="${half}" style="${at};offset-path:path('M 230 20 H 229')">`, false],
        ['Psi path right', `<img alt="" src="${half}" style="${at};offset-path:path('M 230 20 H 229')">`, true],
        ['Lambda larger left', `<img alt="" src="${half}" style="${at};scale:1.02">`, false],
        ['Rho larger right', `<img alt="" src="${half}" style="${at};scale:1.02">`, true],
      ];
      const session = await open(appShell(`<h1>Mirrors</h1>${rows.map(([words, cover, right]) => row(words, cover, right)).join('')}`), { width: 1024, height: 800 });
      await pageNow().waitForFunction(() => Array.from(document.images).every((img) => img.complete && img.naturalWidth > 0));
      const why = 'img is drawn over it, and the driver cannot read what it draws there';
      for (const [text] of rows) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but the driver cannot be sure a person sees it: ${why}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, paragraph "${text}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(why)}\\.$`));
      }
    }, 60_000);

    it('cannot be sure of words under a picture whatever its box does with it: moved by object-position or placed by a percentage, cut by object-view-box, replaced by content, turned by its file or against it, or a video as it plays', async () => {
      const half = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='460' height='40'><rect width='230' height='40' fill='%231d4ed8'/></svg>";
      const full = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='460' height='40'><rect width='460' height='40' fill='%231d4ed8'/></svg>";
      const clear = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='460' height='40'></svg>";
      const turned =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAC4AAAAECAYAAADxjg1nAAAAGmVYSWZNTQAqAAAACAABARIAAwAAAAEAAgAAAAAAACIob3oAAAAfSURBVHjaY5T1u/GfgUbg8SYNRlqZzcQwRMGow+kNAPTCBAikIrLzAAAAAElFTkSuQmCC';
      const at = 'position:absolute;left:0;top:0;width:460px;height:40px';
      const row = (words: string, cover: string, right: boolean) =>
        `<div style="position:relative;width:460px;height:40px;margin:4px 0"><p style="margin:0;line-height:40px;white-space:nowrap${right ? ';text-align:right' : ''}">${words}</p>${cover}</div>`;
      const img = (style: string, src = half) => `<img alt="" src="${src}" style="${at};${style}">`;
      const unsure: Array<[string, string, boolean, string]> = [
        ['Alpha view solid left', img('object-view-box:inset(0 50% 0 0)'), false, 'img'],
        ['Bravo view solid right', img('object-view-box:inset(0 50% 0 0)'), true, 'img'],
        ['Delta view clear left', img('object-view-box:inset(0 0 0 50%)'), false, 'img'],
        ['Gamma content solid right', img(`content:url(&quot;${full}&quot;)`), true, 'img'],
        ['Kappa content clear left', img(`content:url(&quot;${clear}&quot;)`), false, 'img'],
        ['Sigma moved right', img('object-position:230px 0'), true, 'img'],
        ['Theta moved left', img('object-position:-230px 0'), false, 'img'],
        ['Omega moved by calc', img('object-position:calc(50% + 230px) 50%'), true, 'img'],
        ['Lambda file turned none', img('image-orientation:none', turned), false, 'img'],
        ['Rho canvas view clear', `<canvas class="half" width="460" height="40" style="${at};object-view-box:inset(0 0 0 50%)"></canvas>`, false, '<canvas>'],
        ['Pi canvas moved left', `<canvas class="half" width="460" height="40" style="${at};object-position:-230px 0"></canvas>`, false, '<canvas>'],
        ['Tau video content clear', `<video class="stream" muted style="${at};object-fit:fill;content:url(&quot;${clear}&quot;)"></video>`, false, '<video>'],
        ['Chi placed at 100% left', img('object-position:100% 0'), false, 'img'],
        ['Psi placed at 100% right', img('object-position:100% 0'), true, 'img'],
        ['Phi file turned from image left', img('', turned), false, 'img'],
        ['Eta file turned from image right', img('', turned), true, 'img'],
        ['Zeta video plain', `<video class="stream" muted style="${at};object-fit:fill"></video>`, false, '<video>'],
      ];
      const session = await open(appShell(`<h1>Files</h1>${unsure.map(([words, cover, right]) => row(words, cover, right)).join('')}`), { width: 1024, height: 1000 });
      await pageNow().evaluate(async () => {
        for (const canvas of Array.from(document.querySelectorAll('canvas.half')) as HTMLCanvasElement[]) {
          const paint = canvas.getContext('2d') as CanvasRenderingContext2D;
          paint.fillStyle = '#1d4ed8';
          paint.fillRect(0, 0, 230, 40);
        }
        for (const video of Array.from(document.querySelectorAll('video.stream')) as HTMLVideoElement[]) {
          const source = document.createElement('canvas');
          source.width = 460;
          source.height = 40;
          const paint = source.getContext('2d') as CanvasRenderingContext2D;
          const fill = () => {
            paint.fillStyle = '#1d4ed8';
            paint.fillRect(0, 0, 460, 40);
          };
          fill();
          video.srcObject = source.captureStream(30);
          setInterval(fill, 50);
          await video.play().catch(() => undefined);
        }
      });
      await pageNow().waitForFunction(() => Array.from(document.images).every((img) => img.complete && img.naturalWidth > 0) && Array.from(document.querySelectorAll('video')).every((video) => video.readyState >= 2));
      for (const [text, , , tag] of unsure) {
        const why = `${tag} is drawn over it, and the driver cannot read what it draws there`;
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but the driver cannot be sure a person sees it: ${why}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${esc(text)}" is still shown in the main area, paragraph "${esc(text)}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(why)}\\.$`));
      }
    }, 90_000);

    it('cannot be sure of words under an image given at another density, a picture that moves or an SVG file in a box of another shape, nor under the bare padding of an image, and reads an image\'s own solid background or border as hiding them', async () => {
      const gif =
        'data:image/gif;base64,R0lGODlhzAEoAIEAAP///x1O2AAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQJCgAAACwAAAAAzAEoAAAI/wADCBxIsKDBgwgTKlzIsKHDhxAjSpxIkSKAixgzatzIsaPHjyBDihxJsqTJkyhTpqzIsqXLlzBjypxZUKXNmzhz6tzJs6dGmkCDCh1KlKjPo0iTKl26tKjTp1CjRmVKtarVq1elat3KtetDrGDDih1L0qvZs2inkl3Ltq3VtHDjynXptq7duzjn6t3LFyHev4ADd+xLuLBcwYgT3zXMuDFXxZAji3VMubJRyZgzK7XMuTNMzaBD6/RMunRE0ahTmzTNurVf1bBjc3RNm7bs27dr6zaNu7fq3cA7+x4eOrhxysSTYz7O3LDy54qbS+cLvXrg6dgPW99uN7t3tNzDt3b9Tr6r+PNjy6uXir491vXwnbqfTzW+faH08ye9z3+m/v899SfgSwAWmNOACFZk4IIqJejgaQxGWNKDFDYk4YUiVahhQhh26NGGINbk4YgZhWhiACSmCMCJIapIIosgujgijBvK6CGNGtrYIY4V6oghjxT6eGFAACH5BAlwFwAALOYAAADmACgAgf///x1O2AAAAAAAAAicAAMIHEiwoMGDCBMqXMiwocOHECNKnEixosWLGDNq3Mixo8ePIEOKHEmypMmTKFOqXMmypcuXMGPKnEmzps2bOHPq3Mmzp8+fQIMKHUq0qNGjSJMqXcq0qdOnUKNKnUq1qtWrWLNq3cq1q9evYMOKHUu2rNmzaNOqXcu2rdu3cOPKnUu3rt27ePPq3cu3r9+/gAMLHky4sOHDFAMCADs=';
      const denseLeft =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAA5gAAABQCAYAAAB8m9r5AAAB+0lEQVR4nO3XsQ1AUAAAUd8eetMY1jR6g7CB6hIi701w7Y1lO64JAHh07ut4uwEAvm5+OwAAAIB/MJgAAAAkDCYAAAAJgwkAAEDCYAIAAJAwmAAAACQMJgAAAAmDCQAAQMJgAgAAkDCYAAAAJAwmAAAACYMJAABAwmACAACQMJgAAAAkDCYAAAAJgwkAAEDCYAIAAJAwmAAAACQMJgAAAAmDCQAAQMJgAgAAkDCYAAAAJAwmAAAACYMJAABAwmACAACQMJgAAAAkDCYAAAAJgwkAAEDCYAIAAJAwmAAAACQMJgAAAAmDCQAAQMJgAgAAkDCYAAAAJAwmAAAACYMJAABAwmACAACQMJgAAAAkDCYAAAAJgwkAAEDCYAIAAJAwmAAAACQMJgAAAAmDCQAAQMJgAgAAkDCYAAAAJAwmAAAACYMJAABAwmACAACQMJgAAAAkDCYAAAAJgwkAAEDCYAIAAJAwmAAAACQMJgAAAAmDCQAAQMJgAgAAkDCYAAAAJAwmAAAACYMJAABAwmACAACQMJgAAAAkDCYAAAAJgwkAAEDCYAIAAJAwmAAAACQMJgAAAAmDCQAAQMJgAgAAkDCYAAAAJAwmAAAACYMJAABAwmACAACQMJgAAAAkDCYAAAAJgwkAAEDCYAIAAJAwmAAAACQMJgAAAFPhBsnnBKCR2lWRAAAAAElFTkSuQmCC';
      const denseRight =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAA5gAAABQCAYAAAB8m9r5AAAB9UlEQVR4nO3XQQ2AMADAwIGPWZp+3IAEPk1GyJ2CfnsMAODVXNe9uwEAvu7cHQAAAMA/GEwAAAASBhMAAICEwQQAACBhMAEAAEgYTAAAABIGEwAAgITBBAAAIGEwAQAASBhMAAAAEgYTAACAhMEEAAAgYTABAABIGEwAAAASBhMAAICEwQQAACBhMAEAAEgYTAAAABIGEwAAgITBBAAAIGEwAQAASBhMAAAAEgYTAACAhMEEAAAgYTABAABIGEwAAAASBhMAAICEwQQAACBhMAEAAEgYTAAAABIGEwAAgITBBAAAIGEwAQAASBhMAAAAEgYTAACAhMEEAAAgYTABAABIGEwAAAASBhMAAICEwQQAACBhMAEAAEgYTAAAABIGEwAAgITBBAAAIGEwAQAASBhMAAAAEgYTAACAhMEEAAAgYTABAABIGEwAAAASBhMAAICEwQQAACBhMAEAAEgYTAAAABIGEwAAgITBBAAAIGEwAQAASBhMAAAAEgYTAACAhMEEAAAgYTABAABIGEwAAAASBhMAAICEwQQAACBhMAEAAEgYTAAAABIGEwAAgITBBAAAIGEwAQAASBhMAAAAEgYTAACAhMEEAAAgYTABAABIGEwAAAASBhMAAICEwQQAACBhMAEAAEgYTAAAABIGEwAAgFF4AJLiAuIP9KYMAAAAAElFTkSuQmCC';
      const svg = (attrs: string, inner: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='460' height='40' viewBox='0 0 460 40' ${attrs}>${inner}</svg>`)}`;
      const slice = svg("preserveAspectRatio='xMidYMid slice'", "<rect x='115' width='230' height='40' fill='#1d4ed8'/>");
      const meet = svg('', "<rect width='460' height='40' fill='#1d4ed8'/>");
      const clear = svg('', '');
      const full = svg('', "<rect width='460' height='40' fill='#1d4ed8'/>");
      const at = 'position:absolute;left:0;top:0';
      const sized = (h: number) => `${at};width:460px;height:${h}px`;
      const row = (words: string, cover: string, right: boolean, h = 40, line = 40) =>
        `<div style="position:relative;width:460px;height:${h}px;margin:4px 0"><p style="margin:0;line-height:${line}px;white-space:nowrap${right ? ';text-align:right' : ''}">${words}</p>${cover}</div>`;
      const unsure: Array<[string, string, boolean, number?, number?]> = [
        ['Alpha dense left', `<img alt="" srcset="${denseLeft} 2x" style="${at}">`, false],
        ['Bravo dense right', `<img alt="" srcset="${denseLeft} 2x" style="${at}">`, true],
        ['Delta dense solid right', `<img alt="" srcset="${denseRight} 2x" style="${at}">`, true],
        ['Gamma dense clear left', `<img alt="" srcset="${denseRight} 2x" style="${at}">`, false],
        ['Alpha gif left', `<img alt="" src="${gif}" style="${sized(40)}">`, false],
        ['Bravo gif right', `<img alt="" src="${gif}" style="${sized(40)}">`, true],
        ['Delta slice right', `<img alt="" src="${slice}" style="${sized(80)}">`, true, 80, 80],
        ['Gamma slice left', `<img alt="" src="${slice}" style="${sized(80)}">`, false, 80, 80],
        ['Kappa meet top', `<img alt="" src="${meet}" style="${sized(120)}">`, false, 120, 30],
        ['Kappa picture dense right', `<picture><source srcset="${denseRight} 2x"><img alt="" src="${clear}" style="${sized(40)}"></picture>`, true],
        ['Sigma width descriptor right', `<img alt="" srcset="${denseRight} 920w" sizes="460px" style="${sized(40)}">`, true],
        ['Rho padding left', `<img alt="" src="${full}" style="${at};width:230px;height:40px;padding-left:230px">`, false],
      ];
      const covered: Array<[string, string, boolean, number?, number?]> = [
        ['Lambda own background left', `<img alt="" src="${clear}" style="${sized(40)};background:#1d4ed8">`, false],
        ['Mu own border right', `<img alt="" src="${clear}" style="${at};width:460px;height:0;border-top:40px solid #1d4ed8">`, true],
      ];
      const session = await open(
        appShell(`<h1>Pictures</h1>${[...unsure, ...covered].map(([words, cover, right, h, line]) => row(words, cover, right, h, line)).join('')}`),
        { width: 1024, height: 1100 },
      );
      await pageNow().waitForFunction(() => Array.from(document.images).every((img) => img.complete && img.naturalWidth > 0));
      await pageNow().waitForTimeout(300);
      const why = 'img is drawn over it, and the driver cannot read what it draws there';
      for (const [text] of unsure) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but the driver cannot be sure a person sees it: ${why}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${esc(text)}" is still shown in the main area, paragraph "${esc(text)}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(why)}\\.$`));
      }
      for (const [text] of covered) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but a person cannot see it: it is covered by img.`);
        expect(passed(await step(session, `expect-no-text "${text}"`)), text).toBe(`"${text}" is not shown in the whole page; it is present but not visible: it is covered by img (paragraph "${text}")`);
      }
    }, 90_000);

    it('cannot be sure of words under any picture: an input of type image, a picture given as content, a background or border image, a layer that shows one, or an SVG shape filled with a gradient; reads the same box\'s own solid colour under its picture as hiding them, and finds words beside a picture or on one that is their ground', async () => {
      const svg = (inner: string, w = 460) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='40'>${inner}</svg>`)}`;
      const full = svg("<rect width='460' height='40' fill='#1d4ed8'/>");
      const half = svg("<rect width='230' height='40' fill='#1d4ed8'/>");
      const small = svg("<rect width='160' height='40' fill='#1d4ed8'/>", 160);
      const url = (src: string) => `url(&quot;${src}&quot;)`;
      const at = 'position:absolute;left:0;top:0;width:460px;height:40px';
      const aside = 'position:absolute;left:300px;top:0;width:160px;height:40px';
      const row = (words: string, cover: string, right: boolean, own = '') =>
        `<div style="position:relative;width:460px;height:40px;margin:4px 0;isolation:isolate"><p${own} style="margin:0;line-height:40px;white-space:nowrap${right ? ';text-align:right' : ''}">${words}</p>${cover}</div>`;
      const css = `<style>
        .lay::before{position:absolute;left:0;top:0;width:460px;height:40px;display:block}
        .side::before{position:absolute;left:300px;top:0;width:160px;height:40px;display:block}
        .u::before{content:url("${full}")} .us::before{content:url("${small}")}
        .b::before{content:"";background-image:url("${full}")} .bs::before{content:"";background-image:url("${small}")}
        .uc::before{content:url("${half}");background:#fff} .bc::before{content:"";background:#fff url("${half}") no-repeat}
        .ground{position:relative} .ground::before{content:"";position:absolute;inset:0;z-index:-1;background-image:url("${full}")}
      </style>`;
      const layer = 'a layer that <div> draws with ::before';
      const unsure: Array<[string, string, string]> = [
        ['Alpha image input over', `<input type="image" alt="" src="${full}" style="${at}">`, 'button'],
        ['Bravo content picture over', `<div style="${at};content:${url(full)}"></div>`, '<div>'],
        ['Charlie background picture over', `<div style="${at};background-image:${url(full)}"></div>`, '<div>'],
        ['Delta background gradient over', `<div style="${at};background-image:linear-gradient(#1d4ed8,#1d4ed8)"></div>`, '<div>'],
        ['Echo layer content picture over', `<div class="lay u" style="${at}"></div>`, layer],
        ['Foxtrot layer background picture over', `<div class="lay b" style="${at}"></div>`, layer],
        ['Golf border image over', `<div style="${at};box-sizing:border-box;border:solid transparent;border-width:20px 230px;border-image:${url(full)} 50% stretch"></div>`, '<div>'],
        ['Hotel filled border image over', `<div style="${at};border-image:${url(full)} 0 fill"></div>`, '<div>'],
        ['India border image band over', `<div style="${at};border-image:${url(full)} 50% / 20px 230px stretch"></div>`, '<div>'],
        ['Juliet gradient shape over', `<svg style="${at}" width="460" height="40"><defs><linearGradient id="k7g"><stop offset="0" stop-color="#1d4ed8"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs><rect width="460" height="40" fill="url(#k7g)"/></svg>`, '<rect>'],
      ];
      const covered: Array<[string, string, string]> = [
        ['Kilo picture on its own colour', `<div style="${at};background:#fff ${url(half)} no-repeat"></div>`, '<div>'],
        ['Lima gradient on its own colour', `<div style="${at};background:#fff linear-gradient(90deg,#1d4ed8 50%,transparent 50%)"></div>`, '<div>'],
        ['Mike image input on its own colour', `<input type="image" alt="" src="${half}" style="${at};background:#fff;object-fit:none;object-position:0 0">`, 'button'],
        ['November content picture on its own colour', `<div style="${at};background:#fff;content:${url(half)}"></div>`, '<div>'],
        ['Oscar layer picture on its own colour', `<div class="lay uc" style="${at}"></div>`, layer],
        ['Papa layer background on its own colour', `<div class="lay bc" style="${at}"></div>`, layer],
      ];
      const shown: Array<[string, string, string?]> = [
        ['Quebec image input beside', `<input type="image" alt="" src="${small}" style="${aside}">`],
        ['Romeo content picture beside', `<div style="${aside};content:${url(small)}"></div>`],
        ['Sierra background picture beside', `<div style="${aside};background-image:${url(small)}"></div>`],
        ['Tango layer picture beside', `<div class="side us" style="position:absolute;left:0;top:0;width:0;height:0"></div>`],
        ['Uniform layer background beside', `<div class="side bs" style="position:absolute;left:0;top:0;width:0;height:0"></div>`],
        ['Victor words on their ground', `<div style="${at};z-index:-1;background-image:${url(full)}"></div>`],
        ['Whiskey words over their own layer', '', ' class="ground"'],
      ];
      const rows = [
        ...unsure.map(([words, cover]) => row(words, cover, true)),
        ...covered.map(([words, cover]) => row(words, cover, true)),
        ...shown.map(([words, cover, own]) => row(words, cover, false, own)),
      ];
      const session = await open(appShell(`${css}<h1>Pictures</h1>${rows.join('')}`), { width: 1024, height: 1100 });
      await pageNow().waitForFunction(() => Array.from(document.images).every((img) => img.complete) && Array.from(document.querySelectorAll('input[type=image]')).length === 3);
      await pageNow().waitForTimeout(300);
      for (const [text, , what] of unsure) {
        const why = `${what} is drawn over it, and the driver cannot read what it draws there`;
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but the driver cannot be sure a person sees it: ${why}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${esc(text)}" is still shown in the main area, paragraph "${esc(text)}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(why)}\\.$`));
      }
      for (const [text, , what] of covered) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but a person cannot see it: it is covered by ${what}.`);
        expect(passed(await step(session, `expect-no-text "${text}"`)), text).toBe(`"${text}" is not shown in the whole page; it is present but not visible: it is covered by ${what} (paragraph "${text}")`);
      }
      for (const [text] of shown) {
        expect(passed(await step(session, `expect-text "${text}"`)), text).toBe(`found "${text}" in the main area, paragraph "${text}"`);
      }
    }, 120_000);

    it('reads a box, an SVG shape or a layer at 0% opacity, its own or that of a box around it, as no cover at all', async () => {
      const row = (words: string, cover: string) => `<div style="position:relative;width:420px;height:40px;margin:8px 0"><p style="margin:0;line-height:40px">${words}</p>${cover}</div>`;
      const at = 'position:absolute;left:0;top:0;width:420px;height:40px';
      const session = await open(
        appShell(`<style>.ghost::after{content:"";position:absolute;inset:0;background:#1d4ed8;opacity:0}</style><h1>Ghosts</h1>
          ${row('Under a shape at zero opacity', '<svg style="position:absolute;left:0;top:0" width="420" height="40"><rect width="420" height="40" fill="#1d4ed8" opacity="0"/></svg>')}
          ${row('Under a box at zero opacity', `<div style="${at};background:#1d4ed8;opacity:0"></div>`)}
          ${row('Under a box in a wrapper at zero opacity', `<div style="${at};opacity:0"><div style="height:40px;background:#1d4ed8"></div></div>`)}
          ${row('Under a layer at zero opacity', `<div class="ghost" style="${at}"></div>`)}`),
      );
      for (const text of ['Under a shape at zero opacity', 'Under a box at zero opacity', 'Under a box in a wrapper at zero opacity', 'Under a layer at zero opacity']) {
        expect(passed(await step(session, `expect-text "${text}"`)), text).toBe(`found "${text}" in the main area, paragraph "${text}"`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, paragraph "${text}" after 1 s \\(at [^)]*\\)\\.$`));
      }
    });

    it('looks every half pixel through one box that covers with its borders only, or whose background or clip-path leaves a slit, and reads a box its solid background fills as hiding the words all the way', async () => {
      const row = (words: string, cover: string) => `<div style="position:relative;width:420px;height:40px;margin:10px 0"><p style="margin:0;line-height:40px">${words}</p>${cover}</div>`;
      const at = 'position:absolute;left:0;top:0;width:420px';
      const session = await open(
        appShell(`<h1>Slits</h1>
          ${row('Words behind a slit in one box', `<div style="${at};height:4px;border-top:21px solid #223;border-bottom:15px solid #223"></div>`)}
          ${row('Words behind a slit in its padding', `<div style="${at};height:15px;border-top:21px solid #223;padding-top:4px;background:#223;background-clip:content-box"></div>`)}
          ${row('Words behind a slit its clip-path cuts', `<div style="${at};height:40px;background:#223;clip-path:path('M0 0 H420 V21 H0 Z M0 25 H420 V40 H0 Z')"></div>`)}
          ${row('Words behind a filled box with borders', `<div style="${at};height:4px;border-top:21px solid #223;border-bottom:15px solid #223;background:#223"></div>`)}
          ${row('Words behind one thick border', `<div style="${at};height:0;border-top:40px solid #223"></div>`)}
          ${row('Words beside a colour clipped to text', `<div style="${at};height:40px;background:#223;-webkit-background-clip:text;background-clip:text"></div>`)}`),
        { width: 1024, height: 900 },
      );
      const letters = await pageNow().evaluate(() => {
        const p = document.querySelector('main p') as Element;
        const range = document.createRange();
        range.selectNodeContents(p);
        const r = range.getClientRects()[0];
        return { top: r.top - p.getBoundingClientRect().top, bottom: r.bottom - p.getBoundingClientRect().top };
      });
      const fifth = (letters.bottom - letters.top) / 5;
      expect(letters.top + fifth).toBeLessThan(21);
      expect(letters.bottom - fifth).toBeGreaterThan(25);
      for (const text of ['Words behind a slit in one box', 'Words behind a slit in its padding', 'Words behind a slit its clip-path cuts']) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but the driver cannot be sure a person sees it: ${THIN('<div>')}.`);
        expect(failed(await step(session, `expect-no-text "${text}"`)), text).toMatch(new RegExp(`^"${text}" is still shown in the main area, paragraph "${text}" after 1 s \\(at [^)]*\\); a person may still see it: ${esc(THIN('<div>'))}\\.$`));
      }
      for (const text of ['Words behind a filled box with borders', 'Words behind one thick border']) {
        expect(failed(await step(session, `expect-text "${text}"`)), text).toBe(`"${text}" is present in the main area, paragraph "${text}", but a person cannot see it: it is covered by <div>.`);
        expect(passed(await step(session, `expect-no-text "${text}"`)), text).toBe(`"${text}" is not shown in the whole page; it is present but not visible: it is covered by <div> (paragraph "${text}")`);
      }
      expect(passed(await step(session, 'expect-text "Words beside a colour clipped to text"'))).toBe('found "Words beside a colour clipped to text" in the main area, paragraph "Words beside a colour clipped to text"');
      expect(failed(await step(session, 'expect-no-text "Words beside a colour clipped to text"'))).toMatch(/^"Words beside a colour clipped to text" is still shown in the main area, paragraph "Words beside a colour clipped to text" after 1 s \(at [^)]*\)\.$/);
    }, 30_000);
  });

  describe('words a person sees only in part', () => {
    const NAME = 'Harborview Grocer and Bakery';
    const partly = async (body: string, text: string, seen: RegExp, hiddenBy: RegExp) => {
      const session = await open(appShell(body));
      const shown = failed(await step(session, `expect-text "${text}"`));
      expect(shown).toMatch(new RegExp(`^"${text}" is only partly on show in the main area, `));
      expect(shown).toMatch(seen);
      expect(shown).toMatch(hiddenBy);
      const gone = failed(await step(session, `expect-no-text "${text}"`));
      expect(gone).toMatch(new RegExp(`^"${text}" is still partly shown in the main area, `));
      expect(gone).toMatch(seen);
      expect(gone).toMatch(hiddenBy);
      return session;
    };

    it('fails both steps on a line whose right half is under an opaque box, and passes a word wholly on show or wholly covered beside it', async () => {
      const session = await partly(
        `<div style="position:relative;width:max-content"><p style="margin:0">${NAME}</p><div style="position:absolute;top:0;bottom:0;left:50%;right:0;background:#fff"></div></div>`,
        NAME,
        /a person sees "Harborview Gro?c?e?r?[^"]*", and the rest is covered by <div>/,
        /covered by <div>/,
      );
      expect(passed(await step(session, 'expect-text Harborview'))).toMatch(/found "Harborview" in the main area/);
      expect(passed(await step(session, 'expect-no-text Bakery'))).toMatch(/"Bakery" is not shown in the whole page; it is present but not visible: it is covered by <div>/);
    });

    it('fails both steps on a line cut off at its end, at its start, and with an ellipsis, by a box that hides what does not fit', async () => {
      await partly(`<div style="width:120px;overflow:hidden;white-space:nowrap">${NAME}</div>`, NAME, /a person sees "Harborview[^"]*", and the rest is cut off by <div>/, /cut off by <div>/);
      await context?.close();
      await partly(
        `<div style="width:160px;overflow:hidden;white-space:nowrap"><div style="margin-left:-60px">${NAME}</div></div>`,
        NAME,
        /a person sees "[^"]*and Bakery", and the rest is cut off by <div>/,
        /cut off by <div>/,
      );
      await context?.close();
      await partly(
        `<div style="width:120px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${NAME}</div>`,
        NAME,
        /a person sees "Harborview[^"]*", and the rest is cut off with an ellipsis by <div>/,
        /ellipsis/,
      );
    });

    it('fails both steps on a line cut off at its top or its bottom', async () => {
      await partly(
        `<div style="height:30px;overflow:hidden;width:400px;line-height:20px"><p style="margin:-10px 0 0">${NAME}</p></div>`,
        NAME,
        /a person sees none of it whole: part of it is cut off by <div>/,
        /cut off by <div>/,
      );
      await context?.close();
      const session = await partly(
        '<div style="height:30px;overflow:hidden;width:110px;line-height:20px">Harborview Grocer</div>',
        'Harborview Grocer',
        /a person sees "Harborview", and the rest is cut off by <div>/,
        /cut off by <div>/,
      );
      expect(passed(await step(session, 'expect-text Harborview'))).toMatch(/found "Harborview"/);
    });

    it('fails both steps on a two-line match whose second line is covered', async () => {
      const session = await partly(
        '<div style="position:relative;width:110px;line-height:20px"><p style="margin:0">Harborview Grocer</p><div style="position:absolute;left:0;right:0;top:20px;height:20px;background:#fff"></div></div>',
        'Harborview Grocer',
        /a person sees "Harborview", and the rest is covered by <div>/,
        /covered by <div>/,
      );
      expect(passed(await step(session, 'expect-text Harborview'))).toMatch(/found "Harborview"/);
      expect(passed(await step(session, 'expect-no-text Grocer'))).toMatch(/present but not visible: it is covered by <div>/);
    });

    it('counts the letters an ellipsis stands in for as cut off, also when the words would fit the box without it', async () => {
      const session = await open(
        appShell('<div id="kestrel" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding-right:12px;width:max-content">Kestrel Point Savings Certificate</div>'),
      );
      await pageNow().evaluate(() => {
        const box = document.getElementById('kestrel') as HTMLElement;
        const range = document.createRange();
        range.setStart(box.firstChild as Text, 0);
        range.setEnd(box.firstChild as Text, 'Kestrel Point Savings'.length);
        box.style.width = `${Math.ceil(range.getBoundingClientRect().width) - 2}px`;
      });
      const shown = failed(await step(session, 'expect-text "Kestrel Point Savings"'));
      expect(shown).toMatch(/^"Kestrel Point Savings" is only partly on show in the main area, /);
      expect(shown).toMatch(/a person sees "Kestrel Point Sa[^"]*", and the rest is cut off with an ellipsis by <div>/);
      expect(shown).not.toContain('a person sees "Kestrel Point Savings"');
      expect(failed(await step(session, 'expect-no-text "Kestrel Point Savings"'))).toMatch(/^"Kestrel Point Savings" is still partly shown in the main area, /);
      expect(passed(await step(session, 'expect-text "Kestrel Point"'))).toMatch(/found "Kestrel Point" in the main area/);
    });

    it('counts a letter that runs past where the ellipsis starts by less than a pixel as cut off, as the browser leaves it out', async () => {
      const session = await open(appShell('<div id="osprey" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis;width:max-content">Osprey Lane Savings Certificate</div>'));
      await pageNow().evaluate(() => {
        const box = document.getElementById('osprey') as HTMLElement;
        const range = document.createRange();
        range.setStart(box.firstChild as Text, 0);
        range.setEnd(box.firstChild as Text, 'Osprey Lane Savings'.length);
        const pen = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
        pen.font = getComputedStyle(box).font;
        box.style.width = `${range.getBoundingClientRect().width + pen.measureText('…').width - 0.3}px`;
      });
      expect(failed(await step(session, 'expect-text "Osprey Lane Savings"'))).toMatch(/a person sees "Osprey Lane Saving", and the rest is cut off with an ellipsis by <div>/);
      expect(passed(await step(session, 'expect-text "Osprey Lane"'))).toMatch(/found "Osprey Lane"/);
    });

    it('names only the letters a person sees when one element of a match is wholly covered beside one wholly on show', async () => {
      const session = await open(
        appShell('<div id="olive" style="position:relative;width:max-content"><span id="olive-a">Olive Court Shown Words</span><span id="olive-b"> Pine Ridge Covered Words</span><div id="olive-cover" style="position:absolute;top:0;bottom:0;background:#fff"></div></div>'),
      );
      await pageNow().evaluate(() => {
        const a = (document.getElementById('olive-a') as HTMLElement).getBoundingClientRect();
        const b = (document.getElementById('olive-b') as HTMLElement).getBoundingClientRect();
        const host = (document.getElementById('olive') as HTMLElement).getBoundingClientRect();
        const cover = document.getElementById('olive-cover') as HTMLElement;
        cover.style.left = `${a.right - host.left + 3}px`;
        cover.style.width = `${b.right - a.right}px`;
      });
      const shown = failed(await step(session, 'expect-text "Olive Court Shown Words Pine Ridge Covered Words"'));
      expect(shown).toMatch(/a person sees "Olive Court Shown Words", and the rest is covered by <div>/);
    });

    it('fails both steps when one element of the match is at 0% opacity and the rest is drawn', async () => {
      await partly(`<p>Harborview <span style="opacity:0">Grocer</span> and Bakery</p>`, NAME, /a person sees "Harborview", "and Bakery"/, /drawn at 0% opacity/);
    });

    it('passes words a person sees whole: a sliver under one pixel, a tight line box, a neighbour touching the edge, and words scrolled to in a list', async () => {
      const session = await open(
        appShell(`
          <div style="width:max-content;overflow:hidden;line-height:1;white-space:nowrap">Tight Harborview Grocer</div>
          <p style="margin:0"><span>Edge Harborview</span><span style="display:inline-block;background:#fff;margin-left:-1px">X</span></p>
          <div style="width:max-content;overflow:hidden;white-space:nowrap"><span style="display:inline-block;margin-right:-0.6px">Sliver Harborview Grocer</span></div>
          <ul style="height:100px;overflow-y:auto;margin:0">${Array.from({ length: 30 }, (_, i) => `<li>Row ${i + 1}</li>`).join('')}<li>Far down Harborview</li></ul>`),
      );
      expect(passed(await step(session, 'expect-text "Tight Harborview Grocer"'))).toMatch(/found/);
      expect(passed(await step(session, 'expect-text "Edge Harborview"'))).toMatch(/found/);
      expect(passed(await step(session, 'expect-text "Sliver Harborview Grocer"'))).toMatch(/found/);
      expect(passed(await step(session, 'expect-text "Far down Harborview"'))).toMatch(/found "Far down Harborview" in the main area/);
      expect(failed(await step(session, 'expect-no-text "Far down Harborview"'))).toMatch(/^"Far down Harborview" is still shown in the main area/);
    });
  });

  describe('a popover placed by script that follows its word when the page scrolls', () => {
    const followingPopover = (above: number, below: string) =>
      appShell(`<div style="height:${above}px">Top of the calculator</div>
        <p style="margin:0"><button id="anchor">401(k)</button></p>
        <h3 style="margin:8px 0">Post-tax deductions</h3>
        <label>Roth share (%) <input value="0"></label>
        ${below}
        <div id="pop" role="dialog" aria-label="401(k) definition" style="position:fixed;left:0;top:0;width:420px;height:140px;background:#fff;border:1px solid #333">A workplace retirement plan you contribute to</div>
        <script>(function(){var a=document.getElementById('anchor');var pop=document.getElementById('pop');function place(){var r=a.getBoundingClientRect();pop.style.transform='translate('+r.left+'px,'+(r.bottom+4)+'px)'}place();document.addEventListener('scroll',function(){requestAnimationFrame(place)},true)})()</script>`);
    const popoverAtAnchor = () =>
      pageNow().evaluate(() => {
        const a = (document.getElementById('anchor') as HTMLElement).getBoundingClientRect();
        const pop = (document.getElementById('pop') as HTMLElement).getBoundingClientRect();
        return Math.abs(pop.top - (a.bottom + 4)) < 1;
      });

    it('fails words the popover lies over in a page that can scroll, and passes expect-no-text on them, without scrolling away from the popover', async () => {
      const session = await open(followingPopover(700, '<div style="height:1600px"></div><p>Bottom of the calculator</p>'));
      await pageNow().evaluate(async () => {
        (document.querySelector('main') as HTMLElement).scrollTop = 650;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      expect(await popoverAtAnchor()).toBe(true);
      const shown = failed(await step(session, 'expect-text "Post-tax deductions"'));
      expect(shown).toMatch(/^"Post-tax deductions" is present in the main area, heading "Post-tax deductions", but a person cannot see it: it is covered by dialog "401\(k\) definition"/);
      expect(passed(await step(session, 'expect-no-text "Post-tax deductions"'))).toMatch(/is not shown in the whole page; it is present but not visible: it is covered by dialog "401\(k\) definition"/);
      expect(failed(await step(session, 'expect-text "Roth share (%)"'))).toMatch(/covered by dialog "401\(k\) definition"/);
      expect(await pageNow().evaluate(() => (document.querySelector('main') as HTMLElement).scrollTop)).toBe(650);
      expect(await popoverAtAnchor()).toBe(true);
    });

    it('passes words below the window once they are brought to where a person sees them, after the popover has followed its word away', async () => {
      const session = await open(followingPopover(250, '<div style="height:1300px"></div><p style="margin:0">High earners pay an extra 0.9% above $200k</p><div style="height:900px"></div>'));
      expect(passed(await step(session, 'expect-text "High earners pay an extra 0.9% above $200k"'))).toMatch(/^found "High earners pay an extra 0.9% above \$200k" in the main area/);
      expect(failed(await step(session, 'expect-no-text "High earners pay an extra 0.9% above $200k"'))).toMatch(/^"High earners pay an extra 0.9% above \$200k" is still shown in the main area/);
      expect(await pageNow().evaluate(() => (document.querySelector('main') as HTMLElement).scrollTop)).toBe(0);
      expect(await popoverAtAnchor()).toBe(true);
      expect(await pageNow().evaluate(() => document.getElementById('cairn-drive-pointer-events'))).toBeNull();
    });

    it('scrolls a box with smooth scrolling at once and puts it back at once', async () => {
      const session = await open(
        appShell(`${Array.from({ length: 60 }, (_, i) => `<p style="margin:0;height:40px">Filler row ${i + 1}</p>`).join('')}<p>Quince Harbor Final Total</p><div style="height:1200px"></div>`),
      );
      await pageNow().evaluate(() => {
        (document.querySelector('main') as HTMLElement).style.scrollBehavior = 'smooth';
      });
      expect(passed(await step(session, 'expect-text "Quince Harbor Final Total"'))).toMatch(/^found/);
      expect(await pageNow().evaluate(() => (document.querySelector('main') as HTMLElement).scrollTop)).toBe(0);
      await pageNow().waitForTimeout(800);
      expect(await pageNow().evaluate(() => (document.querySelector('main') as HTMLElement).scrollTop)).toBe(0);
    });
  });

  describe('a box that clamps its lines', () => {
    const WORDS = 'Harbor Federal Credit Union savings certificate renewed for twelve months at the posted rate and paid out in spring';
    const CLAMP = appShell(`<h1>Clamp</h1><p id="clamp" style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;margin:0 0 0 12px;line-height:22px;width:200px">${WORDS}</p>`);
    const layOut = (fullest: boolean) =>
      pageNow().evaluate((full) => {
        const el = document.getElementById('clamp') as HTMLElement;
        const text = el.firstChild as Text;
        const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
        ctx.font = getComputedStyle(el).font;
        const ellipsis = ctx.measureText('…').width;
        const measure = () => {
          const box = el.getBoundingClientRect();
          const rows: Array<{ top: number; bottom: number; right: number; text: string }> = [];
          const range = document.createRange();
          for (let i = 0; i < text.data.length; i++) {
            range.setStart(text, i);
            range.setEnd(text, i + 1);
            const r = range.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            const middle = (r.top + r.bottom) / 2;
            const row = rows.find((l) => middle >= l.top && middle <= l.bottom);
            if (row === undefined) rows.push({ top: r.top, bottom: r.bottom, right: r.right, text: text.data[i] });
            else {
              row.text += text.data[i];
              if (text.data[i].trim() !== '') row.right = Math.max(row.right, r.right);
            }
          }
          return { rows, gap: rows.length > 2 ? box.right - rows[1].right : Infinity };
        };
        let pick = { width: 0, gap: full ? Infinity : -Infinity };
        for (let width = 150; width <= 320; width += 1) {
          el.style.width = `${width}px`;
          const m = measure();
          if (m.rows.length <= 2 || m.gap < 0) continue;
          if (full ? m.gap < pick.gap : m.gap > pick.gap) pick = { width, gap: m.gap };
        }
        el.style.width = `${pick.width}px`;
        const m = measure();
        const words = m.rows[1].text.trim().split(' ');
        return { gap: pick.gap, ellipsis, lastWord: words.at(-1) as string, lastTwo: words.slice(-2).join(' '), thirdLine: m.rows[2].text.trim() };
      }, fullest);

    it('reads the letters its ellipsis takes at the end of the last line kept as cut off with an ellipsis', async () => {
      const session = await open(CLAMP);
      const laid = await layOut(true);
      expect(laid.gap).toBeLessThan(laid.ellipsis);
      const problem = failed(await step(session, `expect-text "${laid.lastTwo}"`));
      expect(problem).toMatch(new RegExp(`^"${laid.lastTwo}" is only partly on show in the main area, inside paragraph "Harbor Federal Credit Union[^"]*": a person sees "[^"]+", and the rest is cut off with an ellipsis by paragraph "Harbor Federal`));
      const seen = problem.match(/a person sees "([^"]+)"/)?.[1] ?? '';
      expect(laid.lastTwo.startsWith(seen) && seen.length < laid.lastTwo.length, seen).toBe(true);
    });

    it('reads a last line kept with room for the ellipsis as whole, and the lines below as clipped', async () => {
      const session = await open(CLAMP);
      const laid = await layOut(false);
      expect(laid.gap).toBeGreaterThan(laid.ellipsis + 2);
      expect(passed(await step(session, `expect-text "${laid.lastWord}"`))).toMatch(new RegExp(`^found "${laid.lastWord}" in the main area, inside paragraph "Harbor Federal`));
      expect(failed(await step(session, `expect-text "${laid.thirdLine.split(' ').slice(0, 2).join(' ')}"`))).toMatch(/but a person cannot see it: it is clipped away by paragraph "Harbor Federal/);
    });
  });

  describe('a box that only hides what does not fit, around words the driver scrolls to', () => {
    const FILLER = '<div style="height:1500px">Filler above</div>';
    const TAIL = '<div style="height:1400px">Filler below</div>';
    const SHORTENING = 'width:260px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border:1px solid #999';
    const CLAMPED = 'width:300px;margin:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;border:1px solid #999';
    const FOUR_LINES = 'Alder words open the first line here. Birch words fill the second line now. Cedar words make the third line long. Dogwood words end the fourth.';
    const said = (outcome: StepOutcome) => (outcome.ok ? `ok: ${outcome.summary}` : `fail: ${outcome.problem}`);
    const watchBox = () =>
      pageNow().evaluate(() => {
        const box = document.getElementById('box') as HTMLElement;
        const seen = { most: 0 };
        (window as unknown as { boxSeen: typeof seen }).boxSeen = seen;
        box.addEventListener('scroll', () => {
          seen.most = Math.max(seen.most, Math.abs(box.scrollLeft), Math.abs(box.scrollTop));
        });
      });
    const boxMovedBy = async () => {
      await pageNow().evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      return pageNow().evaluate(() => (window as unknown as { boxSeen: { most: number } }).boxSeen.most);
    };
    const mainTo = (where: 'box' | 'top') =>
      pageNow().evaluate((to) => {
        const main = document.querySelector('main') as HTMLElement;
        const box = document.getElementById('box') as HTMLElement;
        main.scrollTo({ top: to === 'top' ? 0 : box.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 200, behavior: 'instant' });
      }, where);
    const sameBelowAsInWindow = async (session: Session, lines: string[]): Promise<string[]> => {
      await mainTo('box');
      const inWindow: string[] = [];
      for (const line of lines) inWindow.push(said(await step(session, line)));
      await mainTo('top');
      await watchBox();
      for (const [i, line] of lines.entries()) expect(said(await step(session, line)), `${line}, below the window`).toBe(inWindow[i]);
      expect(await boxMovedBy()).toBe(0);
      return inWindow;
    };

    it('judges words in a span of their own inside a box that shortens its text as the box draws them, whether the driver scrolls to them or not', async () => {
      const session = await open(appShell(`<h1>Accounts</h1>${FILLER}<div id="box" style="${SHORTENING}">Balance <span>carried over from the old account</span></div>${TAIL}`));
      const answers = await sameBelowAsInWindow(session, ['expect-text "from the old account"', 'expect-text "carried over from the old account"', 'expect-text "Balance carried over from the old account"']);
      expect(answers[0]).toMatch(/^fail: "from the old account" is only partly on show in the main area, inside <span> "carried over from the old account": a person sees "from the old", and the rest is cut off with an ellipsis by <div>/);
    });

    it('judges the last words of a box that holds only a little more than it shows as it draws them', async () => {
      const session = await open(appShell(`<h1>Accounts</h1>${FILLER}<div id="box" style="${SHORTENING.replace('260px', '300px')}"><b>$1,320,902</b> balance carried <span>in today's dollars</span></div>${TAIL}`));
      const answers = await sameBelowAsInWindow(session, ['expect-text "in today\'s dollars"', 'expect-text "dollars"']);
      expect(answers[0]).toMatch(/^fail: "in today's dollars" is only partly on show in the main area, <span> "in today's dollars": a person sees "in today's d[^"]*", and the rest is cut off with an ellipsis/);
    });

    it('judges the lines of a clamped box whose text is a span of its own as the box shows them', async () => {
      const session = await open(appShell(`<h1>Notes</h1>${FILLER}<p id="box" style="${CLAMPED}"><span>${FOUR_LINES}</span></p>${TAIL}`));
      const answers = await sameBelowAsInWindow(session, ['expect-text "Alder words"', 'expect-text "Cedar words"', 'expect-text "Dogwood words"']);
      expect(answers[0]).toMatch(/^ok: found "Alder words" in the main area/);
      expect(answers[1]).toMatch(/^fail: "Cedar words" is only partly on show in the main area, inside <span> "Alder words open the first line here\. Birch words fill th\.\.\.": a person sees "C/);
      expect(answers[2]).toMatch(/^fail: "Dogwood words" is present in the main area, inside <span> "Alder words[^"]*", but a person cannot see it: it is clipped away by paragraph/);
    });

    it('gives the same answers for text placed straight in such boxes, as it did before', async () => {
      const session = await open(appShell(`<h1>Accounts</h1>${FILLER}<div id="box" style="${SHORTENING}">Balance carried over from the old account</div><p style="${CLAMPED};margin-top:20px">${FOUR_LINES}</p>${TAIL}`));
      await sameBelowAsInWindow(session, ['expect-text "from the old account"', 'expect-text "Alder words"', 'expect-text "Cedar words"']);
    });

    it('takes the failure shot of words cut by such a box without moving the box\'s content', async () => {
      const session = await open(appShell(`<h1>Accounts</h1><p>Above</p><div id="box" style="${SHORTENING}">Balance <span>carried over from the old account</span></div>${TAIL}`));
      await watchBox();
      expect(failed(await step(session, 'expect-text "from the old account"'))).toMatch(/a person sees "from the old", and the rest is cut off with an ellipsis/);
      const evidence = await session.failureEvidence(1);
      expect(evidence.outlined).toBe('the box that holds "from the old account"');
      expect(await boxMovedBy()).toBe(0);
    });
  });

  describe('the ellipsis and the first character of a line', () => {
    const WORDS = 'Sample Home · all payers';
    const narrowTo = (extra: 'whole-letter' | 'part-letter') =>
      pageNow().evaluate((mode) => {
        const box = document.getElementById('subtitle') as HTMLElement;
        const range = document.createRange();
        range.setStart(box.firstChild as Text, 0);
        range.setEnd(box.firstChild as Text, 1);
        const letter = range.getBoundingClientRect().width;
        const pen = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
        pen.font = getComputedStyle(box).font;
        const dots = pen.measureText('…').width;
        box.style.width = `${mode === 'whole-letter' ? letter + dots / 2 : letter - 4}px`;
        return { letter, dots };
      }, extra);

    it('names a whole first letter as seen when the box is too narrow for it and the ellipsis, as the browser still draws it', async () => {
      const session = await open(appShell(`<div id="subtitle" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${WORDS}</div>`));
      await narrowTo('whole-letter');
      expect(failed(await step(session, 'expect-no-text "Sample Home"'))).toMatch(/^"Sample Home" is still partly shown in the main area, .*: a person sees "S", and the rest is cut off/);
      expect(failed(await step(session, 'expect-text "Sample Home"'))).toMatch(/^"Sample Home" is only partly on show in the main area, .*: a person sees "S", and the rest is cut off/);
    });

    it('fails both steps as partly shown when only part of the first letter fits, since that part is drawn', async () => {
      const session = await open(appShell(`<div id="subtitle" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${WORDS}</div>`));
      await narrowTo('part-letter');
      expect(failed(await step(session, 'expect-no-text "Sample Home"'))).toMatch(/^"Sample Home" is still partly shown in the main area, .*: a person sees none of it whole: part of it is cut off by <div>/);
      expect(failed(await step(session, 'expect-text "Sample Home"'))).toMatch(/^"Sample Home" is only partly on show in the main area, .*: a person sees none of it whole/);
    });

    it('takes the ellipsis of a box from its own line text, so a shortening box around a wider block clips that block and draws no ellipsis over it', async () => {
      const WORDS = 'Debt-free Jun 2046 · FI Aug 2033';
      const session = await open(
        appShell(`<button style="display:block;width:150px;padding:0;border:0;background:none;font:inherit;text-align:left;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"><div style="width:400px">${WORDS}</div></button>`),
      );
      const problem = failed(await step(session, `expect-text "${WORDS}"`));
      expect(problem).toMatch(/a person sees "Debt-free Jun[^"]*", and the rest is cut off by button/);
      expect(problem).not.toMatch(/with an ellipsis/);
    });

    it('sees an ellipsis on a line that runs past its box by a third of a pixel, where the whole-pixel widths are equal', async () => {
      const SENTENCE = 'Accept the Historical Backtest disclosure to run stress tests.';
      const session = await open(appShell(`<p id="line" style="margin:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;width:max-content">${SENTENCE}</p>`));
      const tuned = await pageNow().evaluate(() => {
        const box = document.getElementById('line') as HTMLElement;
        for (let size = 16; size < 18; size += 0.05) {
          box.style.width = 'max-content';
          box.style.fontSize = `${size}px`;
          const range = document.createRange();
          range.selectNodeContents(box);
          const full = range.getBoundingClientRect().width;
          box.style.width = `${full - 1 / 3}px`;
          if (box.scrollWidth === box.clientWidth) return { size, over: full - box.getBoundingClientRect().width };
        }
        return null;
      });
      expect(tuned).not.toBeNull();
      expect(tuned?.over ?? 0).toBeGreaterThan(0.25);
      expect(failed(await step(session, `expect-text "${SENTENCE}"`))).toMatch(/is only partly on show in the main area, .*and the rest is cut off with an ellipsis by paragraph/);
      expect(failed(await step(session, `expect-no-text "${SENTENCE}"`))).toMatch(/is still partly shown in the main area/);
      expect(failed(await step(session, 'expect-text "run stress tests."'))).toMatch(/^"run stress tests\." is only partly on show in the main area, .*a person sees "run stress te?s?"/);
      expect(passed(await step(session, 'expect-text "Accept the Historical Backtest disclosure to run stress"'))).toMatch(/^found/);
    });
  });

  describe('an accessible name beside the same words drawn only in part', () => {
    it('reports the drawn words as partly shown, not the title as a pass, and still passes a name that draws no such text', async () => {
      const WORDS = "Not take-home surplus — taxes aren't deducted";
      const session = await open(
        appShell(`<div title="${WORDS}" style="width:240px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${WORDS}</div><button aria-label="Delete row"><svg width="10" height="10"></svg></button>`),
      );
      expect(failed(await step(session, `expect-text "${WORDS}"`))).toMatch(/is only partly on show in the main area, .*a person sees "Not take-home surplus/);
      expect(failed(await step(session, 'expect-no-text "taxes aren\'t deducted"'))).toMatch(/^"taxes aren't deducted" is still partly shown in the main area/);
      expect(failed(await step(session, 'expect-text "taxes aren\'t deducted"'))).toMatch(/^"taxes aren't deducted" is only partly on show in the main area/);
      expect(passed(await step(session, 'expect-text "Not take-home surplus"'))).toMatch(/^found "Not take-home surplus" in the main area, inside <div>/);
      expect(passed(await step(session, 'expect-text "Delete row"'))).toMatch(/; it is the accessible name of button "Delete row", not text drawn on screen/);
    });
  });

  describe('an accessible name does not carry words drawn on the page where a person does not see them whole', () => {
    const NAMED = appShell(`<section aria-label="Since November"><a href="#" aria-label="Net worth is up. See net worth." style="display:block">Net worth is up. <span style="opacity:0">See net worth</span></a></section>
      <div style="display:flex;gap:8px;align-items:center"><div style="width:22px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"><h3 style="margin:0;display:inline">Sample Home</h3></div><button aria-label="Edit details for Sample Home">Edit</button></div>
      <div style="position:relative;width:max-content"><p style="margin:0">Harbor Federal savings</p><div style="position:absolute;inset:0;background:#fff"></div></div><img alt="Logo of Harbor Federal savings" width="20" height="20" style="background:#ccc">
      <button aria-label="Delete row"><svg width="10" height="10"></svg></button>`);

    const NOT_COUNTED = "holds these words too, and a name does not count while the page's own text holds them";

    it('fails on the drawn copy at 0% opacity and names the element whose name holds the words, and still passes a name with no drawn copy', async () => {
      const session = await open(NAMED);
      const faded = await step(session, 'expect-text "See net worth"');
      expect(failed(faded)).toMatch(/^"See net worth" is present in the main area, <span> "See net worth", but a person cannot see it: it is drawn at 0% opacity\.$/);
      expect(faded.ok ? [] : faded.details).toContain(`not counted: the accessible name of link "Net worth is up. See net worth." in the main area ${NOT_COUNTED}`);
      expect(failed(await step(session, 'expect-no-text "See net worth"'))).toMatch(/^"See net worth" is still shown in the main area, link "Net worth is up\. See net worth\." after 1 s .*; it is the accessible name of link/);
      expect(passed(await step(session, 'expect-text "Delete row"'))).toBe('found "Delete row" in the main area, button "Delete row"; it is the accessible name of button "Delete row", not text drawn on screen');
    });

    it('fails on the drawn copy only partly on show beside a button whose name holds the words, and names the button', async () => {
      const session = await open(NAMED);
      const cut = await step(session, 'expect-text "Sample Home"');
      expect(failed(cut)).toMatch(/^"Sample Home" is only partly on show in the main area, heading "Sample Home": a person sees "S", and the rest is cut off with an ellipsis by <div>/);
      expect(cut.ok ? [] : cut.details).toContain(`not counted: the accessible name of button "Edit details for Sample Home" in the main area ${NOT_COUNTED}`);
    });

    it('fails on the drawn copy under a cover while an image elsewhere is named with the words, and names the image', async () => {
      const session = await open(NAMED);
      const covered = await step(session, 'expect-text "Harbor Federal savings"');
      expect(failed(covered)).toMatch(/^"Harbor Federal savings" is present in the main area, paragraph "Harbor Federal savings", but a person cannot see it: it is covered by <div>\.$/);
      expect(covered.ok ? [] : covered.details).toContain(`not counted: the accessible name of img "Logo of Harbor Federal savings" in the main area ${NOT_COUNTED}`);
    });

    it('tries every place in a name and keeps the one that is whole words in the case given', async () => {
      const session = await open(
        appShell(`<label>Withdrawal order <select><option>Taxable first</option></select></label>
          <div aria-label="Safe Withdrawal Rate — annual % of your portfolio you can withdraw">4%</div>`),
      );
      expect(passed(await step(session, 'expect-text "withdraw"'))).toBe(
        'found "withdraw" in the main area, <div> "Safe Withdrawal Rate — annual % of your portfolio you can..."; it is the accessible name of <div> "Safe Withdrawal Rate — annual % of your portfolio you can...", not text drawn on screen',
      );
    });

    it('tries every name of an element, not only the first that holds the letters', async () => {
      const session = await open(appShell('<h1>Plan</h1><img alt="Chart of withdrawals" title="How much you can withdraw" width="20" height="20" style="background:#ccc">'));
      expect(passed(await step(session, 'expect-text "withdraw"'))).toBe(
        'found "withdraw" in the main area, img "How much you can withdraw"; it is the accessible name of img "How much you can withdraw", not text drawn on screen',
      );
    });

    it('reads a placeholder as the field\'s own drawn text while the field is empty, and not at all once it holds text', async () => {
      const session = await open(appShell('<h1>Manage tickers</h1><input type="search" role="searchbox" aria-label="Search tickers" placeholder="Search 286 tickers…">'));
      expect(passed(await step(session, 'expect-text "Search 286 tickers"'))).toBe('found "Search 286 tickers" in the main area, inside searchbox');
      expect(failed(await step(session, 'expect-no-text "Search 286 tickers"'))).toMatch(/^"Search 286 tickers" is still shown in the main area, inside searchbox after 1 s /);
      expect(passed(await step(session, 'fill "Search tickers" C'))).toMatch(/holds "C"/);
      expect(failed(await step(session, 'expect-text "Search 286 tickers"'))).toMatch(/^"Search 286 tickers" is not shown in the page outside the sidebar after 1 s /);
      expect(passed(await step(session, 'expect-no-text "Search 286 tickers"'))).toBe('"Search 286 tickers" is not shown in the whole page');
    });
  });

  describe('the failure picture of a text step shows its words', () => {
    const BLUE: [number, number, number] = [0, 160, 240];
    const bluePixels = (file: string) =>
      pageNow().evaluate(
        async ({ data, rgb }) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
          pen.drawImage(img, 0, 0);
          const px = pen.getImageData(0, 0, canvas.width, canvas.height).data;
          let count = 0;
          for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - rgb[0]) < 6 && Math.abs(px[i + 1] - rgb[1]) < 6 && Math.abs(px[i + 2] - rgb[2]) < 6) count += 1;
          return count;
        },
        { data: readFileSync(file).toString('base64'), rgb: BLUE },
      );
    const mainTop = () => pageNow().evaluate(() => (document.querySelector('main') as HTMLElement).scrollTop);
    const page = appShell(`<div style="height:1600px">Top of the tickers</div>
      <p><span style="background:rgb(0,160,240);color:#fff;padding:4px">Netflix Inc · NFLX</span></p>
      <div id="cut" style="width:220px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:rgb(0,160,240);color:#fff">Accept the disclosure to run stress tests.</div>
      <div style="height:1600px"></div>`);

    it('shows the words of expect-no-text and of a partly shown expect-text in the picture, and leaves the page scrolled as it was', async () => {
      const session = await open(page);
      await pageNow().evaluate(() => {
        (document.querySelector('main') as HTMLElement).scrollTop = 300;
      });
      failed(await step(session, 'expect-no-text "Netflix Inc"', 2));
      expect(await mainTop()).toBe(300);
      const gone = await session.failureEvidence(2);
      expect(gone.screenshot).not.toBeNull();
      expect(await bluePixels(gone.screenshot as string)).toBeGreaterThan(200);
      expect(await mainTop()).toBe(300);
      failed(await step(session, 'expect-text "Accept the disclosure to run stress tests."', 3));
      const partlyShot = await session.failureEvidence(3);
      expect(await bluePixels(partlyShot.screenshot as string)).toBeGreaterThan(200);
      expect(await mainTop()).toBe(300);
    });
  });

  describe('the failure shot of a text step shows the words as the step judged them', () => {
    const WORDS: [number, number, number] = [0, 90, 255];
    const insideOutline = (file: string) =>
      pageNow().evaluate(
        async ({ data, rgb }) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
          pen.drawImage(img, 0, 0);
          const px = pen.getImageData(0, 0, canvas.width, canvas.height).data;
          const near = (i: number, c: readonly number[]) => Math.abs(px[i] - c[0]) < 8 && Math.abs(px[i + 1] - c[1]) < 8 && Math.abs(px[i + 2] - c[2]) < 8;
          let left = Infinity;
          let top = Infinity;
          let right = -1;
          let bottom = -1;
          for (let y = 0; y < canvas.height; y++)
            for (let x = 0; x < canvas.width; x++)
              if (near((y * canvas.width + x) * 4, [208, 2, 27])) {
                left = Math.min(left, x);
                top = Math.min(top, y);
                right = Math.max(right, x);
                bottom = Math.max(bottom, y);
              }
          let words = 0;
          for (let y = top + 1; y < bottom; y++) for (let x = left + 1; x < right; x++) if (near((y * canvas.width + x) * 4, rgb)) words += 1;
          return { outlined: right >= 0, words };
        },
        { data: readFileSync(file).toString('base64'), rgb: WORDS },
      );
    const offsets = () => pageNow().evaluate(() => ({ main: (document.querySelector('main') as HTMLElement).scrollTop, page: window.scrollY }));
    const counter = `<script>(function(){window.__scrolled=0;document.addEventListener('scroll',function(){window.__scrolled+=1},true)})()</script>`;
    const scrolls = () => pageNow().evaluate(() => (window as unknown as { __scrolled: number }).__scrolled);
    const zeroScrolls = () =>
      pageNow().evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        (window as unknown as { __scrolled: number }).__scrolled = 0;
      });
    const rows = Array.from({ length: 40 }, (_, i) =>
      i === 20
        ? '<div style="height:40px;color:rgb(0,90,255);font-weight:bold;font-size:22px">BSV Vanguard Short-Term Bond ETF</div>'
        : `<div style="height:40px">Ticker row ${i + 1}</div>`,
    ).join('');
    const stickyPage = appShell(`<div style="position:sticky;top:0;height:80px;background:#fff;z-index:2;border-bottom:1px solid #999">Search tickers</div>${rows}<div style="height:900px"></div>${counter}`);

    it('brings words under a sticky bar to the middle for the shot, as the step did to judge them, says so, and leaves the page scrolled as it was', async () => {
      const session = await open(stickyPage);
      await pageNow().evaluate(() => {
        (document.querySelector('main') as HTMLElement).scrollTop = 860;
      });
      const before = await offsets();
      expect(failed(await step(session, 'expect-no-text "BSV"', 2))).toMatch(/^"BSV" is still shown/);
      const gone = await session.failureEvidence(2);
      const goneShot = await insideOutline(gone.screenshot as string);
      expect(goneShot.outlined).toBe(true);
      expect(goneShot.words).toBeGreaterThan(100);
      expect(gone.scrolledForShot).toBe(true);
      expect(failureShotNote(gone)).toBe(' (scrolled to the box that holds "BSV" and outlined it in red)');
      expect(await offsets()).toEqual(before);
      failed(await step(session, 'expect-text "bsv vanguard"', 3));
      const wrongCase = await session.failureEvidence(3);
      expect(wrongCase.scrolledForShot).toBe(true);
      expect(failureShotNote(wrongCase)).toBe(' (scrolled to the box that holds "BSV Vanguard" and outlined it in red)');
      expect((await insideOutline(wrongCase.screenshot as string)).words).toBeGreaterThan(100);
      expect(await offsets()).toEqual(before);
    });

    it('takes the shot where the page is, and says the page was not scrolled, for words whole in the window under a popover or under nothing', async () => {
      const session = await open(
        appShell(`<div style="height:120px">Top</div>
          <p style="margin:0;color:rgb(0,90,255);font-size:22px;font-weight:bold">Words under the popover</p>
          <p style="margin:40px 0 0;color:rgb(0,90,255);font-size:22px;font-weight:bold">Words with nothing over them</p>
          <div style="height:1600px"></div>
          <div role="dialog" aria-label="Glossary" style="position:fixed;left:0;top:110px;width:900px;height:60px;background:#fff;border:1px solid #333;z-index:3">Glossary term</div>${counter}`),
      );
      await pageNow().evaluate(() => {
        (document.querySelector('main') as HTMLElement).scrollTop = 30;
      });
      await zeroScrolls();
      expect(failed(await step(session, 'expect-text "Words under the popover"', 2))).toMatch(/covered by dialog "Glossary"/);
      const covered = await session.failureEvidence(2);
      expect(await scrolls()).toBe(0);
      expect(covered.scrolledForShot).toBe(false);
      expect(failureShotNote(covered)).toBe(' (outlined the box that holds "Words under the popover" in red where it is; the page was not scrolled for the shot)');
      expect(failed(await step(session, 'expect-no-text "Words with nothing over them"', 3))).toMatch(/is still shown/);
      const plain = await session.failureEvidence(3);
      expect(plain.scrolledForShot).toBe(false);
      expect(failureShotNote(plain)).toMatch(/where it is; the page was not scrolled for the shot\)$/);
      expect((await insideOutline(plain.screenshot as string)).words).toBeGreaterThan(100);
      expect(await scrolls()).toBe(0);
      expect(await offsets()).toEqual({ main: 30, page: 0 });
    });

    it('still brings the shot to words drawn at 0% opacity below the window, since their box is not whole in the window', async () => {
      const session = await open(appShell(`<div style="height:1400px">Top</div><p style="opacity:0">Ghost words</p><div style="height:1400px"></div>${counter}`));
      await zeroScrolls();
      expect(failed(await step(session, 'expect-text "Ghost words"', 2))).toMatch(/0% opacity/);
      const ghost = await session.failureEvidence(2);
      expect(await scrolls()).toBeGreaterThan(0);
      expect(await offsets()).toEqual({ main: 0, page: 0 });
      expect(ghost.scrolledForShot).toBe(true);
      expect(failureShotNote(ghost)).toBe(' (scrolled to the box that holds "Ghost words" and outlined it in red)');
    });
  });

  describe('the scrolling of a text step never reaches the page as pointer movement', () => {
    const hoverPage = appShell(`<div style="height:420px">Top of the paycheck</div>
      <p style="margin:0"><button id="fsa" data-term="FSA">FSA</button></p>
      <p style="margin:0"><button id="espp" data-term="ESPP">ESPP</button></p>
      ${Array.from({ length: 40 }, (_, i) => `<p style="margin:0;height:40px"><button data-term="Term ${i + 1}">Term ${i + 1}</button></p>`).join('')}
      <p style="margin:0">Far below the paycheck</p>
      <div style="height:1200px"></div>
      <div id="pop" role="dialog" style="position:fixed;left:400px;top:60px;width:300px;background:#fff;border:1px solid #333" hidden></div>
      <script>(function(){
        window.__hovered=0;window.__scrolled=0;
        ['pointerover','pointerout','pointerenter','pointerleave','pointermove','mouseover','mouseout','mouseenter','mouseleave','mousemove'].forEach(function(t){document.addEventListener(t,function(){window.__hovered+=1},true)});
        document.addEventListener('scroll',function(){window.__scrolled+=1},true);
        var pop=document.getElementById('pop');
        document.querySelectorAll('[data-term]').forEach(function(b){
          b.addEventListener('pointerenter',function(){pop.textContent=b.dataset.term+' definition';pop.hidden=false});
          b.addEventListener('pointerleave',function(){pop.hidden=true});
        });
      })()</script>`);
    const popover = () =>
      pageNow().evaluate(() => {
        const pop = document.getElementById('pop') as HTMLElement;
        return pop.hidden ? null : pop.textContent;
      });
    const counts = () =>
      pageNow().evaluate(() => ({ hovered: (window as unknown as { __hovered: number }).__hovered, scrolled: (window as unknown as { __scrolled: number }).__scrolled }));
    const reset = () =>
      pageNow().evaluate(() => {
        (window as unknown as { __hovered: number }).__hovered = 0;
        (window as unknown as { __scrolled: number }).__scrolled = 0;
      });

    it('keeps the popover the person opened, opens no other, and takes the picture of words already whole in the window without scrolling', async () => {
      const session = await open(hoverPage);
      passed(await step(session, 'click ESPP'));
      expect(await popover()).toBe('ESPP definition');
      await reset();
      failed(await step(session, 'expect-no-text "FSA"', 2));
      await session.failureEvidence(2);
      await pageNow().waitForTimeout(300);
      expect(await popover()).toBe('ESPP definition');
      expect(await counts()).toEqual({ hovered: 0, scrolled: 0 });
      passed(await step(session, 'expect-text "Far below the paycheck"', 3));
      failed(await step(session, 'expect-no-text "Far below the paycheck"', 4));
      await session.failureEvidence(4);
      await pageNow().waitForTimeout(300);
      expect(await popover()).toBe('ESPP definition');
      expect((await counts()).hovered).toBe(0);
      expect(await pageNow().evaluate(() => (document.querySelector('main') as HTMLElement).scrollTop)).toBe(0);
      expect(passed(await step(session, 'expect-text "ESPP definition"', 5))).toMatch(/^found "ESPP definition"/);
    });
  });

  describe('a blank or loading page proves nothing', () => {
    it('fails expect-no-text on an empty app root and on the loading skeleton', async () => {
      const blank = await open(shell(''));
      expect(failed(await step(blank, 'expect-no-text "Could not save"'))).toMatch(/Could not look for "Could not save": the page is blank: the app root holds nothing/);
      await context?.close();
      const loading = await open(shell('<div role="status" aria-label="Loading page"></div>'));
      expect(failed(await step(loading, 'expect-no-text "Could not save"'))).toMatch(/Could not look for "Could not save": the page is still loading/);
    });

    it('fails a click that leaves the app blank, and the expect-no-text after it', async () => {
      const session = await open(shell(`<main><h1>Review</h1><button onclick="document.getElementById('root').innerHTML=''">Save</button></main>`));
      expect(failed(await step(session, 'click Save'))).toMatch(/The app went blank after clicking button "Save"/);
      expect(failed(await step(session, 'expect-no-text Review'))).toMatch(/Could not look for "Review": the page is blank/);
    });
  });

  describe('press, resize and theme look at the page afterwards, as click does', () => {
    const EMPTY_ROOT = "document.getElementById('root').innerHTML=''";
    const KEEP_CHANGING = "setInterval(function(){var n=document.getElementById('ticker');n.textContent=String(Date.now())},50)";
    const darkOn = (body: string) => `<script>matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(e){document.documentElement.classList.toggle('dark',e.matches);${body}})</script>`;

    it('fails a key press after which the app root is empty', async () => {
      const session = await open(shell(`<main><h1>Review</h1><input aria-label="Name" onkeydown="if(event.key==='Enter'){${EMPTY_ROOT}}"></main>`));
      await pageNow().focus('input');
      expect(failed(await step(session, 'press Enter'))).toMatch(/^The app went blank after pressing Enter: its root element holds nothing, which is how a crash looks \(at /);
    });

    it('fails a resize after which the app root is empty', async () => {
      const session = await open(shell(`<main><h1>Review</h1></main><script>addEventListener('resize',function(){${EMPTY_ROOT}})</script>`));
      expect(failed(await step(session, 'resize 800x600'))).toMatch(/^The app went blank after resizing the window to 800x600: its root element holds nothing/);
    });

    it('fails a theme change after which the app root is empty', async () => {
      const session = await open(shell(`<main><h1>Review</h1></main>${darkOn(EMPTY_ROOT)}`));
      expect(failed(await step(session, 'theme dark'))).toMatch(/^The app went blank after switching to the dark color scheme: its root element holds nothing/);
    });

    const restless = (on: 'press' | 'resize' | 'theme') =>
      shell(
        `<main><h1>Review</h1><p id="ticker">0</p><input aria-label="Name"${on === 'press' ? ` onkeydown="if(event.key==='Enter'){${KEEP_CHANGING}}"` : ''}></main>${on === 'resize' ? `<script>addEventListener('resize',function(){${KEEP_CHANGING}})</script>` : ''}${darkOn(on === 'theme' ? KEEP_CHANGING : '')}`,
      );

    it('says when the page did not settle after a key press', async () => {
      const session = await open(restless('press'));
      await pageNow().evaluate(countMutations, '__cairnDriveMutations');
      await pageNow().focus('input');
      expect(passed(await step(session, 'press Enter'))).toMatch(/^pressed Enter; focus is on .*; the page did not settle within 2 s after this step \(it kept changing\)$/);
    });

    it('says when the page did not settle after a resize', async () => {
      const session = await open(restless('resize'));
      await pageNow().evaluate(countMutations, '__cairnDriveMutations');
      expect(passed(await step(session, 'resize 800x600'))).toBe('the window is 800x600; the page did not settle within 2 s after this step (it kept changing)');
    });

    it('says when the page did not settle after a theme change', async () => {
      const session = await open(restless('theme'));
      await pageNow().evaluate(countMutations, '__cairnDriveMutations');
      expect(passed(await step(session, 'theme dark'))).toBe('the app follows the dark color scheme; the page did not settle within 2 s after this step (it kept changing)');
    });

    it('passes a key press, a resize and a theme change on a page that stays drawn and quiet, with nothing added', async () => {
      const session = await open(shell(`<main><h1>Review</h1><input aria-label="Name"></main>${darkOn('')}`));
      await pageNow().focus('input');
      expect(passed(await step(session, 'press Tab'))).toMatch(/^pressed Tab; focus is on [^;]*$/);
      expect(passed(await step(session, 'resize 800x600'))).toBe('the window is 800x600');
      expect(passed(await step(session, 'theme dark'))).toBe('the app follows the dark color scheme');
    });
  });

  describe('click x2', () => {
    it('reaches the second click while the first is in flight and reports that it found the control disabled', async () => {
      const session = await open(
        shell(`<button onclick="this.disabled=true;window.saves=(window.saves||0)+1;setTimeout(()=>{this.disabled=false},1500)">Save</button>`),
      );
      expect(passed(await step(session, 'click Save x2'))).toMatch(
        /sent 2 clicks to button "Save" in the page with no wait between them: 1 landed on the enabled control, 1 did not \(it was disabled straight after the first\)/,
      );
      expect(await pageNow().evaluate(() => (window as unknown as { saves: number }).saves)).toBe(1);
    });

    it('reports both clicks when the control stays enabled', async () => {
      const session = await open(shell(`<button onclick="window.saves=(window.saves||0)+1">Save</button>`));
      expect(passed(await step(session, 'click Save x2'))).toMatch(/2 landed on the enabled control; x2 was read as 2 clicks \(quote the name if x2 is part of it\)$/);
      expect(await pageNow().evaluate(() => (window as unknown as { saves: number }).saves)).toBe(2);
    });

    it('says when the control is gone after the first click and where the second one landed', async () => {
      const session = await open(
        shell(`<main><p style="height:200px;margin:0" onclick="document.getElementById('picker').click()">Behind the dialog</p><input id="picker" type="file" hidden></main><div role="dialog" aria-label="Review" style="position:fixed;top:0;left:0"><button onclick="window.saves=(window.saves||0)+1;this.closest('[role=dialog]').remove()">Save</button></div>`),
      );
      expect(passed(await step(session, 'click Save x2'))).toMatch(/1 landed on the enabled control, 1 did not \(1 landed on <p> "Behind the dialog" instead; the control was gone straight after\)/);
      expect(await pageNow().evaluate(() => (window as unknown as { saves: number }).saves)).toBe(1);
    });

    it('fails when no click lands', async () => {
      const session = await open(shell(`<button disabled>Save</button>`));
      expect(failed(await step(session, 'click Save x2'))).toMatch(/0 landed on the enabled control, 2 did not/);
    });
  });

  describe('date and time fields', () => {
    const FIELDS = appShell(`<h1>Review transactions</h1><label>Date for HARBORVIEW GROCER <input type="date" value="2026-11-03"></label>
      <input type="time" aria-label="Time paid" value="09:30"><input type="month" aria-label="Statement month" value="2026-10"><input type="week" aria-label="Statement week" value="2026-W45"><input type="datetime-local" aria-label="Paid at" value="2026-10-05T09:30">
      <section aria-label="Statement notes"><p>Paid on time this month.</p></section>`);
    const POINTER = (label: string, value: string) => `holds "${value}" as its value, which the browser draws in its own form, so text steps leave it out; check it with expect-value "${label}" "${value}".`;

    it('leaves their values out of the text search, says so when the wanted text is such a value, and points at expect-value, which still passes', async () => {
      const session = await open(FIELDS);
      const problem = failed(await step(session, 'expect-text "2026-11-03"'));
      expect(problem).toMatch(/^"2026-11-03" is not shown in the page outside the sidebar after 1 s \(at [^)]*\)\. /);
      expect(problem).toContain(`The date or time field "Date for HARBORVIEW GROCER" ${POINTER('Date for HARBORVIEW GROCER', '2026-11-03')}`);
      expect(failed(await step(session, 'expect-text "09:30"'))).toContain(`The date or time field "Time paid" ${POINTER('Time paid', '09:30')}`);
      expect(failed(await step(session, 'expect-text "2026-10"'))).toContain(`The date or time field "Statement month" ${POINTER('Statement month', '2026-10')}`);
      expect(failed(await step(session, 'expect-text "2026-W45"'))).toContain(`The date or time field "Statement week" ${POINTER('Statement week', '2026-W45')}`);
      expect(failed(await step(session, 'expect-text "2026-10-05T09:30"'))).toContain(`The date or time field "Paid at" ${POINTER('Paid at', '2026-10-05T09:30')}`);
      expect(passed(await step(session, 'expect-value "Date for HARBORVIEW GROCER" "2026-11-03"'))).toMatch(/holds "2026-11-03"/);
    });

    it('does not let expect-no-text pass while such a field holds the text in its value, since the form the browser draws can hold the same letters', async () => {
      const session = await open(FIELDS);
      const notSure = (text: string) =>
        `The driver cannot say "${text}" is gone from the whole page: the date or time field "Date for HARBORVIEW GROCER" holds "2026-11-03" as its value, and the browser draws that value in its own form, which the driver does not read, so a person may see these letters there.`;
      const whole = await step(session, 'expect-no-text "2026-11-03"');
      expect(failed(whole)).toBe(notSure('2026-11-03'));
      expect(whole.ok ? '' : whole.next).toBe('Check the field with expect-value "Date for HARBORVIEW GROCER" "2026-11-03", or point at a region that leaves the field out.');
      expect(failed(await step(session, 'expect-no-text "2026"'))).toBe(notSure('2026'));
      expect(failed(await step(session, 'expect-no-text "w45"'))).toMatch(/^The driver cannot say "w45" is gone from the whole page: the date or time field "Statement week" holds "2026-W45" as its value, /);
      expect(passed(await step(session, 'expect-no-text "11/03/2026"'))).toBe('"11/03/2026" is not shown in the whole page');
      expect(passed(await step(session, 'expect-no-text "2026" in "Statement notes"'))).toBe('"2026" is not shown in section "Statement notes"');
    });

    it('counts such a field for expect-no-text even where a person cannot see it, unless display none or visibility hidden keeps it from being drawn, as Limits says', async () => {
      const session = await open(
        appShell(
          '<h1>Review transactions</h1><label>Paid on <input type="date" value="2026-11-03" style="opacity:0"></label><label>Due on <input type="date" value="2027-01-05" style="display:none"></label><label>Closed on <input type="date" value="2028-02-07" style="visibility:hidden"></label>',
        ),
      );
      expect(failed(await step(session, 'expect-no-text "2026"'))).toMatch(/^The driver cannot say "2026" is gone from the whole page: the date or time field "Paid on" holds "2026-11-03" as its value, /);
      expect(passed(await step(session, 'expect-no-text "2027"'))).toBe('"2027" is not shown in the whole page');
      expect(passed(await step(session, 'expect-no-text "2028"'))).toBe('"2028" is not shown in the whole page');
    });
  });

  describe('state checks', () => {
    const form = shell(`
      <label><input type="checkbox" checked> Flip signs</label>
      <input type="checkbox" aria-label="Include LAKESIDE BOOKS">
      <button role="switch" aria-checked="true">Dark mode</button>
      <label>Amount <input value="12000"></label>
      <label>Note <input value=""></label>
      <label>Category <select><option value="h">Home</option><option value="g" selected>Groceries</option></select></label>
      <button disabled>Commit (0 rows)</button>
      <button>Save</button>
      <button aria-disabled="true">Archive</button>`);

    it('expect-checked and expect-unchecked pass on the right state and fail on the other', async () => {
      const session = await open(form);
      expect(passed(await step(session, 'expect-checked Flip signs'))).toMatch(/checkbox "Flip signs" is checked/);
      expect(passed(await step(session, 'expect-unchecked "Include LAKESIDE BOOKS"'))).toMatch(/is unchecked/);
      expect(passed(await step(session, 'expect-checked "Dark mode"'))).toMatch(/switch "Dark mode" is checked/);
      expect(failed(await step(session, 'expect-unchecked Flip signs'))).toMatch(/is checked, not unchecked/);
      expect(failed(await step(session, 'expect-checked "Include LAKESIDE BOOKS"'))).toMatch(/is unchecked, not checked/);
    });

    it('expect-value compares what the field holds, or the option a choice box shows', async () => {
      const session = await open(form);
      expect(passed(await step(session, 'expect-value Amount 12000'))).toMatch(/"Amount" holds "12000"/);
      expect(failed(await step(session, 'expect-value Amount 1200'))).toMatch(/holds "12000", not "1200"/);
      expect(passed(await step(session, 'expect-value Category Groceries'))).toMatch(/holds "Groceries" \(option value "g"\)/);
      expect(failed(await step(session, 'expect-value Category Home'))).toMatch(/holds "Groceries" \(option value "g"\), not "Home"/);
    });

    it('expect-empty passes an empty field and fails a full one', async () => {
      const session = await open(form);
      expect(passed(await step(session, 'expect-empty Note'))).toMatch(/"Note" is empty/);
      expect(failed(await step(session, 'expect-empty Amount'))).toMatch(/holds "12000", not nothing/);
    });

    it('never calls a number box empty, or a value matched, while it shows text that is not a number', async () => {
      const session = await open(shell(`<label>Balance <input type="number"></label>`));
      passed(await step(session, 'type Balance -'));
      expect(failed(await step(session, 'expect-empty Balance'))).toMatch(/is not empty: it shows something that is not a number/);
      expect(failed(await step(session, 'expect-value Balance ""'))).toMatch(/shows something that is not a number/);
    });

    it('expect-disabled and expect-enabled read native and aria-disabled controls', async () => {
      const session = await open(form);
      expect(passed(await step(session, 'expect-disabled Commit (0 rows)'))).toMatch(/is marked disabled/);
      expect(passed(await step(session, 'expect-disabled Archive'))).toMatch(/is marked disabled/);
      expect(passed(await step(session, 'expect-enabled Save'))).toMatch(/button "Save" is enabled/);
      expect(failed(await step(session, 'expect-enabled Commit (0 rows)'))).toMatch(/is marked disabled, not enabled/);
      expect(failed(await step(session, 'expect-disabled Save'))).toMatch(/is not marked disabled/);
    });
  });

  describe('regions', () => {
    const monthly = shell(`<main>
      <h1>Monthly check-in</h1>
      <section>
        <div style="border:1px solid #ccc"><div>Update cash &amp; manual balances</div><p>Entered by hand.</p></div>
        <div style="border:1px solid #ccc"><div>Partner Savings</div><div>What's the balance as of today?</div><input aria-label="balance for Partner Savings"><button aria-label="Save Partner Savings balance">Save</button></div>
        <div style="border:1px solid #ccc"><div>Joint Checking</div><div>What's the balance as of today?</div><input aria-label="balance for Joint Checking"><button aria-label="Save Joint Checking balance">Save</button><div role="alert">Enter a number</div></div>
      </section>
      <section>
        <div style="border:1px solid #ccc"><div>Confirm last month's values</div></div>
        <div style="border:1px solid #ccc"><div>$277,500.00</div><div>Taxable Brokerage · as of Nov 30, 2026</div><button>Confirm</button></div>
      </section>
      <table><tbody>
        <tr><td>11/03</td><td>HARBORVIEW GROCER</td><td>45.67</td><td><button>Edit</button></td></tr>
        <tr><td>11/12</td><td>LAKESIDE BOOKS</td><td>18.25</td><td><button>Edit</button></td></tr>
      </tbody></table>
      <ul><li>Sample Home <button>Save</button></li><li>Partner Car <button>Save</button></li></ul>
      <div style="border:1px solid"><div>Duplicate</div></div><div style="border:1px solid"><div>Duplicate</div></div>
    </main>`);

    it('checks text inside one card, and fails the same text in the card next to it', async () => {
      const session = await open(monthly);
      expect(passed(await step(session, 'expect-text "Enter a number" in "Joint Checking"'))).toMatch(/found "Enter a number" in card "Joint Checking"/);
      expect(passed(await step(session, 'expect-text "Enter a number"'))).toMatch(/found/);
      expect(failed(await step(session, 'expect-text "Enter a number" in "Partner Savings"'))).toMatch(/"Enter a number" is not shown in card "Partner Savings"/);
      expect(passed(await step(session, 'expect-no-text "Enter a number" in "Partner Savings"'))).toMatch(/is not shown in card "Partner Savings"/);
    });

    it('resolves a section by its header and not the header box alone', async () => {
      const session = await open(monthly);
      expect(passed(await step(session, 'expect-text "Joint Checking" in "Update cash & manual balances"'))).toMatch(/in section "Update cash & manual balances"/);
      expect(failed(await step(session, 'expect-text "Taxable Brokerage" in "Update cash & manual balances"'))).toMatch(/not shown in section/);
    });

    it('finds a card by a later line, a table row by a cell and a list item by its text, and says what it resolved', async () => {
      const session = await open(monthly);
      const later = await step(session, 'expect-text Confirm in "Taxable Brokerage"');
      expect(passed(later)).toMatch(/in card "\$277,500\.00"/);
      expect(passed(later)).not.toMatch(/matched on its/);
      expect(later.warnings).toEqual(['the region "Taxable Brokerage" was found by the 2nd line of card "$277,500.00" ("Taxable Brokerage · as of Nov 30, 2026"), not by its first line; the step used that card. If you meant another box, name it by its own first line.']);
      const row = await step(session, 'click Edit in "LAKESIDE BOOKS"');
      expect(passed(row)).toMatch(/clicked button "Edit" in row "11\/12"/);
      expect(row.warnings?.[0]).toMatch(/^the region "LAKESIDE BOOKS" was found by the 2nd line of row "11\/12" \("LAKESIDE BOOKS"\)/);
      expect(passed(await step(session, 'click Save in "Sample Home"'))).toMatch(/clicked button "Save" in list item "Sample Home Save" \(the region name is a start match\)/);
      expect(passed(await step(session, 'click Save in "Partner Savings"'))).toMatch(/clicked button "Save Partner Savings balance" in card "Partner Savings" \(start match\)/);
    });

    it('counts a box drawn with a ring as a card, so an outer card does not stand in for it by a later line', async () => {
      const session = await open(
        shell(`<main><div style="border:1px solid #ccc;padding:8px">
          <div>Accounts</div>
          <div style="box-shadow:0 0 0 1px #ddd;padding:4px;margin:4px">Partner Savings<br>Enter a number</div>
          <div style="box-shadow:rgba(0,0,0,0) 0 0 0 0, #ddd 0 0 0 1px, rgba(0,0,0,.05) 0 1px 2px 0;padding:4px;margin:4px">Joint Checking<br>Saved</div>
        </div></main>`),
      );
      expect(failed(await step(session, 'expect-text Saved in "Partner Savings"'))).toMatch(/"Saved" is not shown in card "Partner Savings"/);
      const ringed = await step(session, 'expect-text Saved in "Joint Checking"');
      expect(passed(ringed)).toMatch(/in card "Joint Checking"/);
      expect(ringed.warnings).toBeUndefined();
    });

    it('names a table row by what its input boxes hold', async () => {
      const session = await open(
        shell(`<div role="dialog" aria-modal="true" aria-label="Review transactions"><table><tr><td><input type="checkbox" aria-label="Include LAKESIDE BOOKS" checked></td><td><input aria-label="Date" value="2026-11-12"></td><td><input aria-label="Merchant" value="LAKESIDE BOOKS"></td><td><select aria-label="Category"><option>Home</option><option selected>Books</option></select></td></tr></table></div>`),
      );
      expect(passed(await step(session, 'expect-checked "Include LAKESIDE BOOKS" in "LAKESIDE BOOKS"'))).toMatch(/in row "2026-11-12"/);
      expect(failed(await step(session, 'expect-text Home in "LAKESIDE BOOKS"'))).toMatch(/is not shown in row/);
    });

    it('names a section only by its own name or first line, so a row inside it does not stand in for it', async () => {
      const session = await open(
        shell(`<main><section><h2>Accounts</h2>
          <div class="row"><div>Joint Checking</div><div>$1,200.00</div></div>
          <div class="row"><div>Partner Savings</div><div>$5,000.00</div><div role="alert">Enter a number</div></div>
         </section></main>`),
      );
      expect(failed(await step(session, 'expect-text "$5,000.00" in "Joint Checking"'))).toMatch(/No card, row, list item, section or dialog is named "Joint Checking"/);
      expect(passed(await step(session, 'expect-text "$5,000.00" in "Accounts"'))).toMatch(/in section "Accounts"/);
    });

    it('fails and lists the candidates when no region or several regions match', async () => {
      const session = await open(monthly);
      expect(failed(await step(session, 'expect-text Save in "Nowhere"'))).toMatch(/No card, row, list item, section or dialog is named "Nowhere"/);
      expect(failed(await step(session, 'expect-text Save in "Savings"'))).toMatch(/Regions with a similar name: section "Update cash & manual balances", card "Partner Savings"/);
      expect(failed(await step(session, 'expect-text Duplicate in "Duplicate"'))).toMatch(/Several regions match "Duplicate": card "Duplicate"; card "Duplicate"/);
    });

    it('names the nearest card, row or list item for each candidate when names clash', async () => {
      const session = await open(monthly);
      const problem = failed(await step(session, 'click Save'));
      expect(problem).toMatch(/#1 button "Save" in list item "Sample Home Save"; #2 button "Save" in list item "Partner Car Save"/);
    });

    it('matches text that crosses elements on one printed snapshot line, and not text split across two', async () => {
      const session = await open(monthly);
      expect(passed(await step(session, `expect-text "Partner Savings What's the balance as of today?"`))).toMatch(/on the printed line/);
      expect(failed(await step(session, `expect-text "today? Joint Checking"`))).toMatch(/is not shown/);
    });

    it('prints a snapshot of one region only', async () => {
      const session = await open(monthly);
      const outcome = await step(session, 'snapshot in "Joint Checking"', 7);
      const result = passed(outcome);
      expect(result).toMatch(/^card "Joint Checking" at /);
      expect(result).toContain('Enter a number');
      expect(result).not.toContain('Partner Savings');
      expect(readFileSync(path.join(out, '07-snapshot.txt'), 'utf8')).toContain('Enter a number');
    });

    it('never calls text gone when the region itself was drawn again', async () => {
      const session = await open(
        shell(
          `<main><div id="holder"></div></main><script>const draw=()=>{document.getElementById('holder').innerHTML='<div style="border:1px solid"><div>Joint Checking</div><div role="alert">Enter a number</div></div>'};draw();setInterval(draw,25);</script>`,
        ),
      );
      expect(failed(await step(session, 'expect-no-text "Enter a number" in "Joint Checking"'))).toMatch(/is still shown in card "Joint Checking"|cannot say "Enter a number" is gone/);
    });

    it('says a region went away, not that it is blank, when the page takes it out after the driver found it and before it looks inside', async () => {
      const session = await open(
        shell(
          `<main><div id="holder"><div style="border:1px solid"><div>Joint Checking</div><div role="alert">Enter a number</div></div></div></main><script>const make=document.createElement.bind(document);document.createElement=(tag,...rest)=>{const made=make(tag,...rest);const holder=document.getElementById('holder');const card=holder.firstElementChild;if(String(tag).toLowerCase()==='canvas'&&window.awayOnLook&&card!==null){card.remove();setTimeout(()=>holder.append(card),0)}return made};</script>`,
        ),
      );
      await pageNow().evaluate(() => {
        (window as unknown as { awayOnLook: boolean }).awayOnLook = true;
      });
      expect(failed(await step(session, 'expect-no-text "Enter a number" in "Joint Checking"'))).toBe(
        'The driver cannot say "Enter a number" is gone in card "Joint Checking": card "Joint Checking" went away as the driver looked in it, for 1 s.',
      );
      expect(failed(await step(session, 'expect-text "Enter a number" in "Joint Checking"'))).toMatch(
        /^"Enter a number" is not shown in card "Joint Checking" after 1 s \(at [^)]*\)\. The driver could not look: card "Joint Checking" went away as the driver looked in it\.$/,
      );
      await pageNow().evaluate(() => {
        (window as unknown as { awayOnLook: boolean }).awayOnLook = false;
      });
      expect(failed(await step(session, 'expect-no-text "Enter a number" in "Joint Checking"'))).toMatch(/^"Enter a number" is still shown in card "Joint Checking"/);
    });

    it('searches only an open modal dialog for regions', async () => {
      const session = await open(
        shell(`<main><div style="border:1px solid"><div>Behind card</div><button>Go</button></div></main><div role="dialog" aria-modal="true" aria-label="Review transactions"><table><tr><td>11/12</td><td>LAKESIDE BOOKS</td><td><input type="checkbox" aria-label="Include LAKESIDE BOOKS" checked></td></tr></table></div>`),
      );
      expect(passed(await step(session, 'expect-checked "Include LAKESIDE BOOKS" in "LAKESIDE BOOKS"'))).toMatch(/in row "11\/12"/);
      expect(passed(await step(session, 'expect-text "LAKESIDE" in "Review transactions"'))).toMatch(/in dialog "Review transactions"/);
      expect(failed(await step(session, 'expect-text Go in "Behind card"'))).toMatch(/No card, row, list item, section or dialog is named "Behind card"/);
    });
  });

  describe('type and clear', () => {
    it('types after what the field holds, key by key', async () => {
      const session = await open(shell(`<label>Amount <input type="number" value="1"></label><label>Note <input value="Hello"></label>`));
      expect(passed(await step(session, 'type Amount 2000'))).toMatch(/typed "2000" into spinbutton "Amount"[\s\S]*it held "1" and now holds "12000"/);
      expect(passed(await step(session, 'type Note " there"'))).toMatch(/now holds "Hello there"/);
    });

    it('clears a field with real keys, and fails when the field fills itself again', async () => {
      const session = await open(
        shell(`<label>Amount <input type="number" value="5"></label><label>Sticky <input value="7" oninput="if(this.value==='')this.value='0'"></label>`),
      );
      expect(passed(await step(session, 'clear Amount'))).toMatch(/emptied spinbutton "Amount"[\s\S]*it held "5"/);
      expect(await pageNow().getByLabel('Amount').inputValue()).toBe('');
      expect(failed(await step(session, 'clear Sticky'))).toMatch(/left it holding "0"/);
    });

    it('refuses to type into a checkbox and names the right step', async () => {
      const session = await open(shell(`<label><input type="checkbox"> Agree</label>`));
      const outcome = await step(session, 'type Agree yes');
      expect(failed(outcome)).toMatch(/checkbox or radio button/);
      expect(!outcome.ok && outcome.next).toMatch(/click "Agree"/);
    });
  });

  describe('typing into fields a person cannot edit', () => {
    const fields = shell(`<main><label>Note <input value="hello"></label>
       <label>Amount <input value="5" disabled></label>
       <label>Locked <input value="" disabled></label>
       <label>Fixed <input value="7" readonly></label></main>`);

    it('refuses to type into or clear a disabled or read-only field, and leaves the focused field alone', async () => {
      const session = await open(fields);
      passed(await step(session, 'type Note !'));
      expect(failed(await step(session, 'type Amount 9'))).toMatch(/textbox "Amount" is disabled, so it cannot be typed into/);
      expect(failed(await step(session, 'clear Locked'))).toMatch(/textbox "Locked" is disabled, so it cannot be cleared/);
      expect(failed(await step(session, 'type Fixed 1'))).toMatch(/textbox "Fixed" is read-only, so it cannot be typed into/);
      expect(await pageNow().getByLabel('Note').inputValue()).toBe('hello!');
    });

    it('names the problem in plain words when fill meets a disabled or read-only field', async () => {
      const session = await open(fields);
      const disabled = await step(session, 'fill Amount 9');
      expect(failed(disabled)).toMatch(/textbox "Amount" is disabled, so it cannot be filled/);
      expect(!disabled.ok && disabled.next).toMatch(/expect-disabled "Amount"/);
      expect(failed(await step(session, 'fill Fixed 9'))).toMatch(/textbox "Fixed" is read-only, so it cannot be filled/);
    });

    it('fails type when the field takes none of the keys, and fill when the field holds something else', async () => {
      const session = await open(shell(`<main><label>Digits <input oninput="this.value=this.value.replace(/\\D/g,'')"></label><label>Capped <input maxlength="3"></label></main>`));
      expect(failed(await step(session, 'fill Digits abc'))).toMatch(/Filled textbox "Digits" with "abc", but the field changed the text to ""/);
      expect(failed(await step(session, 'fill Capped 123456'))).toMatch(/changed the text to "123"/);
      passed(await step(session, 'fill Capped 123'));
      expect(failed(await step(session, 'type Capped 99'))).toMatch(/it still holds "123": the field did not take the keys/);
    });

    it('refuses to type when the field does not take the focus', async () => {
      const session = await open(shell(`<main><label>Note <input value="a"></label><label>Grabby <input value="b" onfocus="document.getElementById('other').focus()"></label><input id="other" aria-label="Other"></main>`));
      expect(failed(await step(session, 'type Grabby x'))).toMatch(/textbox "Grabby" did not take the focus \(focus is on field "Other"\)/);
      expect(await pageNow().getByLabel('Other').inputValue()).toBe('');
    });
  });

  describe('naming the control a step used', () => {
    const form = shell(`<main><label>Minimum Amount Due <input value="12000"></label>
       <label>Old note text <input value=""></label>
       <label>Category for row 2 <select><option>Home</option><option selected>Groceries</option></select></label>
       <label><input type="checkbox" checked> Include in totals (legacy)</label>
       <button disabled>Save and close</button></main>`);

    it('says when an action matched part of a label, naming the control it changed', async () => {
      const session = await open(form);
      expect(passed(await step(session, 'fill note hello'))).toMatch(/^textbox "Old note text" \(partial match for "note"\) holds "hello"/);
      expect(passed(await step(session, 'type Amount 1'))).toMatch(/typed "1" into textbox "Minimum Amount Due" \(partial match for "Amount"\)/);
      expect(passed(await step(session, 'select Category Home'))).toMatch(/chose "Home" in combobox "Category for row 2" \(start match for "Category"\)/);
    });

    it('refuses part of a name in expect- steps and lists the names that hold it', async () => {
      const session = await open(form);
      expect(failed(await step(session, 'expect-value Amount 12000'))).toMatch(/Nothing with a value is named exactly "Amount"[\s\S]*Names that hold it: textbox "Minimum Amount Due"/);
      expect(failed(await step(session, 'expect-empty note'))).toMatch(/named exactly "note"[\s\S]*textbox "Old note text"/);
      expect(failed(await step(session, 'expect-checked Include'))).toMatch(/named exactly "Include"/);
      expect(failed(await step(session, 'expect-disabled Save'))).toMatch(/named exactly "Save"[\s\S]*button "Save and close"/);
      expect(passed(await step(session, 'expect-value "minimum amount due" 12000'))).toMatch(/textbox "Minimum Amount Due" \(any case match for "minimum amount due"\) holds "12000"/);
    });

    it('says a choice box with an empty value is empty only while showing what it shows', async () => {
      const session = await open(shell(`<main><label>Category <select><option value="">— uncategorized —</option><option>Home</option></select></label><div role="combobox" aria-label="Owner" tabindex="0">Avery</div></main>`));
      expect(passed(await step(session, 'expect-empty Category'))).toMatch(/combobox "Category" has an empty value in the main area: it shows "— uncategorized —" \(empty value\)/);
      expect(failed(await step(session, 'expect-empty Owner'))).toMatch(/combobox "Owner" in the main area is not a text field or a native choice box/);
    });
  });

  describe('expect-enabled means a person can use it', () => {
    it('fails on a box that is not a control, one inside an inert part, one that takes no pointer events, and one that is covered', async () => {
      const session = await open(
        shell(`<main><div aria-label="Totals panel">Totals here</div><div inert><button>Archive</button></div>
         <button style="pointer-events:none">Ghost</button>
         <div style="position:relative"><button>Covered</button><div style="position:absolute;inset:0;background:#fff"></div></div>
         <button>Fine</button></main>`),
      );
      expect(failed(await step(session, 'expect-enabled "Totals panel"'))).toMatch(/is not a control, so it has no enabled or disabled state/);
      expect(failed(await step(session, 'expect-enabled Ghost'))).toMatch(/a person cannot use it: it takes no pointer events/);
      expect(failed(await step(session, 'expect-enabled Covered'))).toMatch(/a person cannot use it: it is covered by <div>/);
      expect(passed(await step(session, 'expect-enabled Fine'))).toMatch(/button "Fine" is enabled in the main area: not marked disabled, not inert, it takes pointer events and nothing covers it/);
      const inert = await step(session, 'expect-enabled Archive');
      expect(failed(inert)).toMatch(/Nothing you can use is named exactly "Archive"|inside an inert part of the page/);
    });

    it('fails expect-checked on a control that has no checked state', async () => {
      const session = await open(shell(`<main><div role="switch" aria-label="Sync" tabindex="0">Sync</div></main>`));
      expect(failed(await step(session, 'expect-checked Sync'))).toMatch(/switch "Sync" in the main area cannot be ticked or unticked: it has no checked state/);
    });
  });

  describe('drop hands files only to the input the step names', () => {
    const csv = () => {
      const file = path.join(out, 'x.csv');
      writeFileSync(file, 'a,b\n');
      return file;
    };

    it('refuses an unrelated input elsewhere and lists the inputs there are', async () => {
      const file = csv();
      const session = await open(
        shell(`<main><button>Export CSV</button><section><h2>Restore</h2><input type="file" id="r" aria-label="Restore from a file" onchange="window.got='restore:'+this.files[0].name"></section></main>`),
      );
      expect(failed(await step(session, `drop "Export CSV" ${file}`))).toMatch(/button "Export CSV" holds no file input and opened no file picker/);
      expect(failed(await step(session, `drop "No such thing" ${file}`))).toMatch(/Nothing that takes files is named "No such thing"[\s\S]*The file inputs here: file input "Restore from a file"/);
      expect(await pageNow().evaluate(() => (window as unknown as { got?: string }).got)).toBeUndefined();
    });

    it('names the input it used inside the drop area', async () => {
      const file = csv();
      const session = await open(
        shell(`<main><div role="button" aria-label="Import transactions: drop PDFs or CSVs here, or browse"><p>Drop here</p><input type="file" aria-label="Transactions PDF or CSV" style="display:none"></div></main>`),
      );
      expect(passed(await step(session, `drop "Import transactions" ${file}`))).toMatch(
        /handed x\.csv to the file input "Transactions PDF or CSV" inside button "Import transactions: drop PDFs or CSVs here, or browse" \(start match for "Import transactions"\)/,
      );
    });

    it('refuses a drag bigger than drag-and-drop can carry', async () => {
      const file = csv();
      const session = await open(shell(`<div role="button" aria-label="Drop area" ondragover="event.preventDefault()" ondrop="event.preventDefault()">Drop</div>`), VIEWPORT, { maxDropBytes: 2 });
      expect(failed(await step(session, `drop --drag "Drop area" ${file}`))).toMatch(/The files add up to 0 KB, more than the 0 KB drag-and-drop can carry/);
    });
  });

  describe('clicks the driver cannot be sure of', () => {
    it('fails two fast clicks on a covered button before sending them', async () => {
      const session = await open(shell(`<div style="position:relative"><button onclick="window.saves=(window.saves||0)+1">Save</button><div style="position:absolute;inset:0;background:#fff"></div></div>`));
      expect(failed(await step(session, 'click Save x2'))).toMatch(/button "Save" is covered by <div>, so a click would not reach it/);
      expect(await pageNow().evaluate(() => (window as unknown as { saves?: number }).saves)).toBeUndefined();
    });

    it('says in plain words when a click stays covered', async () => {
      const session = await open(shell(`<div style="position:relative"><button>Save</button><div style="position:absolute;inset:0;background:#fff"></div></div>`));
      expect(failed(await step(session, 'click Save'))).toMatch(/button "Save" stayed covered by <div> for 2 s, so a click would not reach it/);
    });

    it('says when #n was read as a count', async () => {
      const session = await open(shell(`<button>Plan</button><button>Plan</button>`));
      expect(passed(await step(session, 'click Plan #2'))).toMatch(/\(#2 read as the 2nd match in page order; quote the name if #2 is part of it\)/);
    });
  });

  describe('plain words for problems outside the page', () => {
    it('says the dev server went away when the connection is refused', async () => {
      const port = await new Promise<number>((resolve) => {
        const server = createServer();
        server.listen(0, '127.0.0.1', () => {
          const address = server.address();
          const free = typeof address === 'object' && address !== null ? address.port : 0;
          server.close(() => resolve(free));
        });
      });
      const session = await open(shell('<main>Hi</main>'), VIEWPORT, { baseUrl: `http://localhost:${port}/` });
      const outcome = await step(session, 'open spending');
      expect(failed(outcome)).toMatch(new RegExp(`The dev server at http://localhost:${port}/ refused the connection: it went away during the run`));
    });

    it('refuses a screenshot path outside the evidence folder even when the step skips the parser', async () => {
      const session = await open(shell('<main>Hi</main>'));
      const outcome = await session.run({ kind: 'screenshot', file: '../escape.png', full: false }, 1, out);
      expect(failed(outcome)).toMatch(/Screenshots are saved in the evidence folder, and \.\.\/escape\.png points outside it/);
      expect(existsSync(path.join(out, '..', 'escape.png'))).toBe(false);
    });
  });

  describe('expect-url and theme', () => {
    it('fails expect-url on another address', async () => {
      const session = await open(shell('<main>Hi</main>'));
      expect(failed(await step(session, 'expect-url /monthly'))).toMatch(/The address is .*, not \/monthly/);
    });

    it('fails theme when the app keeps its own theme, and passes when it follows the system', async () => {
      const fixed = await open(shell('<main>Fixed</main>'));
      expect(failed(await step(fixed, 'theme dark'))).toMatch(/the app stayed light: its own theme setting is not System/);
      await context?.close();
      const follows = await open(shell(`<main>Follows</main><script>const m=matchMedia('(prefers-color-scheme: dark)');const f=()=>document.documentElement.classList.toggle('dark',m.matches);m.addEventListener('change',f);f();</script>`));
      expect(passed(await step(follows, 'theme dark'))).toMatch(/the app follows the dark color scheme/);
    });
  });


  describe('save marks: a db read never takes a copy from before a save', () => {
    it('refuses a copy while writes every 200 ms or 100 ms keep re-arming the save, and reads the latest once they stop', async () => {
      await shimSession();
      await emu('write');
      const first = await readSavedDatabase(pageNow(), 2_000);
      expect(first.ok && first.bytes[0]).toBe(1);
      for (const [every, forMs] of [
        [200, 3_000],
        [100, 1_500],
      ]) {
        await emu('burst', every, forMs);
        await pageNow().waitForTimeout(150);
        const during = await readSavedDatabase(pageNow(), 600);
        expect(during.ok, `writes every ${every} ms`).toBe(false);
        if (!during.ok) expect(during.reason).toMatch(/writes? that have not reached its saved copy/);
        const after = await readSavedDatabase(pageNow(), forMs + 2_000);
        expect(after.ok && after.bytes[0]).toBe(await emu<number>('memory'));
      }
    });

    it('reads a copy that matches memory at that moment when writes come slower than the save delay', async () => {
      await shimSession();
      await emu('burst', 300, 2_000);
      await pageNow().waitForTimeout(150);
      const read = await readSavedDatabase(pageNow(), 2_500);
      expect(read.ok).toBe(true);
      if (read.ok) expect(read.bytes[0]).toBe(read.marks.record.writes);
    });
  });



  describe('database expectations', () => {
    const accounts = (rows: string) => `CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT, total_value REAL, note TEXT); INSERT INTO accounts (name, total_value, note) VALUES ${rows};`;

    it('checks one value, a row count and the rows an earlier db step saved, and fails each when the saved copy differs', async () => {
      const session = await shimSession();
      await emu('store', ...(await sqliteBytes(accounts("('Joint Checking', 5200, NULL), ('Partner Savings', 12000, 'MANUAL')"))));
      expect(passed(await step(session, 'db as before SELECT name, total_value FROM accounts ORDER BY id', 1))).toMatch(/^2 rows as before, saved .*db-before\.json/);
      expect(existsSync(path.join(out, 'db-before.json'))).toBe(true);
      expect(passed(await step(session, "expect-db 12000 SELECT total_value FROM accounts WHERE name = 'Partner Savings'", 2))).toMatch(/the SELECT gave 12000, read once every write the app made \(1 this page\) had reached its saved copy/);
      expect(passed(await step(session, "expect-db MANUAL SELECT note FROM accounts WHERE name = 'Partner Savings'", 3))).toMatch(/gave "MANUAL"/);
      expect(passed(await step(session, "expect-db null SELECT note FROM accounts WHERE name = 'Joint Checking'", 4))).toMatch(/gave null/);
      expect(failed(await step(session, "expect-db 12000 SELECT total_value FROM accounts WHERE name = 'Joint Checking'", 5))).toMatch(/The SELECT gave 5200, not 12000, after 1 s/);
      expect(failed(await step(session, 'expect-db 2 SELECT name, total_value FROM accounts', 6))).toMatch(/gave 2 rows, not one[\s\S]*exactly one row with one column/);
      expect(passed(await step(session, 'expect-rows 2 SELECT * FROM accounts', 7))).toMatch(/the SELECT gave 2 rows/);
      expect(passed(await step(session, 'expect-rows 0 SELECT * FROM accounts WHERE total_value = 0', 8))).toMatch(/the SELECT gave 0 rows/);
      expect(passed(await step(session, 'expect-same-rows before', 9))).toMatch(/the 2 rows are the rows step 1 \(before\) saved, from the same SELECT/);
      await emu('store', ...(await sqliteBytes(accounts("('Joint Checking', 5200, NULL), ('Partner Savings', 0, 'MANUAL')"))));
      const changed = await step(session, 'expect-same-rows before', 10);
      expect(failed(changed)).toMatch(/The rows are not the rows step 1 \(before\) saved, after 1 s: 2 rows now, 2 then/);
      expect(!changed.ok && changed.details).toEqual(['new: {"name":"Partner Savings","total_value":0}', 'gone: {"name":"Partner Savings","total_value":12000}']);
      expect(failed(await step(session, 'expect-rows 3 SELECT * FROM accounts', 11))).toMatch(/The SELECT gave 2 rows, not 3/);
      expect(failed(await step(session, 'expect-same-rows 4', 12))).toMatch(/Step 4 saved no rows in this run/);
    });
  });

  describe('delay-writes holds a save in flight', () => {
    const saves = `<main><button id="unguarded">Save unguarded</button> <button id="guarded">Save guarded</button><p id="rows">0 rows</p></main>
      <script>
        const show = () => { document.getElementById('rows').textContent = emu.memory() + ' rows'; };
        document.getElementById('unguarded').onclick = async () => { await emu.heldWrite(); show(); };
        document.getElementById('guarded').onclick = async (event) => { const button = event.currentTarget; button.disabled = true; await emu.heldWrite(); show(); button.disabled = false; };
      </script>`;

    it('lets the second click land while the first save is still in flight, so a missing guard saves twice and a guard refuses it', async () => {
      const session = await shimSession(saves);
      expect(passed(await step(session, 'delay-writes 800'))).toMatch(/every database write and stubbed file write now waits 800 ms before it runs/);
      expect(passed(await step(session, 'click "Save unguarded" x2'))).toMatch(/2 landed on the enabled control/);
      const twice = await readSavedDatabase(pageNow(), 5_000);
      expect(twice.ok && twice.bytes[0]).toBe(2);
      expect(passed(await step(session, 'click "Save guarded" x2'))).toMatch(/1 landed on the enabled control, 1 did not \((1 found it disabled|it was disabled straight after the first)\)/);
      const once = await readSavedDatabase(pageNow(), 5_000);
      expect(once.ok && once.bytes[0]).toBe(3);
      expect(passed(await step(session, 'delay-writes 0'))).toMatch(/run at once again/);
    });

    it('makes a db read wait while a write is held, and says so when the wait runs out', async () => {
      const session = await shimSession(saves);
      await step(session, 'delay-writes 1500');
      await pageNow().evaluate(() => {
        void (window as unknown as { emu: { heldWrite(): Promise<void> } }).emu.heldWrite();
      });
      const early = await readSavedDatabase(pageNow(), 300);
      expect(!early.ok && early.reason).toMatch(/1 write was still held by delay-writes/);
      const late = await readSavedDatabase(pageNow(), 3_000);
      expect(late.ok && late.bytes[0]).toBe(1);
    });

    it('refuses on a page without the driver save marks, since nothing would be held', async () => {
      const session = await open(shell('<main>Plain page</main>'));
      expect(failed(await step(session, 'delay-writes 500'))).toMatch(/no save marks from the driver, so writes cannot be held/);
    });
  });


  describe('requests to outside hosts', () => {
    const offline = `<main>Offline page</main><script>
      window.fetched = fetch('http://outside.invalid/prices').then(() => 'reached', () => 'refused');
    </script><img alt="" src="http://elsewhere.invalid/pixel.png">`;

    const routedSession = async (allowNetwork: boolean): Promise<Session> => {
      if (browser === null) throw new Error('no browser');
      context = await browser.newContext({ viewport: VIEWPORT });
      await context.route('http://drive.test/**', (route) => route.fulfill({ contentType: 'text/html', body: shell(offline) }));
      const opened = await context.newPage();
      globalPage(opened);
      const session = Session.attach(opened, { baseUrl: 'http://drive.test/', out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs: 1_000, bootMs: 5_000, allowNetwork });
      await session.guardNetwork(context);
      await opened.goto('http://drive.test/');
      return session;
    };

    it('blocks them by default, counts them by host, and keeps the browser report of a block out of the console', async () => {
      const session = await routedSession(false);
      const opened = pageNow();
      expect(await opened.evaluate(() => (window as unknown as { fetched: Promise<string> }).fetched)).toBe('refused');
      await opened.waitForTimeout(200);
      expect(session.networkSummary()).toEqual({
        mode: 'blocked',
        origin: 'http://drive.test',
        outside: [
          { host: 'elsewhere.invalid', count: 1 },
          { host: 'outside.invalid', count: 1 },
        ],
      });
      expect(session.consoleSummary().lines.join('\n')).not.toMatch(/ERR_BLOCKED_BY_CLIENT/);
    });

    it('lets them through with allowNetwork and still counts them', async () => {
      const session = await routedSession(true);
      const opened = pageNow();
      await opened.evaluate(() => (window as unknown as { fetched: Promise<string> }).fetched);
      expect(session.networkSummary().mode).toBe('allowed');
      expect(session.networkSummary().outside.map((o) => o.host)).toContain('outside.invalid');
    });
  });

  describe('WebSockets to outside hosts', () => {
    interface Listener {
      server: Server;
      port: number;
      upgrades: () => number;
      requests: () => number;
      sockets: Duplex[];
    }

    const listen = (page: (port: number, url: string) => string): Promise<Listener> =>
      new Promise((resolve) => {
        let upgrades = 0;
        let requests = 0;
        const sockets: Duplex[] = [];
        const server = createHttpServer((request, response) => {
          requests += 1;
          const url = request.url ?? '/';
          response.writeHead(200, { 'content-type': url.endsWith('.js') ? 'text/javascript' : 'text/html' });
          response.end(page(port, url));
        });
        let port = 0;
        server.on('upgrade', (request, socket) => {
          upgrades += 1;
          sockets.push(socket);
          const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
          socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
          socket.write(Buffer.concat([Buffer.from([0x81, 5]), Buffer.from('hello')]));
          socket.on('error', () => undefined);
        });
        server.listen(0, '127.0.0.1', () => {
          const address = server.address();
          port = typeof address === 'object' && address !== null ? address.port : 0;
          resolve({ server, port, upgrades: () => upgrades, requests: () => requests, sockets });
        });
      });

    const closeListener = (listener: Listener) =>
      new Promise<void>((resolve) => {
        for (const socket of listener.sockets) socket.destroy();
        listener.server.closeAllConnections();
        listener.server.close(() => resolve());
      });

    const socketPage = (otherPort: number) => (ownPort: number) =>
      shell(`<main>Sockets</main><script>
        const watch = (url) => new Promise((resolve) => {
          const seen = [];
          const socket = new WebSocket(url);
          socket.onopen = () => seen.push('open');
          socket.onmessage = (event) => seen.push('message ' + event.data);
          socket.onclose = () => { seen.push('close'); resolve(seen); };
          setTimeout(() => resolve(seen), 1500);
        });
        window.own = watch('ws://127.0.0.1:${ownPort}/');
        window.other = watch('ws://127.0.0.1:${otherPort}/');
      </script>`);

    const socketRun = async (allowNetwork: boolean) => {
      if (browser === null) throw new Error('no browser');
      const other = await listen(() => shell('<main>Other</main>'));
      const own = await listen(socketPage(other.port));
      try {
        context = await browser.newContext({ viewport: VIEWPORT });
        const opened = await context.newPage();
        globalPage(opened);
        const base = `http://127.0.0.1:${own.port}/`;
        const session = Session.attach(opened, { baseUrl: base, out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs: 1_000, bootMs: 5_000, allowNetwork });
        await session.guardNetwork(context);
        await opened.goto(base);
        const seenOwn = await opened.evaluate(() => (window as unknown as { own: Promise<string[]> }).own);
        const seenOther = await opened.evaluate(() => (window as unknown as { other: Promise<string[]> }).other);
        return { session, seenOwn, seenOther, ownUpgrades: own.upgrades(), otherUpgrades: other.upgrades(), otherHost: `127.0.0.1:${other.port}` };
      } finally {
        await closeListener(own);
        await closeListener(other);
      }
    };

    it('blocks and counts a WebSocket to another origin by default, while the socket to the dev server itself keeps working', async () => {
      const run = await socketRun(false);
      expect(run.ownUpgrades).toBe(1);
      expect(run.seenOwn).toContain('message hello');
      expect(run.otherUpgrades).toBe(0);
      expect(run.seenOther).not.toContain('message hello');
      expect(run.session.networkSummary().outside).toEqual([{ host: run.otherHost, count: 1, sockets: 1 }]);
      expect(run.session.networkSummary().unblocked ?? []).toEqual([]);
      expect(networkLine(run.session.networkSummary())).toBe(
        `blocked 1 request to 1 outside host (${run.otherHost} 1, a WebSocket); only http, https and WebSocket connections to ${new URL(run.session.options.baseUrl).origin} were let through from the page, its frames and their dedicated workers. Let them through with --allow-network.`,
      );
    });

    const workerPage = (otherPort: number) => () =>
      shell(`<main>Worker</main><script>
        const code = "const s = new WebSocket('ws://127.0.0.1:${otherPort}/'); s.onmessage = (e) => postMessage('message ' + e.data); s.onerror = () => postMessage('error'); s.onclose = () => postMessage('close');";
        const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
        window.fromWorker = new Promise((resolve) => { worker.onmessage = (event) => resolve(event.data); setTimeout(() => resolve('nothing'), 1500); });
      </script>`);

    it('counts a WebSocket a worker opens, which the browser route cannot block, and says it went through', async () => {
      if (browser === null) throw new Error('no browser');
      const other = await listen(() => shell('<main>Other</main>'));
      const own = await listen(workerPage(other.port));
      try {
        context = await browser.newContext({ viewport: VIEWPORT });
        const opened = await context.newPage();
        globalPage(opened);
        const base = `http://127.0.0.1:${own.port}/`;
        const session = Session.attach(opened, { baseUrl: base, out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs: 1_000, bootMs: 5_000, allowNetwork: false });
        await session.guardNetwork(context);
        await opened.goto(base);
        await opened.evaluate(() => (window as unknown as { fromWorker: Promise<string> }).fromWorker);
        await opened.waitForTimeout(200);
        const host = `127.0.0.1:${other.port}`;
        const summary = session.networkSummary();
        const reached = other.upgrades();
        expect(summary.unblocked ?? []).toEqual(reached > 0 ? [{ host, count: reached, sockets: reached }] : []);
        expect(reached).toBeGreaterThan(0);
        const line = networkLine(summary);
        expect(line).toContain(`apart from 1 WebSocket the driver could not block (${host} 1; a WebSocket a dedicated worker opens is out of its reach)`);
        expect(line).not.toMatch(/^no request or WebSocket went to an outside host/);
      } finally {
        await closeListener(own);
        await closeListener(other);
      }
    });

    const serviceWorkerPage = (otherPort: number) => (_ownPort: number, url: string) =>
      url === '/sw.js'
        ? `fetch('http://127.0.0.1:${otherPort}/from-service-worker').catch(() => undefined); new WebSocket('ws://127.0.0.1:${otherPort}/');`
        : shell(`<main>Service worker</main><script>
            window.registered = navigator.serviceWorker === undefined
              ? Promise.resolve('no service worker')
              : navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => 'running', (error) => 'refused: ' + error.message);
          </script>`);

    it('keeps a service worker from starting, so it can open nothing the driver does not watch', async () => {
      if (browser === null) throw new Error('no browser');
      const other = await listen(() => shell('<main>Other</main>'));
      const own = await listen(serviceWorkerPage(other.port));
      try {
        context = await browser.newContext(contextOptionsFor({ video: false, out }));
        const opened = await context.newPage();
        globalPage(opened);
        const base = `http://127.0.0.1:${own.port}/`;
        const session = Session.attach(opened, { baseUrl: base, out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs: 1_000, bootMs: 5_000, allowNetwork: false });
        await session.guardNetwork(context);
        await opened.goto(base);
        const registered = await opened.evaluate(() => Promise.race([(window as unknown as { registered: Promise<string> }).registered, new Promise<string>((r) => setTimeout(() => r('no answer'), 1500))]));
        await opened.waitForTimeout(500);
        expect(registered).not.toBe('running');
        expect(other.upgrades()).toBe(0);
        expect(other.requests()).toBe(0);
        expect(networkLine(session.networkSummary())).toMatch(/^no request or WebSocket went to an outside host; /);
      } finally {
        await closeListener(own);
        await closeListener(other);
      }
    });

    it('lets a WebSocket to another origin through with allowNetwork and counts it', async () => {
      const run = await socketRun(true);
      expect(run.ownUpgrades).toBe(1);
      expect(run.seenOwn).toContain('message hello');
      expect(run.otherUpgrades).toBe(1);
      expect(run.seenOther).toContain('message hello');
      expect(run.session.networkSummary().outside).toEqual([{ host: run.otherHost, count: 1, sockets: 1 }]);
      expect(networkLine(run.session.networkSummary())).toBe(`let 1 request from the page, its frames and their dedicated workers to 1 outside host through (${run.otherHost} 1, a WebSocket), because of --allow-network`);
    });
  });

  describe('console errors and reload', () => {
    it('fails expect-no-console-errors on a console error and an uncaught page error, and passes on a quiet page', async () => {
      const noisy = await open(shell(`<main>Noisy</main><script>setTimeout(()=>{console.error('Could not load the budget');throw new Error('Budget crashed')},30);</script>`));
      await pageNow().waitForTimeout(100);
      const outcome = await step(noisy, 'expect-no-console-errors');
      expect(failed(outcome)).toMatch(/The app logged 1 page error and 1 console error so far/);
      expect(!outcome.ok && outcome.details?.join('\n')).toMatch(/Budget crashed[\s\S]*Could not load the budget|Could not load the budget[\s\S]*Budget crashed/);
      expect(noisy.consoleSummary()).toMatchObject({ errors: 1, pageErrors: 1 });
      await context?.close();
      const quiet = await open(shell('<main>Quiet</main>'));
      expect(passed(await step(quiet, 'expect-no-console-errors'))).toMatch(/no page errors and no console errors so far/);
    });

    it('says when reload went ahead before pending saves settled, when no database was saved yet, and when it could not tell', async () => {
      const session = await shimSession();
      expect(passed(await step(session, 'reload'))).toMatch(/reloaded at \/ with no database saved yet/);
      await emu('write');
      expect(passed(await step(session, 'reload'))).toMatch(/reloaded at \/ after every write the app made had reached its saved copy/);
      await emu('burst', 100, 4_000);
      expect(passed(await step(session, 'reload'))).toMatch(/reloaded at \/ though pending saves did not settle within 2 s \(the app kept writing\), so a save may have been cut off/);
      expect(passed(await step(session, 'reload'))).toMatch(/reloaded at \/ after every write/);
      await pageNow().evaluate(() => {
        delete (window as unknown as Record<string, unknown>).__cairnDriveShim;
      });
      expect(passed(await step(session, 'reload'))).toMatch(/could not tell whether pending saves had landed \(the page has no save marks from the driver\)/);
    });
  });

  describe('expect-no-console-warnings', () => {
    const CHART = 'The width(0) and height(0) of chart should be greater than 0';
    const SHIM_LINES = [
      "console.warn('[browser-shim/dialog] directory picker stubbed →', '/Users/you/Documents/Finance Statements')",
      "console.warn('[browser-shim/dialog] save dialog stubbed →', '/Users/you/Downloads/cairn.csv')",
      "console.warn('[browser-shim/opener] openPath not supported in browser:', '/Users/you/Documents')",
      "console.warn('[browser-shim/opener] revealItemInDir not supported in browser:', '/Users/you/Documents/a.pdf')",
      "console.warn('[browser-shim/http] passing through to native fetch (CORS will apply):', 'https://example.com/a.json')",
      "console.warn('[browser-shim/api/path] appDataDir stubbed →', '/Users/you/Library/Application Support/com.raymondgochuico.cairn')",
      "console.warn('[browser-shim/api/path] appConfigDir stubbed →', '/Users/you/Library/Application Support/com.raymondgochuico.cairn')",
      "console.warn('[browser-shim/fs] writeFile is a no-op in browser mode. Statements archive will not write to disk.')",
      "console.warn('[browser-shim/api/core] invoke not available in browser mode:', 'backup_now', {})",
      "console.error(\"Access to fetch at 'https://query1.finance.yahoo.com/v8/finance/chart/VTI' has been blocked by CORS policy\")",
    ];
    const served = async (pages: Record<string, string>, first: string): Promise<Session> => {
      if (browser === null) throw new Error('no browser');
      context = await browser.newContext({ viewport: VIEWPORT });
      await context.route('http://drive.test/**', (route) => {
        const url = new URL(route.request().url());
        const body = pages[url.pathname];
        if (body === undefined) return route.fulfill({ status: 404, body: 'none' });
        return route.fulfill({ contentType: url.pathname.endsWith('.js') ? 'text/javascript' : 'text/html', body });
      });
      page = await context.newPage();
      const session = Session.attach(page, { baseUrl: 'http://drive.test/', out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs: 1_000, bootMs: 5_000 });
      await page.goto(`http://drive.test${first}`);
      return session;
    };
    const later = (script: string) =>
      pageNow().evaluate((code) => {
        new Function(code)();
      }, script);

    it('fails on warnings, lists each distinct one once with its count and the address where it first came, and leaves errors to expect-no-console-errors', async () => {
      const session = await served({ '/what-if': shell(`<main>What-If</main><script>console.warn(${JSON.stringify(CHART)})</script>`) }, '/what-if');
      await later(`history.pushState({}, '', '/spending'); console.warn(${JSON.stringify(CHART)}); console.warn('Another warning');`);
      const outcome = await step(session, 'expect-no-console-warnings');
      expect(failed(outcome)).toBe('The app logged 3 console warnings so far (2 distinct). It also logged 0 console errors and 0 page errors (0 lines of known shim noise left out).');
      expect(!outcome.ok && outcome.next).toBe('Read each warning listed below; fix the cause or, if the browser shim itself logs it and the packaged app cannot, add it to scripts/drive/console-noise.ts.');
      expect(outcome.details).toEqual([`warning (2 times): ${CHART} (first at /what-if)`, 'warning: Another warning (first at /spending)']);
      expect(passed(await step(session, 'expect-no-console-errors'))).toBe('no page errors and no console errors so far; 3 warnings (0 lines of known shim noise left out); check them with expect-no-console-warnings');
    });

    it('passes when only known shim noise was logged and says how many lines it left out, in every console line; the database lines are not noise', async () => {
      const session = await served({ '/': shell(`<main>Home</main><script>${SHIM_LINES.join(';')}</script>`) }, '/');
      expect(passed(await step(session, 'expect-no-console-warnings'))).toBe('no console warnings so far; 0 console errors and 0 page errors (10 lines of known shim noise left out)');
      expect(passed(await step(session, 'expect-no-console-errors'))).toBe('no page errors and no console errors so far; 0 warnings (10 lines of known shim noise left out)');
      expect(passed(await step(session, 'console'))).toBe('no app errors or warnings so far (10 lines of known shim noise left out)');
      expect(session.consoleSummary()).toMatchObject({ errors: 0, warnings: 0, pageErrors: 0, leftOut: 10, text: '0 page errors, 0 errors and 0 warnings from the app (10 lines of known shim noise left out)' });
      await later(`console.warn('[browser-shim/sql] IDB persist failed; data will not survive reload:', 'QuotaExceededError')`);
      const outcome = await step(session, 'expect-no-console-warnings');
      expect(failed(outcome)).toBe('The app logged 1 console warning so far (1 distinct). It also logged 0 console errors and 0 page errors (10 lines of known shim noise left out).');
      expect(outcome.details).toEqual(['warning: [browser-shim/sql] IDB persist failed; data will not survive reload: QuotaExceededError (first at /)']);
    });

    it('passes on a console error alone, giving the error and page error counts and pointing at expect-no-console-errors', async () => {
      const session = await served({ '/goals': shell(`<main>Goals</main><script>console.error('Each child in a list should have a unique "key" prop.')</script>`) }, '/goals');
      expect(passed(await step(session, 'expect-no-console-warnings'))).toBe('no console warnings so far; 1 console error and 0 page errors (0 lines of known shim noise left out); check them with expect-no-console-errors');
      expect(failed(await step(session, 'expect-no-console-errors'))).toBe('The app logged 0 page errors and 1 console error so far (0 lines of known shim noise left out).');
    });

    it('judges a shim stub line that comes as an error, and lists it', async () => {
      const session = await served({ '/': shell(`<main>Home</main><script>console.error('[browser-shim/dialog] save dialog stubbed →', '/x/export.csv')</script>`) }, '/');
      const outcome = await step(session, 'expect-no-console-errors');
      expect(failed(outcome)).toBe('The app logged 0 page errors and 1 console error so far (0 lines of known shim noise left out).');
      expect(outcome.details).toEqual(['error: [browser-shim/dialog] save dialog stubbed → /x/export.csv']);
    });

    it('hears a warning logged while the page loads, one a dedicated worker logs, and keeps counting the noise across a reload', async () => {
      const session = await served(
        {
          '/': shell(`<main>Home</main><script>console.warn('[browser-shim/api/path] appDataDir stubbed →', '/x'); new Worker('/worker.js')</script>`),
          '/worker.js': "console.warn('A worker warning')",
        },
        '/',
      );
      await pageNow().waitForTimeout(300);
      const outcome = await step(session, 'expect-no-console-warnings');
      expect(failed(outcome)).toBe('The app logged 1 console warning so far (1 distinct). It also logged 0 console errors and 0 page errors (1 line of known shim noise left out).');
      expect(outcome.details).toEqual(['warning: A worker warning (first at /)']);
      passed(await step(session, 'reload'));
      await pageNow().waitForTimeout(300);
      expect(failed(await step(session, 'expect-no-console-warnings'))).toBe('The app logged 2 console warnings so far (1 distinct). It also logged 0 console errors and 0 page errors (2 lines of known shim noise left out).');
    });

    it('hears what a frame logs, but not what a shared worker logs', async () => {
      const session = await served(
        {
          '/': shell(
            `<main>Home</main><iframe srcdoc="<script>console.warn('A frame warning')</script>"></iframe><script>const shared = new SharedWorker(URL.createObjectURL(new Blob(["console.warn('A shared worker warning'); onconnect = (e) => e.ports[0].postMessage('ready')"], { type: 'text/javascript' }))); shared.port.onmessage = () => document.body.setAttribute('data-shared', 'ready'); shared.port.start();</script>`,
          ),
        },
        '/',
      );
      await pageNow().waitForSelector('body[data-shared="ready"]');
      await pageNow().waitForTimeout(300);
      const outcome = await step(session, 'expect-no-console-warnings');
      expect(failed(outcome)).toBe('The app logged 1 console warning so far (1 distinct). It also logged 0 console errors and 0 page errors (0 lines of known shim noise left out).');
      expect(outcome.details).toEqual(['warning: A frame warning (first at /)']);
    });

    it('does not wait: a warning logged after the step ran is seen only by a later step', async () => {
      const session = await served({ '/': shell(`<main>Home</main><script>setTimeout(() => console.warn('Late warning'), 500)</script>`) }, '/');
      expect(passed(await step(session, 'expect-no-console-warnings'))).toBe('no console warnings so far; 0 console errors and 0 page errors (0 lines of known shim noise left out)');
      await pageNow().waitForTimeout(800);
      expect(failed(await step(session, 'expect-no-console-warnings'))).toMatch(/^The app logged 1 console warning so far/);
    });

    it('never reads console.info, console.log or console.debug', async () => {
      const session = await served({ '/': shell(`<main>Home</main><script>console.info('[browser-shim/notification] Saved'); console.log('a log line'); console.debug('a debug line')</script>`) }, '/');
      expect(passed(await step(session, 'expect-no-console-warnings'))).toBe('no console warnings so far; 0 console errors and 0 page errors (0 lines of known shim noise left out)');
    });
  });

  describe('expect-one-main-area', () => {
    const site = async (html: string, address: string, expectMs = 1_000): Promise<Session> => {
      if (browser === null) throw new Error('no browser');
      context = await browser.newContext({ viewport: VIEWPORT });
      await context.route('http://drive.test/**', (route) => route.fulfill({ contentType: 'text/html', body: html }));
      page = await context.newPage();
      const session = Session.attach(page, { baseUrl: 'http://drive.test/', out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs, bootMs: 5_000 });
      await page.goto(`http://drive.test${address}`);
      return session;
    };
    const SKELETON = '<div role="status" aria-label="Loading page">Loading page…</div>';
    const page_ = (body: string, root = '<div id="root">') => `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:16px sans-serif;background:#fff;color:#111}</style></head><body>${root}${body}</div></body></html>`;

    it('fails a page with no main area and names where the loading screen lies, outlined in the failure picture', async () => {
      const session = await site(shell(SKELETON), '/setup');
      expect(failed(await step(session, 'expect-one-main-area'))).toBe('The page has no main area (at /setup). The loading screen (status "Loading page") lies at div#root > div[role=status].');
      const evidence = await session.failureEvidence(1);
      expect(evidence.outlined).toBe('the loading screen');
      expect(evidence.screenshot).not.toBeNull();
    });

    it('passes one main area and names it', async () => {
      const session = await site(shell('<main id="main"><h1>Spending</h1></main>'), '/spending');
      expect(passed(await step(session, 'expect-one-main-area'))).toBe('one main area (main#main) at /spending');
    });

    it('fails two main areas side by side, and a main area inside another, outlining the second', async () => {
      const sideBySide = await site(shell('<main><h1>One</h1></main><main><h1>Two</h1></main>'), '/two');
      expect(failed(await step(sideBySide, 'expect-one-main-area'))).toBe('The page has 2 main areas (at /two): div#root > main:nth-of-type(1) and div#root > main:nth-of-type(2).');
      expect((await sideBySide.failureEvidence(1)).outlined).toBe('the second main area');
      await context?.close();
      const nested = await site(shell('<main><div><main><h1>Inner</h1></main></div></main>'), '/nested');
      expect(failed(await step(nested, 'expect-one-main-area'))).toBe('The page has 2 main areas (at /nested): div#root > main and div#root > main > div > main.');
      expect((await nested.failureEvidence(1)).outlined).toBe('the second main area');
    });

    it('does not count a main element whose role attribute makes it something else, nor one that is not drawn', async () => {
      const presentation = await site(shell('<main role="presentation"><h1>Setup</h1></main>'), '/setup');
      const outcome = await step(presentation, 'expect-one-main-area');
      expect(failed(outcome)).toBe('The page has no main area (at /setup).');
      expect(outcome.details).toEqual(['div#root > main[role=presentation] is not counted: its role attribute makes it presentation']);
      await context?.close();
      const hiddenOnes = await site(shell('<main style="visibility:hidden"><h1>A</h1></main><div hidden><main><h1>B</h1></main></div><section style="display:none"><div role="main"><h1>C</h1></div></section>'), '/x');
      const none = await step(hiddenOnes, 'expect-one-main-area');
      expect(failed(none)).toBe('The page has no main area (at /x).');
      expect(none.details).toEqual([
        'div#root > main is not counted: it is visibility hidden',
        'div#root > div > main is not counted: div#root > div around it has the hidden attribute',
        'div#root > section > div[role=main] is not counted: div#root > section around it is display none',
      ]);
      await context?.close();
      const oneOfTwo = await site(shell('<main style="display:none"><h1>Old</h1></main><main id="now"><h1>Now</h1></main>'), '/now');
      const one = await step(oneOfTwo, 'expect-one-main-area');
      expect(passed(one)).toBe('one main area (main#now) at /now\ndiv#root > main:nth-of-type(1) is not counted: it is display none');
    });

    it('does not count a main area that a closed details or content-visibility hidden keeps from being drawn, and counts it once the details is open', async () => {
      const MAIN = '<main><h1>Setup</h1></main>';
      const KEPT = (where: string) => `${where} is not counted: a box around it keeps the browser from drawing it`;
      const refused = async (html: string, details: string[]): Promise<void> => {
        const outcome = await step(await site(shell(html), '/setup'), 'expect-one-main-area');
        expect(failed(outcome)).toBe('The page has no main area (at /setup).');
        expect(outcome.details).toEqual(details);
        await context?.close();
      };
      await refused(`<details><summary>More</summary>${MAIN}</details>`, [KEPT('div#root > details > main')]);
      await refused(`<div style="content-visibility:hidden">${MAIN}</div>`, [KEPT('div#root > div > main')]);
      await refused('<main style="content-visibility:hidden"><h1>Setup</h1></main>', ['div#root > main is not counted: it is content-visibility hidden']);
      const open = await site(shell(`<details open><summary>More</summary>${MAIN}</details>`), '/setup');
      expect(passed(await step(open, 'expect-one-main-area'))).toBe('one main area (div#root > details > main) at /setup');
      await context?.close();
      const beside = await site(shell(`<details><summary>Old</summary>${MAIN}</details><main id="now"><h1>Now</h1></main>`), '/now');
      expect(passed(await step(beside, 'expect-one-main-area'))).toBe(`one main area (main#now) at /now\n${KEPT('div#root > details > main')}`);
    });

    it('counts a main area shown with display contents by the box it lies in, since its words are drawn there', async () => {
      const MAIN = '<main style="display:contents"><h1>Setup</h1></main>';
      const shown = await site(shell(MAIN), '/setup');
      expect(passed(await step(shown, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /setup');
      await context?.close();
      const closed = await site(shell(`<details><summary>More</summary><div style="display:contents">${MAIN}</div></details>`), '/setup');
      const outcome = await step(closed, 'expect-one-main-area');
      expect(failed(outcome)).toBe('The page has no main area (at /setup).');
      expect(outcome.details).toEqual(['div#root > details > div > main is not counted: a box around it keeps the browser from drawing it']);
    });

    it('counts a main area by whether it is drawn as the browser tree of a screen reader does, other than in a canvas, below the window and where its own words are kept from being drawn', async () => {
      await site(shell(''), '/drawn');
      const MAINS = ['<main><h1>Words</h1></main>', '<main style="display:contents"><h1>Words</h1></main>', '<main style="display:contents">Words</main>', '<main style="display:contents"></main>', '<main style="display:inline">Words</main>', '<main style="width:0;height:0;overflow:hidden"><h1>Words</h1></main>'];
      const AROUND: Array<(main: string) => string> = [
        (main) => main,
        (main) => `<details><summary>S</summary>${main}</details>`,
        (main) => `<details open><summary>S</summary>${main}</details>`,
        (main) => `<details><summary>S ${main}</summary><p>x</p></details>`,
        (main) => `<details><summary>S</summary><summary>${main}</summary></details>`,
        (main) => `<details><summary><details><summary>S</summary>${main}</details></summary><p>x</p></details>`,
        (main) => `<details><summary><details open><summary>S</summary>${main}</details></summary><p>x</p></details>`,
        (main) => `<details><summary>S</summary><details open><summary>S</summary>${main}</details></details>`,
        (main) => `<details><summary>S</summary><div style="display:contents">${main}</div></details>`,
        (main) => `<div style="content-visibility:hidden">${main}</div>`,
        (main) => `<div style="content-visibility:hidden"><div>${main}</div></div>`,
        (main) => `<span style="content-visibility:hidden">${main}</span>`,
        (main) => `<div style="display:contents;content-visibility:hidden">${main}</div>`,
        (main) => `<div style="display:inline-block;content-visibility:hidden">${main}</div>`,
        (main) => `<div style="content-visibility:auto">${main}</div>`,
        (main) => `<div hidden="until-found">${main}</div>`,
        (main) => `<div style="display:none">${main}</div>`,
        (main) => `<div style="visibility:hidden">${main}</div>`,
        (main) => `<svg width="200" height="60"><foreignObject width="200" height="60">${main}</foreignObject></svg>`,
        (main) => `<div style="opacity:0">${main}</div>`,
        (main) => `<div style="width:0;height:0;overflow:hidden">${main}</div>`,
      ];
      const cdp = await context!.newCDPSession(pageNow());
      const look = async (html: string): Promise<{ counted: number; inTree: number }> => {
        await pageNow().evaluate(async (inner) => {
          document.body.innerHTML = `<div id="root">${inner}</div>`;
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        }, html);
        const { nodes } = await cdp.send('Accessibility.getFullAXTree');
        const inTree = nodes.filter((node) => !node.ignored && node.role?.value === 'main').length;
        return { counted: (await pageNow().evaluate(mainAreasProbe, { roles: ARIA_ROLES, layerAttr: LAYER_ATTR })).mains.length, inTree };
      };
      const differ: string[] = [];
      const counts = [0, 0];
      for (const main of MAINS) {
        for (const around of AROUND) {
          const { counted, inTree } = await look(around(main));
          counts[counted] += 1;
          if (counted !== inTree) differ.push(`${around(main)}: ${counted} counted, ${inTree} in the tree`);
        }
      }
      expect(differ).toEqual([]);
      expect(counts[0]).toBeGreaterThan(40);
      expect(counts[1]).toBeGreaterThan(40);
      expect(await look(`<video>${MAINS[0]}</video>`)).toEqual({ counted: 0, inTree: 0 });
      expect(await look(`<canvas>${MAINS[0]}</canvas>`)).toEqual({ counted: 0, inTree: 1 });
      expect(await look(`<div style="height:9000px"></div><div style="content-visibility:auto">${MAINS[0]}</div>`)).toEqual({ counted: 1, inTree: 0 });
      expect(await look('<main style="content-visibility:hidden"><h1>Words</h1></main>')).toEqual({ counted: 0, inTree: 1 });
    });

    it('reads a role in any case of its letters: a second main area written MAIN is counted, one written Main passes, and a main element made PRESENTATION is not one', async () => {
      const two = await site(shell('<main><h1>One</h1></main><div role="MAIN"><h1>Two</h1></div>'), '/two');
      expect(failed(await step(two, 'expect-one-main-area'))).toBe('The page has 2 main areas (at /two): div#root > main and div#root > div[role=MAIN].');
      expect((await two.failureEvidence(1)).outlined).toBe('the second main area');
      await context?.close();
      const alone = await site(shell('<div role="Main"><h1>Goals</h1></div>'), '/goals');
      expect(passed(await step(alone, 'expect-one-main-area'))).toBe('one main area (div#root > div[role=Main]) at /goals');
      await context?.close();
      const none = await site(shell('<main role="PRESENTATION"><h1>Setup</h1></main>'), '/setup');
      const outcome = await step(none, 'expect-one-main-area');
      expect(failed(outcome)).toBe('The page has no main area (at /setup).');
      expect(outcome.details).toEqual(['div#root > main[role=PRESENTATION] is not counted: its role attribute makes it presentation']);
    });

    it('counts as main areas those the browser itself gives the role main, however the role is written', async () => {
      await site(shell(''), '/roles');
      const GIVEN = (attributes: string, tag = 'main') => `<${tag} ${attributes}><h1>Words</h1></${tag}>`;
      const CASES = [
        ...['', ' ', 'foo', 'foo main', 'foo none', 'main none', 'MAIN', 'PRESENTATION', 'None', 'none presentation', 'generic', 'text', 'region', 'REGION main', 'form', 'form region', 'none region', 'application', 'doc-abstract', 'Graphics-Document', 'dialog'].map((role) =>
          GIVEN(`role="${role}"`),
        ),
        ...['main', 'MAIN', 'Main', ' main ', 'foo&#9;main', '&nbsp;main', 'main presentation', 'presentation main', 'region main', 'form main', 'region form main', 'region none main', 'navigation main', 'foo'].map((role) => GIVEN(`role="${role}"`, 'div')),
        ...['aria-label="N"', 'aria-label=""', 'aria-label="  "', 'title="N"', 'title=""', 'aria-labelledby="named"', 'aria-labeledby="named"', 'aria-labelledby="nothing"', 'aria-labelledby="nothing named"', 'aria-description="d"'].flatMap((more) => [
          GIVEN(`role="region" ${more}`),
          GIVEN(`role="form main" ${more}`, 'div'),
        ]),
        ...['aria-atomic', 'aria-braillelabel', 'aria-brailleroledescription', 'aria-busy', 'aria-controls', 'aria-current', 'aria-describedby', 'aria-description', 'aria-details', 'aria-flowto', 'aria-keyshortcuts', 'aria-label', 'aria-labeledby', 'aria-labelledby', 'aria-live', 'aria-owns', 'aria-relevant', 'aria-roledescription', 'aria-disabled', 'aria-expanded', 'aria-haspopup', 'aria-hidden', 'aria-invalid', 'aria-errormessage', 'title', 'tabindex', 'contenteditable'].map((name) =>
          GIVEN(`role="none" ${name}=""`),
        ),
        ...['tabindex="0"', 'tabindex="-1"', 'tabindex="x"', 'contenteditable="true"', 'contenteditable="false"', 'contenteditable="plaintext-only"'].map((more) => GIVEN(`role="presentation" ${more}`)),
        GIVEN('role="none main" aria-label="N"', 'div'),
        GIVEN('role="main"', 'section'),
        '<ul><li role="main">Words</li></ul>',
        '<img role="main" alt="N" width="20" height="20">',
        '<svg role="main" width="20" height="20"><text y="15">W</text></svg>',
        '<button><main>Words</main></button>',
        '<main><h1>One</h1></main><div role="Main">Two</div><section role="region main">Three</section>',
      ];
      const cdp = await context!.newCDPSession(pageNow());
      const counted: Array<[string, number]> = [];
      const inTree: Array<[string, number]> = [];
      for (const html of CASES) {
        await pageNow().evaluate((inner) => {
          document.body.innerHTML = `<div id="root">${inner}</div><p id="named">A name</p>`;
        }, html);
        const { nodes } = await cdp.send('Accessibility.getFullAXTree');
        inTree.push([html, nodes.filter((node) => !node.ignored && node.role?.value === 'main').length]);
        counted.push([html, (await pageNow().evaluate(mainAreasProbe, { roles: ARIA_ROLES, layerAttr: LAYER_ATTR })).mains.length]);
      }
      expect(counted).toEqual(inTree);
      expect(inTree.filter(([, count]) => count > 0).length).toBeGreaterThan(40);
      expect(inTree.filter(([, count]) => count === 0).length).toBeGreaterThan(30);
    });

    it('counts an element with role main, a main area that holds nothing, and the body when its role is main', async () => {
      const byRole = await site(shell('<div role="main" id="content"><h1>Goals</h1></div>'), '/goals');
      expect(passed(await step(byRole, 'expect-one-main-area'))).toBe('one main area (div#content) at /goals');
      await context?.close();
      const empty = await site(shell('<main></main><p>Words outside it</p>'), '/empty');
      expect(passed(await step(empty, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /empty; it holds nothing');
      await context?.close();
      const body = await site(page_('<h1>Hi</h1>', '<div id="root">').replace('<body>', '<body role="main">'), '/body');
      expect(passed(await step(body, 'expect-one-main-area'))).toBe('one main area (body[role=main]) at /body');
    });

    it('passes when the loading screen is up inside the one main area, and fails when it lies outside it, outlining it', async () => {
      const inside = await site(shell(`<main><h1>Setup</h1>${SKELETON}</main>`), '/setup');
      expect(passed(await step(inside, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /setup; the loading screen is up inside it');
      await context?.close();
      const outside = await site(shell(`${SKELETON}<main><h1>Setup</h1></main>`), '/setup');
      expect(failed(await step(outside, 'expect-one-main-area'))).toBe(
        'The loading screen lies outside the one main area (at /setup): the main area is div#root > main, and the loading screen (status "Loading page") lies at div#root > div[role=status].',
      );
      expect((await outside.failureEvidence(1)).outlined).toBe('the loading screen');
    });

    const MENU = '<div role="menu" aria-label="Row actions" data-state="open" style="position:fixed;left:40px;top:120px;background:#fff;border:1px solid #999;padding:8px"><div role="menuitem" tabindex="-1">Rename</div></div>';
    const LIST = MENU.replace('role="menu" aria-label="Row actions"', 'role="listbox" aria-label="Month"').replace('<div role="menuitem" tabindex="-1">Rename</div>', '<div role="option" aria-selected="true">March</div>');
    const DIALOG = '<div role="dialog" aria-modal="true" aria-label="Add goal" data-state="open" style="position:fixed;top:40px;left:40px;background:#fff;border:1px solid #000;padding:16px"><button>Save</button></div>';
    const TIP = '<div role="tooltip" style="position:fixed;left:40px;top:120px">A tip</div>';
    const beside = (inRoot: string, afterRoot: string) => page_(`${inRoot}</div>${afterRoot}`);
    const UNREACHED = (main: string, hiddenBy: string, aside = '') =>
      `The one main area (${main}) cannot be reached by a screen reader (at /x): ${hiddenBy}, and no dialog, menu or list is open over the page that would hide it for the moment${aside}.`;
    const TAKE_IT_OFF = 'Take aria-hidden or inert off the main area, or off the box around it, while nothing is open over the page.';
    const closeFirst = (open_: string) => `Close the ${open_} and run the step again. If it still fails, take aria-hidden or inert off the main area, or off the box around it.`;

    it('counts a main area a modal dialog hides from assistive technology, and says so', async () => {
      const radix = await site(
        page_(
          '<main><h1>Goals</h1></main></div><div role="dialog" aria-modal="true" aria-labelledby="t" style="position:fixed;top:40px;left:40px;background:#fff;border:1px solid #000;padding:16px"><h2 id="t">Add goal</h2><button>Save</button>',
          '<div id="root" aria-hidden="true">',
        ),
        '/goals',
      );
      expect(passed(await step(radix, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /goals; hidden behind dialog "Add goal" for now');
      await context?.close();
      const native = await site(shell('<main><h1>Page</h1></main><dialog id="d" aria-label="Note"><p>A note</p></dialog><script>document.getElementById("d").showModal()</script>'), '/page');
      expect(passed(await step(native, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /page; hidden behind dialog "Note" for now');
      await context?.close();
    });

    it('fails a main area no screen reader can reach while nothing is open over the page, names where it is hidden and outlines it', async () => {
      const CASES: Array<[string, string, string]> = [
        ['<main aria-hidden="true"><h1>Hidden main</h1></main>', 'div#root > main', 'aria-hidden on div#root > main'],
        ['<main inert><h1>Inert main</h1></main>', 'div#root > main', 'inert on div#root > main'],
        ['<div aria-hidden="true"><main><h1>Wrapped main</h1></main></div>', 'div#root > div > main', 'aria-hidden on div#root > div'],
        ['<div inert><section aria-hidden="false"><main><h1>Wrapped main</h1></main></section></div>', 'div#root > div > section > main', 'inert on div#root > div'],
      ];
      for (const [html, main, hiddenBy] of CASES) {
        const session = await site(shell(html), '/x', 100);
        const outcome = await step(session, 'expect-one-main-area');
        expect(failed(outcome)).toBe(UNREACHED(main, hiddenBy));
        expect(outcome).toMatchObject({ next: TAKE_IT_OFF, details: undefined });
        const evidence = await session.failureEvidence(1);
        expect(evidence.outlined).toBe('the main area');
        expect(evidence.screenshot).not.toBeNull();
        await context?.close();
      }
    });

    it('passes a main area hidden behind an open menu or list, and names it', async () => {
      const HIDDEN = '<main aria-hidden="true" data-aria-hidden="true"><h1>Accounts</h1><button aria-haspopup="menu" aria-expanded="true" id="more">More for Joint Checking</button></main>';
      const CASES: Array<[string, string]> = [
        [MENU, 'the open menu "Row actions"'],
        [LIST, 'the open list "Month"'],
        [LIST.replace(' aria-label="Month"', ''), 'the open list'],
        [MENU.replace('aria-label="Row actions"', 'aria-labelledby="more"'), 'the open menu "More for Joint Checking"'],
        [MENU.replace(' data-state="open"', '').replace('role="menu"', 'role="MENU"'), 'the open menu "Row actions"'],
        [`<div aria-live="polite" role="status" style="position:fixed;right:8px;top:8px">Saved</div>${TIP}${MENU}<div role="menu" aria-label="Move to" data-state="open" style="position:fixed;left:200px;top:120px">Savings</div>`, 'the open menu "Move to"'],
      ];
      for (const [open_, name] of CASES) {
        const session = await site(beside(HIDDEN, open_), '/x');
        expect(passed(await step(session, 'expect-one-main-area'))).toBe(`one main area (div#root > main) at /x; hidden behind ${name} for now`);
        await context?.close();
      }
      const root = await site(page_(`<nav><a href="#">Home</a></nav><main><h1>Accounts</h1></main></div>${LIST}`, '<div id="root" aria-hidden="true">'), '/x');
      expect(passed(await step(root, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /x; hidden behind the open list "Month" for now');
    });

    it('does not take a tooltip, a closing or hidden menu, or a menu inside the main area for what hides it, nor a menu or dialog the rest of the page is not hidden behind', async () => {
      const HIDDEN = '<main aria-hidden="true"><h1>Accounts</h1></main>';
      const BY = 'aria-hidden on div#root > main';
      const CASES: Array<[string, string, string]> = [
        [beside(HIDDEN, TIP), '', TAKE_IT_OFF],
        [beside(HIDDEN, MENU.replace('data-state="open"', 'data-state="closed"')), '', TAKE_IT_OFF],
        [beside(HIDDEN, `<div aria-hidden="true">${MENU}</div>`), '', TAKE_IT_OFF],
        [beside(HIDDEN, `<div inert>${LIST}</div>`), '', TAKE_IT_OFF],
        [beside(HIDDEN, `<div style="display:none">${MENU}</div>`), '', TAKE_IT_OFF],
        [beside(HIDDEN, `<div style="opacity:0">${MENU}</div>`), '', TAKE_IT_OFF],
        [shell(`<main aria-hidden="true"><h1>Accounts</h1>${MENU.replace('position:fixed', 'position:static')}</main>`), '', TAKE_IT_OFF],
        [beside(`<nav><a href="#">Home</a></nav>${HIDDEN}`, MENU), ' (the menu "Row actions" is open, but the rest of the page is not hidden behind it)', closeFirst('menu')],
        [beside(`<div role="listbox" aria-label="Accounts"><div role="option" aria-selected="true">Joint Checking</div></div><p>Pick one</p>${HIDDEN}`, ''), ' (the list "Accounts" is open, but the rest of the page is not hidden behind it)', closeFirst('list')],
        [beside(`<nav><a href="#">Home</a></nav>${HIDDEN}`, MENU.replace(' aria-label="Row actions"', '')), ' (a menu is open, but the rest of the page is not hidden behind it)', closeFirst('menu')],
        [beside(`<p>Filters</p>${HIDDEN}`, DIALOG.replace(' aria-modal="true"', '')), ' (dialog "Add goal" is open, but the rest of the page is not hidden behind it)', TAKE_IT_OFF],
        [beside(`<p>Filters</p>${HIDDEN}`, DIALOG.replace(' aria-modal="true" aria-label="Add goal"', '')), ' (a dialog is open, but the rest of the page is not hidden behind it)', TAKE_IT_OFF],
        [shell(`<main aria-hidden="true"><h1>Accounts</h1>${DIALOG}</main>`), ' (dialog "Add goal" is open, but it is hidden with the main area)', TAKE_IT_OFF],
      ];
      for (const [html, aside, next] of CASES) {
        const session = await site(html, '/x', 100);
        const outcome = await step(session, 'expect-one-main-area');
        expect(failed(outcome)).toBe(UNREACHED('div#root > main', BY, aside));
        expect(outcome).toMatchObject({ next });
        expect((await session.failureEvidence(1)).outlined).toBe('the main area');
        await context?.close();
      }
    });

    it('names a dialog behind an open list as what hides the main area, and the list where the dialog lies in the main area', async () => {
      const behind = await site(page_(`<main><h1>Goals</h1></main></div><div aria-hidden="true">${DIALOG}</div>${LIST}`, '<div id="root" aria-hidden="true">'), '/goals');
      expect(passed(await step(behind, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /goals; hidden behind dialog "Add goal" for now');
      await context?.close();
      const gate = await site(page_(`<main><h1>Before you begin</h1>${DIALOG}</main></div>${LIST}`, '<div id="root" aria-hidden="true">'), '/goals');
      expect(passed(await step(gate, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /goals; hidden behind the open list "Month" for now');
    });

    it('names the dialog opened with showModal that hides the main area, and fails when that dialog draws nothing', async () => {
      const note = (style: string) => `<dialog id="d" aria-label="Note" style="${style}"><p>A note</p></dialog><script>document.getElementById("d").showModal()</script>`;
      const inside = await site(shell(`<main><h1>Page</h1>${note('')}</main>`), '/x');
      expect(passed(await step(inside, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /x; hidden behind dialog "Note" for now');
      await context?.close();
      const older = await site(shell(`<main><h1>Page</h1></main>${note('')}${DIALOG}`), '/x');
      expect(passed(await step(older, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /x; hidden behind the modal dialog#d for now');
      await context?.close();
      const blank = await site(shell(`<main><h1>Page</h1></main>${note('width:0;height:0;border:0;padding:0;overflow:hidden')}`), '/x', 100);
      const outcome = await step(blank, 'expect-one-main-area');
      expect(failed(outcome)).toBe('The one main area (div#root > main) cannot be reached by a screen reader (at /x): the modal dialog#d is open over the page, but draws nothing.');
      expect(outcome).toMatchObject({ next: 'Close that dialog, or give it something to show.' });
    });

    it('does not count a main area hidden with nothing open beside one a screen reader can reach, and says where it is hidden', async () => {
      const LEFT_OUT = 'div#root > div > main is not counted: aria-hidden on div#root > div hides it from a screen reader, and no dialog, menu or list is open over the page that would hide it for the moment';
      const old = '<div aria-hidden="true"><main><h1>Old</h1></main></div>';
      const one = await site(shell(`${old}<main id="now"><h1>Now</h1></main>`), '/x');
      expect(passed(await step(one, 'expect-one-main-area'))).toBe(`one main area (main#now) at /x\n${LEFT_OUT}`);
      await context?.close();
      const loading = await site(shell(`${old}<main id="now"><h1>Now</h1>${SKELETON}</main>`), '/x');
      expect(passed(await step(loading, 'expect-one-main-area'))).toBe(`one main area (main#now) at /x; the loading screen is up inside it\n${LEFT_OUT}`);
      await context?.close();
      const two = await site(shell(`${old}<main id="now"><h1>Now</h1></main><main id="too"><h1>Too</h1></main>`), '/x');
      const many = await step(two, 'expect-one-main-area');
      expect(failed(many)).toBe('The page has 2 main areas (at /x): main#now and main#too.');
      expect(many).toMatchObject({ details: [LEFT_OUT] });
      await context?.close();
      const none = await site(shell(`${old}<main inert><h1>Now</h1></main>`), '/x');
      const unreached = await step(none, 'expect-one-main-area');
      expect(failed(unreached)).toBe(
        'None of the 2 main areas (div#root > div > main and div#root > main) can be reached by a screen reader (at /x): aria-hidden on div#root > div and inert on div#root > main, and no dialog, menu or list is open over the page that would hide them for the moment.',
      );
      expect((await none.failureEvidence(1)).outlined).toBe('the first main area');
      await context?.close();
      const behind = await site(page_(`<main><h1>One</h1></main><main><h1>Two</h1></main></div>${DIALOG}`, '<div id="root" aria-hidden="true">'), '/x');
      expect(failed(await step(behind, 'expect-one-main-area'))).toBe('The page has 2 main areas (at /x): div#root > main:nth-of-type(1) and div#root > main:nth-of-type(2).');
    });

    it('looks again while a dialog that is closing still hides the page, and fails once the time is up', async () => {
      const CLOSING = page_(`<main><h1>Goals</h1></main></div>${DIALOG.replace('data-state="open"', 'data-state="closed"')}`, '<div id="root" aria-hidden="true">');
      const session = await site(CLOSING, '/x');
      await pageNow().evaluate(() => {
        setTimeout(() => {
          document.querySelector('[role="dialog"]')?.remove();
          document.getElementById('root')?.removeAttribute('aria-hidden');
        }, 900);
      });
      expect(passed(await step(session, 'expect-one-main-area'))).toBe('one main area (div#root > main) at /x');
      await context?.close();
      const stuck = await site(CLOSING, '/x');
      const start = performance.now();
      expect(failed(await step(stuck, 'expect-one-main-area'))).toBe(UNREACHED('div#root > main', 'aria-hidden on div#root'));
      expect(performance.now() - start).toBeGreaterThan(1_000);
    });

    it('reads aria-hidden and inert as the browser does, whatever their value is', async () => {
      await site(shell(''), '/hidden');
      const cdp = await context!.newCDPSession(pageNow());
      const reached: string[] = [];
      const inTree: string[] = [];
      for (const name of ['aria-hidden', 'inert']) {
        for (const value of ['true', 'TRUE', ' true ', '1', '0', 'yes', 'null', ' ', '', 'false', 'FALSE', ' false ', 'undefined', 'Undefined']) {
          for (const html of [`<main ${name}="${value}"><h1>Words</h1></main>`, `<div ${name}="${value}"><main><h1>Words</h1></main></div>`]) {
            await pageNow().evaluate((inner) => {
              document.body.innerHTML = inner;
            }, html);
            const { nodes } = await cdp.send('Accessibility.getFullAXTree');
            if (nodes.some((node) => !node.ignored && node.role?.value === 'main')) inTree.push(html);
            const areas = await pageNow().evaluate(mainAreasProbe, { roles: ARIA_ROLES, layerAttr: LAYER_ATTR });
            if (areas.mains[0].hidden === null) reached.push(html);
          }
        }
      }
      expect(reached).toEqual(inTree);
      expect(inTree).toHaveLength(10);
    });

    it('fails the disclaimer gate of r8 at eaddcefe: a dialog in a portal and no main area anywhere', async () => {
      const gate = await site(
        page_(
          '</div><div data-state="open" aria-hidden="true" style="position:fixed;inset:0;background:rgba(0,0,0,.8)"></div><div role="dialog" aria-modal="true" aria-labelledby="r2" aria-describedby="r3" data-state="open" tabindex="-1" style="position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);background:#fff;padding:24px"><div><h2 id="r2">Disclaimer</h2><p id="r3">Version 1.5</p></div><div><p>This app is an educational and personal-tracking tool.</p></div><label><input type="checkbox" aria-label="I have read and understand the above."> I have read and understand the above.</label><button>Accept and continue</button>',
          '<div id="root" aria-hidden="true" data-aria-hidden="true">',
        ),
        '/',
      );
      expect(failed(await step(gate, 'expect-one-main-area'))).toBe('The page has no main area (at /).');
    });

    it('does not look into shadow roots or frames', async () => {
      const shadow = await site(shell('<div id="host"></div><script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<main><h1>In the shadow</h1></main>";</script>'), '/shadow');
      expect(failed(await step(shadow, 'expect-one-main-area'))).toBe('The page has no main area (at /shadow).');
      await context?.close();
      const framed = await site(shell('<iframe srcdoc="<main><h1>In the frame</h1></main>"></iframe>'), '/framed');
      expect(failed(await step(framed, 'expect-one-main-area'))).toBe('The page has no main area (at /framed).');
    });
  });

  describe('hold-requests and release-requests', () => {
    interface HoldServer {
      base: string;
      host: string;
      seen: string[];
      upgrades: () => number;
      close: () => Promise<void>;
    }
    const LOADER = `<script>
      document.getElementById('load').addEventListener('click', () => {
        const status = document.createElement('div');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-label', 'Loading page');
        status.textContent = 'Loading';
        document.querySelector('main').append(status);
        import('/late.js').then((m) => { status.remove(); document.getElementById('out').textContent = m.text; });
      });
    </script>`;
    const PAGES: Record<string, string> = {
      '/': shell(`<main><h1>Home</h1><button id="load">Load</button><p id="out">Nothing loaded</p></main>${LOADER}`),
      '/boot': shell(`<main><h1>Boot</h1><div role="status" aria-label="Loading page">Loading</div><p id="out"></p></main><script>import('/late.js').then((m) => { document.querySelector('[role=status]').remove(); document.getElementById('out').textContent = m.text; });</script>`),
      '/crash': shell(`<main><h1>Crash</h1><button id="go">Start</button></main><script>document.getElementById('go').addEventListener('click', () => { document.getElementById('root').replaceChildren(); import('/late.js').then((m) => { document.getElementById('root').textContent = m.text; }); });</script>`),
      '/own': shell(`<main><h1>Own</h1><button id="go">Hooks</button></main><script>document.getElementById('go').addEventListener('click', () => { import('/scripts/drive/shim-hooks/marks.ts'); });</script>`),
      '/stall': shell(`<main><h1>Stall</h1><button id="go">Ask</button></main><script>document.getElementById('go').addEventListener('click', () => { fetch('/never-answered.json'); });</script>`),
      '/page': shell('<main><h1>Page</h1><p>Words on the page</p><label>Name <input value="Ray"></label></main>'),
      '/setup': shell(
        `<main><h1>Setup</h1><div role="status" aria-label="Loading page">Loading</div><p id="out"></p></main><script>import('/src/pages/setup/Wizard.js').then((m) => { document.querySelector('[role=status]').remove(); document.getElementById('out').textContent = m.text; });</script>`,
      ),
      '/blank-boot':
        '<!doctype html><html><body><div id="root"></div><script>import("/src/blank-boot/main.js").then((m) => { document.getElementById("root").innerHTML = "<main>" + m.text + "</main>"; });</script></body></html>',
      '/sent-on': shell(
        `<main><h1>Sent on</h1><button id="go">Load</button><p id="out"></p></main><script>document.getElementById('go').addEventListener('click', () => { import('/moved.js').then((m) => { document.getElementById('out').textContent = m.text; }); });</script>`,
      ),
      '/framed': shell('<main><h1>Framed</h1><iframe src="/inside-page"></iframe></main>'),
      '/inside-page': shell('<main><p>Words in the frame</p></main>'),
      '/workers': shell(`<main><h1>Workers</h1><p id="out"></p></main><script>
        window.startWorkers = () => {
          new Worker('/worker.js');
          const shared = new SharedWorker('/shared.js');
          shared.port.onmessage = (event) => { document.getElementById('out').textContent = event.data; };
          shared.port.start();
          window.socket = new WebSocket('ws://' + location.host + '/data.json?from=socket');
        };
      </script>`),
    };
    const FILES: Record<string, [string, string]> = {
      '/late.js': ['text/javascript', "export const text = 'Loaded the late part';"],
      '/src/pages/setup/Wizard.js': ['text/javascript', "export const text = 'Step one of the wizard';"],
      '/src/blank-boot/main.js': ['text/javascript', "export const text = 'Started';"],
      '/data.json': ['application/json', '{"ok":true}'],
      '/worker.js': ['text/javascript', "fetch('/data.json?from=worker').then((r) => r.text()).then((t) => postMessage(t));"],
      '/shared.js': ['text/javascript', "onconnect = (event) => { const port = event.ports[0]; fetch('/data.json?from=shared').then((r) => r.text()).then((t) => port.postMessage('shared worker got ' + t)); };"],
      '/scripts/drive/shim-hooks/marks.ts': ['text/javascript', 'export const marks = 1;'],
    };
    const SENT_ON: Record<string, string> = { '/moved.js': '/late.js', '/moved-page': '/page' };
    const holdServer = (): Promise<HoldServer> =>
      new Promise((resolve) => {
        const seen: string[] = [];
        let upgrades = 0;
        const sockets: Duplex[] = [];
        const server = createHttpServer((request, response) => {
          const url = request.url ?? '/';
          seen.push(url);
          if (url.startsWith('/never-answered')) return;
          const sentOn = SENT_ON[url];
          if (sentOn !== undefined) {
            response.writeHead(302, { location: sentOn, 'cache-control': 'no-store' });
            response.end();
            return;
          }
          const file = FILES[url.split('?')[0]];
          if (file !== undefined) {
            response.writeHead(200, { 'content-type': file[0], 'cache-control': 'no-store' });
            response.end(file[1]);
            return;
          }
          const html = PAGES[url.split('?')[0]];
          response.writeHead(html === undefined ? 404 : 200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
          response.end(html ?? 'none');
        });
        server.on('upgrade', (request, socket) => {
          upgrades += 1;
          sockets.push(socket);
          const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
          socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
          socket.on('error', () => undefined);
        });
        server.listen(0, '127.0.0.1', () => {
          const address = server.address();
          const port = typeof address === 'object' && address !== null ? address.port : 0;
          resolve({
            base: `http://127.0.0.1:${port}/`,
            host: `127.0.0.1:${port}`,
            seen,
            upgrades: () => upgrades,
            close: () =>
              new Promise<void>((done) => {
                for (const socket of sockets) socket.destroy();
                server.closeAllConnections();
                server.close(() => done());
              }),
          });
        });
      });
    let servers: HoldServer[] = [];
    afterEach(async () => {
      await context?.close();
      context = null;
      for (const server of servers) await server.close();
      servers = [];
    });
    const holding = async (first: string | null, extra: Partial<SessionOptions> = {}): Promise<{ session: Session; server: HoldServer }> => {
      if (browser === null) throw new Error('no browser');
      const server = await holdServer();
      servers.push(server);
      context = await browser.newContext({ viewport: VIEWPORT });
      const opened = await context.newPage();
      globalPage(opened);
      const session = Session.attach(opened, { baseUrl: server.base, out, profile: 'seed', clock: null, headed: false, video: false, timeoutMs: 2_000, expectMs: 1_000, bootMs: 5_000, ...extra });
      if (first !== null) await opened.goto(`${server.base.slice(0, -1)}${first}`);
      return { session, server };
    };
    const until = async (check: () => boolean | Promise<boolean>) => {
      for (let tries = 0; !(await check()); tries += 1) {
        if (tries >= 60) throw new Error('waited 60 times 50 ms');
        await pageNow().waitForTimeout(50);
      }
    };
    const firstOpen = async (extra: Partial<SessionOptions> = {}): Promise<{ session: Session; server: HoldServer }> => {
      const made = await holding(null, extra);
      (made.session as unknown as { loaded: boolean }).loaded = false;
      return made;
    };
    const within = async <T>(ms: number, work: Promise<T>): Promise<T> => {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`still running after ${ms / 1000} s`)), ms);
      });
      try {
        return await Promise.race([work, late]);
      } finally {
        clearTimeout(timer);
      }
    };
    const keepBusy = async (ms: number): Promise<void> => {
      await pageNow().evaluate((length) => {
        setTimeout(() => {
          const end = performance.now() + length;
          while (performance.now() < end);
        }, 0);
      }, ms);
      await new Promise((done) => setTimeout(done, 100));
    };
    const itself = (address: string, ...texts: string[]) => `; the page's own address ${address} also holds ${texts.map((text) => `"${text}"`).join(' and ')}; the driver does not hold the page itself`;
    const UNMARKED = 'the driver could not take its marks out of the page, because it did not answer for 1 s; they may still be in it';

    it('holds the module a click asks for, so the click and a snapshot show the loading screen, and release-requests lets it load; a module loaded already makes no request', async () => {
      const { session } = await holding('/');
      expect(passed(await step(session, 'hold-requests /late.js'))).toBe(
        'holding every request the page makes to the dev server whose address holds "/late.js", until release-requests or the end of the run',
      );
      expect(passed(await step(session, 'click Load'))).toBe('clicked button "Load" in the main area; held 1 request (/late.js); the page shows its loading screen');
      expect(passed(await step(session, 'snapshot'))).toMatch(/status "Loading page"/);
      expect(passed(await step(session, 'release-requests'))).toBe('released 1 held request (/late.js); the page settled at /');
      expect(passed(await step(session, 'expect-text "Loaded the late part"'))).toMatch(/^found "Loaded the late part"/);
      expect(passed(await step(session, 'hold-requests /late.js'))).toMatch(/^holding every request/);
      expect(passed(await step(session, 'click Load'))).toBe('clicked button "Load" in the main area; nothing held yet; the page shows no loading screen');
      expect(failed(await step(session, 'release-requests'))).toBe('hold-requests held nothing: no address the page asked for had "/late.js" in it.');
      expect(session.holdsRecord()).toEqual({
        texts: ['/late.js'],
        requests: [{ address: '/late.js', heldAt: 1, end: 'released', endedAt: 1 }],
        endedWithRun: false,
      });
    });

    it('says which request to the dev server it had not seen end when the page did not settle after a step, with no hold on', async () => {
      const { session } = await holding('/stall');
      expect(passed(await step(session, 'click Ask'))).toBe(
        'clicked button "Ask" in the main area; the page did not settle within 2 s after this step (the driver had not seen 1 request to the dev server end: /never-answered.json)',
      );
    });

    it('fails release-requests when the hold held nothing, and never holds the driver\'s own requests', async () => {
      const { session } = await holding('/own');
      passed(await step(session, 'hold-requests /nothing-asks-for-this.js'));
      passed(await step(session, 'hold-requests shim-hooks'));
      expect(passed(await step(session, 'click Hooks'))).toBe('clicked button "Hooks" in the main area; nothing held yet; the page shows no loading screen');
      const outcome = await step(session, 'release-requests');
      expect(failed(outcome)).toBe(
        'hold-requests held nothing: no address the page asked for had "/nothing-asks-for-this.js" or "shim-hooks" in it, apart from the driver\'s own (/scripts/drive/shim-hooks/marks.ts), which it never holds.',
      );
      expect(!outcome.ok && outcome.next).toBe('Hold a request before the step that makes it: a module the page has loaded already is not asked for again. Give part of the address as the dev server has it, such as /src/pages/setup/SetupWizard.tsx.');
      expect(failed(await step(session, 'release-requests'))).toBe('release-requests found no hold to end: no hold-requests step came since the run started or since the last release-requests.');
    });

    it('adds a second hold while a request is held, counts a request the page gives up on, and lets every held request go at once', async () => {
      const { session } = await holding('/');
      passed(await step(session, 'hold-requests /late.js'));
      passed(await step(session, 'click Load'));
      expect(passed(await step(session, 'hold-requests /data.json'))).toBe(
        'holding every request the page makes to the dev server whose address holds "/late.js" or "/data.json", until release-requests or the end of the run; 1 request is held now (/late.js)',
      );
      await pageNow().evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        const stop = new AbortController();
        w.stop = stop;
        w.kept = fetch('/data.json?kept=1').then((r) => r.json());
        w.dropped = fetch('/data.json?dropped=1', { signal: stop.signal }).catch((e: Error) => e.name);
      });
      await until(() => session.heldNow().length === 3);
      await pageNow().evaluate(() => ((window as unknown as Record<string, AbortController>).stop).abort());
      await until(() => session.heldNow().length === 2);
      expect(passed(await step(session, 'release-requests'))).toBe(
        'released 2 held requests (/late.js, /data.json?kept=1); the page gave up on 1 held request (/data.json?dropped=1); the page settled at /',
      );
      expect(await pageNow().evaluate(() => (window as unknown as Record<string, Promise<unknown>>).kept)).toEqual({ ok: true });
      expect(await pageNow().evaluate(() => (window as unknown as Record<string, Promise<unknown>>).dropped)).toBe('AbortError');
    });

    it('holds what a dedicated worker asks for, but not what a shared worker asks for, nor a WebSocket', async () => {
      const { session, server } = await holding('/workers');
      passed(await step(session, 'hold-requests /data.json'));
      await pageNow().evaluate(() => (window as unknown as Record<string, () => void>).startWorkers());
      await until(() => session.heldNow().length === 1 && server.upgrades() === 1 && server.seen.includes('/data.json?from=shared'));
      expect(session.heldNow()).toEqual(['/data.json?from=worker']);
      expect(server.seen).not.toContain('/data.json?from=worker');
      expect(passed(await step(session, 'expect-text "shared worker got"'))).toMatch(/^found/);
      expect(passed(await step(session, 'release-requests'))).toBe(
        'released 1 held request (/data.json?from=worker); the page did not settle within 2 s at /workers (the driver had not seen 1 request to the dev server end: /shared.js)',
      );
      await until(() => server.seen.includes('/data.json?from=worker'));
    });

    it('leaves a held request behind when the page loads again, holds the new one, and says the reload shows the loading screen', async () => {
      const { session, server } = await holding(null);
      passed(await step(session, 'hold-requests /late.js'));
      await pageNow().goto(`${server.base}boot`, { waitUntil: 'commit' });
      await until(() => session.heldNow().length === 1);
      expect(passed(await step(session, 'reload'))).toMatch(/^reloaded at \/boot .*; held 1 request \(\/late\.js\); the page shows its loading screen$/);
      expect(passed(await step(session, 'release-requests'))).toBe(
        'released 1 held request (/late.js); 1 held request was left behind when the page loaded again (/late.js); the page settled at /boot',
      );
      expect(passed(await step(session, 'expect-text "Loaded the late part"'))).toMatch(/^found/);
    });

    it('fails an action that leaves the app root empty while a request is held, as a crash does, and names the held request', async () => {
      const { session } = await holding('/crash');
      passed(await step(session, 'hold-requests /late.js'));
      const outcome = await step(session, 'click Start');
      expect(failed(outcome)).toBe(
        'The app went blank after clicking button "Start": its root element holds nothing, which is how a crash looks (at /crash). 1 request is held (/late.js).',
      );
    });

    it('keeps blocking another origin while a hold is on, without --allow-network', async () => {
      if (browser === null) throw new Error('no browser');
      const other = await holdServer();
      servers.push(other);
      const { session, server } = await holding(null);
      await session.guardNetwork(pageNow().context());
      await pageNow().goto(server.base);
      passed(await step(session, 'hold-requests /data.json'));
      await pageNow().evaluate((otherBase) => {
        const w = window as unknown as Record<string, unknown>;
        w.own = fetch('/data.json?own=1').then((r) => r.json());
        w.away = fetch(`${otherBase}data.json?away=1`).then(() => 'reached', () => 'blocked');
      }, other.base);
      await until(() => session.heldNow().length === 1);
      expect(await pageNow().evaluate(() => (window as unknown as Record<string, Promise<string>>).away)).toBe('blocked');
      expect(other.seen).toEqual([]);
      expect(session.networkSummary().outside).toEqual([{ host: other.host, count: 1 }]);
      expect(passed(await step(session, 'release-requests'))).toBe('released 1 held request (/data.json?own=1); the page settled at /');
    });

    it('lets the page itself load when its own address holds the text, says so where the page loads and where a hold is set, and still holds the code whose address holds it', async () => {
      const { session } = await firstOpen();
      expect(passed(await step(session, 'hold-requests /setup', 1))).toBe(
        'holding every request the page makes to the dev server whose address holds "/setup", until release-requests or the end of the run',
      );
      expect(passed(await within(15_000, step(session, 'open /setup', 2)))).toBe(
        `at /setup; held 1 request (/src/pages/setup/Wizard.js); the page shows its loading screen${itself('/setup', '/setup')}`,
      );
      expect(passed(await within(15_000, step(session, 'snapshot', 3)))).toMatch(/status "Loading page"/);
      const reloaded = passed(await within(15_000, step(session, 'reload', 4)));
      expect(reloaded).toMatch(/^reloaded at \/setup /);
      expect(reloaded.endsWith(`; held 1 request (/src/pages/setup/Wizard.js); the page shows its loading screen${itself('/setup', '/setup')}`)).toBe(true);
      expect(passed(await step(session, 'hold-requests /set', 5))).toBe(
        `holding every request the page makes to the dev server whose address holds "/setup" or "/set", until release-requests or the end of the run; 1 request is held now (/src/pages/setup/Wizard.js)${itself('/setup', '/setup', '/set')}`,
      );
      expect(passed(await step(session, 'release-requests', 6))).toBe(
        'released 1 held request (/src/pages/setup/Wizard.js); 1 held request was left behind when the page loaded again (/src/pages/setup/Wizard.js); the page settled at /setup',
      );
      expect(passed(await step(session, 'expect-text "Step one of the wizard"', 7))).toMatch(/^found/);
      expect(session.holdsRecord()).toEqual({
        texts: ['/setup', '/set'],
        requests: [
          { address: '/src/pages/setup/Wizard.js', heldAt: 2, end: 'left behind', endedAt: 4 },
          { address: '/src/pages/setup/Wizard.js', heldAt: 4, end: 'released', endedAt: 6 },
        ],
        endedWithRun: false,
      });
    }, 60_000);

    it('opens and reloads a page when only its own address holds the text, leaves it as it was served, and release-requests counts the page as not held', async () => {
      const { session } = await firstOpen();
      passed(await step(session, 'hold-requests /page'));
      expect(passed(await within(15_000, step(session, 'open /page')))).toBe(`at /page; nothing held yet; the page shows no loading screen${itself('/page', '/page')}`);
      expect(passed(await step(session, 'expect-text "Words on the page"'))).toMatch(/^found/);
      const before = await pageNow().evaluate(() => document.documentElement.outerHTML);
      expect(passed(await within(15_000, step(session, 'reload'))).endsWith(`; nothing held yet; the page shows no loading screen${itself('/page', '/page')}`)).toBe(true);
      expect(await pageNow().evaluate(() => document.documentElement.outerHTML)).toBe(before);
      expect(passed(await step(session, 'expect-enabled Name'))).not.toMatch(/own address/);
      expect(failed(await step(session, 'release-requests'))).toBe(
        'hold-requests held nothing: no address the page asked for had "/page" in it, apart from the page itself (/page), which the driver never holds.',
      );
    }, 60_000);

    it('matches a module the server sends on to another address by the address asked for', async () => {
      const { session } = await holding('/sent-on');
      passed(await step(session, 'hold-requests /late.js'));
      expect(passed(await step(session, 'click Load'))).toBe('clicked button "Load" in the main area; nothing held yet; the page shows no loading screen');
      expect(passed(await step(session, 'expect-text "Loaded the late part"'))).toMatch(/^found/);
      expect(failed(await step(session, 'release-requests'))).toBe('hold-requests held nothing: no address the page asked for had "/late.js" in it.');
      await pageNow().reload();
      passed(await step(session, 'hold-requests /moved.js'));
      expect(passed(await step(session, 'click Load'))).toMatch(/; held 1 request \(\/moved\.js\)/);
      expect(passed(await step(session, 'release-requests'))).toMatch(/^released 1 held request \(\/moved\.js\)/);
      expect(passed(await step(session, 'expect-text "Loaded the late part"'))).toMatch(/^found/);
    });

    it('matches a page the server sends on to another address by the address asked for', async () => {
      const { session } = await firstOpen();
      passed(await step(session, 'hold-requests /page'));
      expect(passed(await within(15_000, step(session, 'open /moved-page')))).toBe('at /page; nothing held yet; the page shows no loading screen');
      expect(failed(await step(session, 'release-requests'))).toBe('hold-requests held nothing: no address the page asked for had "/page" in it.');
    }, 60_000);

    it('names the driver\'s own requests and the page itself together when nothing else was asked for', async () => {
      const { session } = await firstOpen();
      passed(await step(session, 'hold-requests /own'));
      passed(await step(session, 'hold-requests shim-hooks'));
      passed(await within(15_000, step(session, 'open /own')));
      expect(passed(await step(session, 'click Hooks'))).toBe('clicked button "Hooks" in the main area; nothing held yet; the page shows no loading screen');
      expect(failed(await step(session, 'release-requests'))).toBe(
        'hold-requests held nothing: no address the page asked for had "/own" or "shim-hooks" in it, apart from the driver\'s own (/scripts/drive/shim-hooks/marks.ts) and the page itself (/own), which the driver never holds.',
      );
    }, 60_000);

    it('says whose address it is on an open that fails too', async () => {
      const { session } = await firstOpen();
      passed(await step(session, 'hold-requests blank-boot'));
      expect(failed(await within(15_000, step(session, 'open /blank-boot')))).toBe(
        'The page did not settle: it still shows the loading skeleton, or the app did not start (at /blank-boot). 1 request is held (/src/blank-boot/main.js). The page\'s own address /blank-boot also holds "blank-boot"; the driver does not hold the page itself.',
      );
    }, 60_000);

    it('still holds the document of a frame inside the page', async () => {
      const { session } = await firstOpen();
      passed(await step(session, 'hold-requests /inside-page'));
      expect(passed(await within(15_000, step(session, 'open /framed')))).toBe('at /framed; held 1 request (/inside-page); the page shows no loading screen');
      expect(passed(await step(session, 'release-requests'))).toBe('released 1 held request (/inside-page); the page settled at /framed');
      await until(() => pageNow().frames()[1]?.url().endsWith('/inside-page') === true);
    }, 60_000);

    it('ends a step whose page never arrives, and its failure evidence, and says the marks could not be taken out', async () => {
      const { session } = await firstOpen({ bootMs: 2_000, answerMs: 1_000 });
      const outcome = await within(15_000, step(session, 'open /never-answered.html', 3));
      expect(failed(outcome)).toMatch(/Timeout 2000ms exceeded/);
      expect(outcome.warnings).toEqual([UNMARKED]);
      expect(await within(15_000, session.failureEvidence(3))).toEqual({
        at: 'blank',
        where: 'the page',
        excerpt: ['(the page did not answer, so it could not be read)'],
        screenshot: null,
        snapshotFile: null,
        outlined: null,
      });
    }, 60_000);

    it('waits for a page whose script goes on only as long as its limit, before a step under a hold and after it, and warns', async () => {
      const { session } = await holding('/', { answerMs: 1_000 });
      passed(await step(session, 'hold-requests /late.js'));
      await keepBusy(20_000);
      const outcome = await within(8_000, step(session, 'hold-requests /data.json'));
      expect(passed(outcome)).toMatch(/^holding every request/);
      expect(outcome.warnings).toEqual([UNMARKED]);
    }, 60_000);

    it('ends a hold on a page that does not answer, so the run can end and write its record', async () => {
      const { session } = await holding('/', { answerMs: 1_000 });
      passed(await step(session, 'hold-requests /late.js'));
      await keepBusy(20_000);
      expect(await within(8_000, session.endHolds())).toEqual({ texts: ['/late.js'], released: [] });
    }, 60_000);

    it('takes no failure picture of a page that stopped answering after the step failed, and gives the warning with the evidence', async () => {
      const { session } = await holding('/page', { answerMs: 1_000 });
      const outcome = await step(session, 'expect-no-text "Words on the page"', 4);
      failed(outcome);
      expect(outcome.warnings).toBeUndefined();
      await keepBusy(20_000);
      expect(await within(8_000, session.failureEvidence(4))).toEqual({
        at: '/page',
        where: 'the page',
        excerpt: ['(the page did not answer, so it could not be read)'],
        screenshot: null,
        snapshotFile: null,
        outlined: null,
        warnings: [UNMARKED],
      });
    }, 60_000);

    it('leaves every field as it was after a screenshot of a page that answers only once the limit is past', async () => {
      const { session } = await holding('/page', { answerMs: 1_000 });
      const before = await pageNow().evaluate(() => document.documentElement.outerHTML);
      await keepBusy(2_500);
      const outcome = await within(20_000, step(session, 'screenshot late.png'));
      expect(passed(outcome)).toMatch(/late\.png/);
      expect(outcome.warnings).toBeUndefined();
      expect(await pageNow().evaluate(() => document.documentElement.outerHTML)).toBe(before);
    }, 60_000);

    it('lets every held request go when the run ends with a hold on, and the record lists each held address', async () => {
      const { session } = await holding('/');
      passed(await step(session, 'hold-requests /late.js', 2));
      passed(await step(session, 'click Load', 3));
      expect(await session.endHolds()).toEqual({ texts: ['/late.js'], released: ['/late.js'] });
      expect(session.holdsRecord()).toEqual({
        texts: ['/late.js'],
        requests: [{ address: '/late.js', heldAt: 3, end: 'released when the run ended', endedAt: null }],
        endedWithRun: true,
      });
      await until(async () => (await pageNow().textContent('#out')) === 'Loaded the late part');
      expect(await session.endHolds()).toBeNull();
    });
  });


  describe('names', () => {
    it('lists each control with the whole name expect- steps take, and its state', async () => {
      const session = await open(
        appShell(`<h1>Import</h1><p>Some text that is not a control</p><button>Save</button> <button disabled>Commit (0 rows)</button>
          <label><input type="checkbox" checked> Flip signs (treat negatives as spending)</label>
          <label>Merchant name for row 2 <input value="LAKESIDE BOOKS"></label>`),
      );
      const outcome = await step(session, 'names');
      expect(passed(outcome)).toMatch(/^4 controls in the main area, named the way expect- steps take them/);
      expect(outcome.ok && outcome.details).toEqual([
        'button "Save"',
        'button "Commit (0 rows)" [disabled]',
        'checkbox "Flip signs (treat negatives as spending)" [checked]',
        'textbox "Merchant name for row 2": LAKESIDE BOOKS',
      ]);
    });
  });

  describe('details rows and snapshots', () => {
    it('opens a details row by its summary text', async () => {
      const session = await open(shell(`<details><summary>Balance history (2)</summary><p>MANUAL 22,000</p></details>`));
      expect(passed(await step(session, 'expect-no-text MANUAL'))).toMatch(/not shown/);
      expect(passed(await step(session, 'click Balance history'))).toMatch(/opened the details row/);
      expect(passed(await step(session, 'expect-text MANUAL'))).toMatch(/found "MANUAL"/);
    });

    it('shows a choice box as its chosen option and its option count, and never matches an option it only offers', async () => {
      const session = await open(shell(`<main><label>Category <select><option>Home</option><option selected>Groceries</option><option>Home Maintenance</option></select></label></main>`));
      expect(passed(await step(session, 'snapshot', 3))).toContain('combobox "Category": "Groceries" (3 options)');
      expect(failed(await step(session, 'expect-text "Home Maintenance"'))).toMatch(/is not shown/);
      expect(passed(await step(session, 'expect-no-text "Home Maintenance"'))).toMatch(/is not shown/);
      expect(passed(await step(session, 'expect-text Groceries'))).toMatch(/found/);
    });
  });

  describe('drop', () => {
    const fixture = () => {
      const file = path.join(out, 'statement.csv');
      writeFileSync(file, 'date,merchant,amount\n2026-11-03,HARBORVIEW GROCER,45.67\n');
      return file;
    };

    it('fires drag-and-drop events with --drag so the drop handler runs, and says so', async () => {
      const file = fixture();
      const session = await open(
        shell(
          `<div role="button" aria-label="Import transactions: drop here" ondragover="event.preventDefault()" ondrop="event.preventDefault();window.dropped=[...event.dataTransfer.files].map(f=>f.name+':'+f.size+':'+f.type)">Drop files</div>`,
        ),
      );
      expect(passed(await step(session, `drop --drag "Import transactions" ${file}`))).toMatch(
        /dropped statement\.csv on button "Import transactions: drop here" with drag-and-drop events \(dragenter, dragover accepted, drop handled\)/,
      );
      expect(await pageNow().evaluate(() => (window as unknown as { dropped: string[] }).dropped)).toEqual([`statement.csv:${readFileSync(file).length}:text/csv`]);
    });

    it('fails when the area does not accept the drag, or its drop handler leaves the default', async () => {
      const file = fixture();
      const session = await open(
        shell(`<div role="button" aria-label="Plain area">Nothing here</div><div role="button" aria-label="Half area" ondragover="event.preventDefault()">Half</div>`),
      );
      expect(failed(await step(session, `drop --drag "Plain area" ${file}`))).toMatch(/did not accept the drop/);
      expect(failed(await step(session, `drop --drag "Half area" ${file}`))).toMatch(/drop handler did not call preventDefault/);
    });

    it('says when it handed files to a file input instead', async () => {
      const file = fixture();
      const session = await open(shell(`<input type="file" aria-label="Transactions PDF or CSV">`));
      expect(passed(await step(session, `drop "Transactions PDF or CSV" ${file}`))).toMatch(/\(a file input, not drag-and-drop\)/);
    });
  });
});
