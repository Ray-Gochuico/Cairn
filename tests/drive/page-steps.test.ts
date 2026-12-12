import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { imageSize } from '../../scripts/drive/image-size';
import { Session, type StepOutcome } from '../../scripts/drive/session';
import { parseStep } from '../../scripts/drive/steps';

const RUN = process.env.DRIVE_E2E === '1';
const VIEWPORT = { width: 1024, height: 700 };

let browser: Browser | null = null;
let context: BrowserContext | null = null;
let page: Page | null = null;
let out = '';

function shell(body: string, head = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:16px sans-serif;background:#fff;color:#111}</style>${head}</head><body><div id="root">${body}</div></body></html>`;
}

function appShell(mainBody: string): string {
  return shell(
    `<div style="display:flex;flex-direction:column;height:100vh;overflow:hidden"><div style="display:flex;flex:1;min-height:0"><aside style="width:180px;overflow-y:auto;border-right:1px solid #ccc">Sidebar</aside><div style="flex:1;min-width:0;display:flex;flex-direction:column"><header style="height:40px">Header</header><main style="flex:1;min-width:0;overflow-y:auto">${mainBody}</main></div></div></div>`,
  );
}

async function open(html: string, viewport = VIEWPORT): Promise<Session> {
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
      expect(failed(await step(session, 'expect-no-sideways-scroll'))).toMatch(/^button "Save" is cut off by the right edge of the window by 156 px/);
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
      expect(failed(await step(session, 'expect-contrast "Big grey" 4.5'))).toMatch(/needs 4\.5\)[\s\S]*below the 4\.5:1/);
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

    it('fails with "could not measure" on a gradient, a faded element or covered text', async () => {
      const session = await open(swatches);
      expect(failed(await step(session, 'expect-contrast "On a gradient"'))).toMatch(/Could not measure the contrast of "On a gradient"[\s\S]*image or gradient/);
      expect(failed(await step(session, 'expect-contrast Faded'))).toMatch(/Could not measure[\s\S]*50% opacity/);
      expect(failed(await step(session, 'expect-contrast "Hidden under"'))).toMatch(/Could not measure[\s\S]*something else is drawn over/);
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
      expect(passed(await step(session, 'click Save x2'))).toMatch(/2 landed on the enabled control$/);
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
      expect(passed(await step(session, 'expect-disabled Commit (0 rows)'))).toMatch(/is disabled/);
      expect(passed(await step(session, 'expect-disabled Archive'))).toMatch(/is disabled/);
      expect(passed(await step(session, 'expect-enabled Save'))).toMatch(/button "Save" is enabled/);
      expect(failed(await step(session, 'expect-enabled Commit (0 rows)'))).toMatch(/is disabled, not enabled/);
      expect(failed(await step(session, 'expect-disabled Save'))).toMatch(/is enabled, not disabled/);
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
      expect(passed(await step(session, 'expect-text Confirm in "Taxable Brokerage"'))).toMatch(/in card "Taxable Brokerage · as of Nov 30, 2026" \(its 2nd line; it starts "\$277,500\.00"\)/);
      expect(passed(await step(session, 'click Edit in "LAKESIDE BOOKS"'))).toMatch(/clicked button "Edit" in row "LAKESIDE BOOKS" \(its 2nd line; it starts "11\/12"\)/);
      expect(passed(await step(session, 'click Save in "Sample Home"'))).toMatch(/clicked button "Save" in list item "Sample Home Save" \(the region name is a start match\)/);
      expect(passed(await step(session, 'click Save in "Partner Savings"'))).toMatch(/clicked button "Save Partner Savings balance" in card "Partner Savings" \(start match\)/);
    });

    it('names a table row by what its input boxes hold', async () => {
      const session = await open(
        shell(`<div role="dialog" aria-modal="true" aria-label="Review transactions"><table><tr><td><input type="checkbox" aria-label="Include LAKESIDE BOOKS" checked></td><td><input aria-label="Date" value="2026-11-12"></td><td><input aria-label="Merchant" value="LAKESIDE BOOKS"></td><td><select aria-label="Category"><option>Home</option><option selected>Books</option></select></td></tr></table></div>`),
      );
      expect(passed(await step(session, 'expect-checked "Include LAKESIDE BOOKS" in "LAKESIDE BOOKS"'))).toMatch(/in row "LAKESIDE BOOKS" \(its 2nd line; it starts "2026-11-12"\)/);
      expect(failed(await step(session, 'expect-text Home in "LAKESIDE BOOKS"'))).toMatch(/is not shown in row/);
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

    it('searches only an open modal dialog for regions', async () => {
      const session = await open(
        shell(`<main><div style="border:1px solid"><div>Behind card</div><button>Go</button></div></main><div role="dialog" aria-modal="true" aria-label="Review transactions"><table><tr><td>11/12</td><td>LAKESIDE BOOKS</td><td><input type="checkbox" aria-label="Include LAKESIDE BOOKS" checked></td></tr></table></div>`),
      );
      expect(passed(await step(session, 'expect-checked "Include LAKESIDE BOOKS" in "LAKESIDE BOOKS"'))).toMatch(/in row "LAKESIDE BOOKS"/);
      expect(passed(await step(session, 'expect-text "LAKESIDE" in "Review transactions"'))).toMatch(/in dialog "Review transactions"/);
      expect(failed(await step(session, 'expect-text Go in "Behind card"'))).toMatch(/No card, row, list item, section or dialog is named "Behind card"/);
    });
  });

  describe('type and clear', () => {
    it('types after what the field holds, key by key', async () => {
      const session = await open(shell(`<label>Amount <input type="number" value="1"></label><label>Note <input value="Hello"></label>`));
      expect(passed(await step(session, 'type Amount 2000'))).toMatch(/typed "2000" into "Amount"[\s\S]*it held "1" and now holds "12000"/);
      expect(passed(await step(session, 'type Note " there"'))).toMatch(/now holds "Hello there"/);
    });

    it('clears a field with real keys, and fails when the field fills itself again', async () => {
      const session = await open(
        shell(`<label>Amount <input type="number" value="5"></label><label>Sticky <input value="7" oninput="if(this.value==='')this.value='0'"></label>`),
      );
      expect(passed(await step(session, 'clear Amount'))).toMatch(/emptied "Amount"[\s\S]*it held "5"/);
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
