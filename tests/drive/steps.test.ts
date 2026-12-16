import { describe, expect, it } from 'vitest';
import {
  EXPECTATION_STEPS,
  STEP_GUIDE,
  groupStepArgs,
  isExpectation,
  misspeltStep,
  misspeltWordsIn,
  parseStep,
  parseStepFile,
  type Step,
} from '../../scripts/drive/steps';

const step = (line: string): Step => {
  const parsed = parseStep(line);
  if (!parsed.ok) throw new Error(`expected "${line}" to parse, got: ${parsed.error}`);
  return parsed.step;
};

const error = (line: string): string => {
  const parsed = parseStep(line);
  if (parsed.ok) throw new Error(`expected "${line}" to be refused`);
  return parsed.error;
};

describe('parseStep', () => {
  it('reads open with a feature id or a route', () => {
    expect(step('open spending')).toEqual({ kind: 'open', target: 'spending' });
    expect(step('open /investments?manage=accounts')).toEqual({ kind: 'open', target: '/investments?manage=accounts' });
    expect(error('open')).toMatch(/open <feature or \/route>/);
    expect(step('open Monthly check-in')).toEqual({ kind: 'open', target: 'Monthly check-in' });
  });

  it('takes the rest of the line as the name or text, with or without quotes', () => {
    expect(step('click Save changes')).toEqual({ kind: 'click', name: 'Save changes' });
    expect(step('click "Save changes"')).toEqual({ kind: 'click', name: 'Save changes' });
    expect(step('wait-text Net worth is up')).toEqual({ kind: 'wait-text', text: 'Net worth is up' });
    expect(step('expect-text "Whole Foods"')).toEqual({ kind: 'expect-text', text: 'Whole Foods' });
    expect(step("expect-no-text Ray's")).toEqual({ kind: 'expect-no-text', text: "Ray's" });
    expect(step('expect-url /monthly')).toEqual({ kind: 'expect-url', path: '/monthly' });
  });

  it('reads fill and select as a label then a value, quoting the label when it has spaces', () => {
    expect(step('fill "Monthly budget" 500')).toEqual({ kind: 'fill', label: 'Monthly budget', value: '500' });
    expect(step('fill Amount 1,234.50 dollars')).toEqual({ kind: 'fill', label: 'Amount', value: '1,234.50 dollars' });
    expect(step('fill Note ""')).toEqual({ kind: 'fill', label: 'Note', value: '' });
    expect(step('select Category "Dining out"')).toEqual({ kind: 'select', label: 'Category', option: 'Dining out' });
    expect(step('select "Filing status" Married filing jointly')).toEqual({
      kind: 'select',
      label: 'Filing status',
      option: 'Married filing jointly',
    });
    expect(error('fill Amount')).toMatch(/fill <label> \[#n\] <value>/);
    expect(error('select Category')).toMatch(/select <label> \[#n\] <option>/);
  });

  it('takes #n after a name or label to pick the nth match in page order', () => {
    expect(step('click View schedule #2')).toEqual({ kind: 'click', name: 'View schedule', nth: 2 });
    expect(step('click "View schedule" #1')).toEqual({ kind: 'click', name: 'View schedule', nth: 1 });
    expect(step('click "Item #2"')).toEqual({ kind: 'click', name: 'Item #2' });
    expect(step('fill "Rate (%)" #2 6.5')).toEqual({ kind: 'fill', label: 'Rate (%)', nth: 2, value: '6.5' });
    expect(step('select Label #3 Bull')).toEqual({ kind: 'select', label: 'Label', nth: 3, option: 'Bull' });
    expect(step('fill Note "#2"')).toEqual({ kind: 'fill', label: 'Note', value: '#2' });
    expect(error('click Save #0')).toMatch(/#1/);
    expect(error('fill Amount #2')).toMatch(/fill <label> \[#n\] <value>/);
  });

  it('reads drop as a label and one or more files', () => {
    expect(step('drop "Transactions PDF or CSV" a.csv "my statement.pdf"')).toEqual({
      kind: 'drop',
      label: 'Transactions PDF or CSV',
      files: ['a.csv', 'my statement.pdf'],
    });
    expect(error('drop Import')).toMatch(/drop \[--drag\] <label> \[#n\] <file\.\.\.>/);
    expect(step('drop Import #2 a.csv')).toEqual({ kind: 'drop', label: 'Import', nth: 2, files: ['a.csv'] });
  });

  it('reads press as one key or chord', () => {
    expect(step('press Enter')).toEqual({ kind: 'press', key: 'Enter' });
    expect(step('press Shift+Tab')).toEqual({ kind: 'press', key: 'Shift+Tab' });
    expect(error('press Shift Tab')).toMatch(/one key/);
  });

  it('reads snapshot, screenshot, resize, theme, console and reload', () => {
    expect(step('snapshot')).toEqual({ kind: 'snapshot', scope: 'focus' });
    expect(step('snapshot full')).toEqual({ kind: 'snapshot', scope: 'full' });
    expect(step('screenshot spending.png')).toEqual({ kind: 'screenshot', file: 'spending.png', full: false });
    expect(step('screenshot "dark mode.jpg" full')).toEqual({ kind: 'screenshot', file: 'dark mode.jpg', full: true });
    expect(step('resize 390x844')).toEqual({ kind: 'resize', width: 390, height: 844 });
    expect(step('theme dark')).toEqual({ kind: 'theme', scheme: 'dark' });
    expect(step('console')).toEqual({ kind: 'console' });
    expect(step('reload')).toEqual({ kind: 'reload' });
    expect(error('snapshot everything')).toMatch(/snapshot, snapshot full, snapshot in/);
    expect(error('screenshot spending.gif')).toMatch(/\.png/);
    expect(error('resize big')).toMatch(/390x844/);
    expect(error('resize 10x10')).toMatch(/between/);
    expect(error('theme blue')).toMatch(/light\|dark/);
    expect(error('console now')).toMatch(/no arguments/);
  });

  it('reads db as one SELECT and refuses anything else before the run starts', () => {
    expect(step("db SELECT name FROM accounts WHERE type = 'checking'")).toEqual({
      kind: 'db',
      sql: "SELECT name FROM accounts WHERE type = 'checking'",
    });
    expect(step('db "SELECT count(*) FROM transactions"')).toEqual({
      kind: 'db',
      sql: 'SELECT count(*) FROM transactions',
    });
    expect(error('db DELETE FROM accounts')).toMatch(/only reads/);
    expect(error('db SELECT 1; DROP TABLE accounts')).toMatch(/one statement/);
  });

  it('names an unknown step, suggests the closest one, and points at help', () => {
    expect(error('clik Save')).toMatch(/^clik is not a step\. Did you mean click\?[\s\S]*help/);
    expect(error('evaluate document.title')).toMatch(/^evaluate is not a step\./);
    expect(error('   ')).toMatch(/empty/);
  });

  it('refuses a quote that is never closed', () => {
    expect(error('fill "Monthly budget 500')).toMatch(/quote/);
  });

  it('offers no step that runs arbitrary code', () => {
    const names = STEP_GUIDE.map((g) => g.name);
    for (const banned of ['eval', 'evaluate', 'js', 'script', 'run', 'exec']) {
      expect(names).not.toContain(banned);
    }
  });

  it('documents every step it parses', () => {
    for (const guide of STEP_GUIDE) {
      expect(guide.usage.startsWith(guide.name)).toBe(true);
      expect(guide.does).toMatch(/\.$/);
      expect(guide.does).not.toMatch(/!/);
    }
  });
});

describe('parseStep, the steps added in round 2', () => {
  it('reads type and clear like fill', () => {
    expect(step('type "balance for Partner Savings" 2000')).toEqual({ kind: 'type', label: 'balance for Partner Savings', text: '2000' });
    expect(step('type Note #2 hello there')).toEqual({ kind: 'type', label: 'Note', nth: 2, text: 'hello there' });
    expect(step('clear "balance for Joint Checking"')).toEqual({ kind: 'clear', label: 'balance for Joint Checking' });
    expect(step('clear Amount #3')).toEqual({ kind: 'clear', label: 'Amount', nth: 3 });
    expect(error('type Note')).toMatch(/type <label> \[#n\] <text>/);
    expect(error('clear')).toMatch(/clear <label> \[#n\]/);
  });

  it('reads the state checks with a name or a label', () => {
    expect(step('expect-checked Flip signs')).toEqual({ kind: 'expect-checked', name: 'Flip signs' });
    expect(step('expect-unchecked "Include LAKESIDE BOOKS" #1')).toEqual({ kind: 'expect-unchecked', name: 'Include LAKESIDE BOOKS', nth: 1 });
    expect(step('expect-disabled Commit (0 rows)')).toEqual({ kind: 'expect-disabled', name: 'Commit (0 rows)' });
    expect(step('expect-enabled Save')).toEqual({ kind: 'expect-enabled', name: 'Save' });
    expect(step('expect-value "balance for Partner Savings" 12000')).toEqual({
      kind: 'expect-value',
      label: 'balance for Partner Savings',
      value: '12000',
    });
    expect(step('expect-value Note ""')).toEqual({ kind: 'expect-value', label: 'Note', value: '' });
    expect(step('expect-empty "value for Sample Home"')).toEqual({ kind: 'expect-empty', label: 'value for Sample Home' });
    expect(error('expect-checked')).toMatch(/expect-checked <name> \[#n\]/);
    expect(error('expect-value Note')).toMatch(/expect-value <label> \[#n\] <value>/);
  });

  it('reads expect-contrast with an optional ratio from 1 to 21', () => {
    expect(step('expect-contrast "Enter a number"')).toEqual({ kind: 'expect-contrast', text: 'Enter a number' });
    expect(step('expect-contrast "Enter a number" 7:1')).toEqual({ kind: 'expect-contrast', text: 'Enter a number', ratio: 7 });
    expect(step('expect-contrast Saved 4.5:1')).toEqual({ kind: 'expect-contrast', text: 'Saved', ratio: 4.5 });
    expect(step('expect-contrast "Step 3"')).toEqual({ kind: 'expect-contrast', text: 'Step 3' });
    expect(step('expect-contrast 2026')).toEqual({ kind: 'expect-contrast', text: '2026' });
    expect(error('expect-contrast Total 30:1')).toMatch(/between 1:1 and 21:1/);
    expect(error('expect-contrast')).toMatch(/expect-contrast <text> \[ratio:1\]/);
  });

  it('reads expect-no-sideways-scroll with nothing after it', () => {
    expect(step('expect-no-sideways-scroll')).toEqual({ kind: 'expect-no-sideways-scroll' });
    expect(error('expect-no-sideways-scroll main')).toMatch(/no arguments/);
  });

  it('reads x2 after a click name as two fast clicks, and refuses other counts', () => {
    expect(step('click Save x2')).toEqual({ kind: 'click', name: 'Save', times: 2 });
    expect(step('click "View schedule" #2 x3')).toEqual({ kind: 'click', name: 'View schedule', nth: 2, times: 3 });
    expect(step('click "Multiply x2"')).toEqual({ kind: 'click', name: 'Multiply x2' });
    expect(error('click Save x1')).toMatch(/2 to 5 times/);
    expect(error('click Save x9')).toMatch(/2 to 5 times/);
  });

  it('reads drop --drag as real drag-and-drop on the named area', () => {
    expect(step('drop --drag "Import transactions" a.pdf')).toEqual({ kind: 'drop', label: 'Import transactions', files: ['a.pdf'], drag: true });
    expect(step('drop --drag Import #2 a.csv b.csv')).toEqual({ kind: 'drop', label: 'Import', nth: 2, files: ['a.csv', 'b.csv'], drag: true });
    expect(error('drop --drag Import')).toMatch(/at least one file/);
  });

  it('ends any step that points at something with in and a quoted region', () => {
    expect(step('expect-text "Enter a number" in "Joint Checking"')).toEqual({ kind: 'expect-text', text: 'Enter a number', region: 'Joint Checking' });
    expect(step("click Save in 'Sample Home'")).toEqual({ kind: 'click', name: 'Save', region: 'Sample Home' });
    expect(step('click Save #2 x2 in "Sample Home"')).toEqual({ kind: 'click', name: 'Save', nth: 2, times: 2, region: 'Sample Home' });
    expect(step('snapshot in "Partner Savings"')).toEqual({ kind: 'snapshot', scope: 'focus', region: 'Partner Savings' });
    expect(step('fill "balance for X" 5 in "X"')).toEqual({ kind: 'fill', label: 'balance for X', value: '5', region: 'X' });
    expect(step('expect-checked "Flip signs" in "File 2 of 2"')).toEqual({ kind: 'expect-checked', name: 'Flip signs', region: 'File 2 of 2' });
    expect(step('expect-contrast "Enter a number" 3:1 in "Joint Checking"')).toEqual({
      kind: 'expect-contrast',
      text: 'Enter a number',
      ratio: 3,
      region: 'Joint Checking',
    });
    expect(step('drop --drag Import a.pdf in "Spending"')).toEqual({ kind: 'drop', label: 'Import', files: ['a.pdf'], drag: true, region: 'Spending' });
    expect(error('expect-text Saved in ""')).toMatch(/region after in is empty/);
    expect(error('snapshot full in "X"')).toMatch(/snapshot in/);
  });

  it('keeps text that holds the word in when the region is not quoted, or the text is', () => {
    expect(step('expect-text Sign in')).toEqual({ kind: 'expect-text', text: 'Sign in' });
    expect(step('expect-text Log in to Cairn')).toEqual({ kind: 'expect-text', text: 'Log in to Cairn' });
    expect(step('expect-text "Signed in"')).toEqual({ kind: 'expect-text', text: 'Signed in' });
    expect(step('click Save in Sample')).toEqual({ kind: 'click', name: 'Save in Sample' });
  });

  it('gives db, open and screenshot no region, so the word in stays in their text', () => {
    expect(step(`db "SELECT name FROM accounts WHERE id IN (1, 2)"`)).toEqual({ kind: 'db', sql: 'SELECT name FROM accounts WHERE id IN (1, 2)' });
    expect(step('open "Sign in"')).toEqual({ kind: 'open', target: 'Sign in' });
  });

  it('marks the expectation steps, the only ones --keep-going lets the run pass over', () => {
    expect([...EXPECTATION_STEPS].sort()).toEqual(
      [
        'expect-checked',
        'expect-contrast',
        'expect-db',
        'expect-disabled',
        'expect-empty',
        'expect-enabled',
        'expect-no-console-errors',
        'expect-no-console-warnings',
        'expect-no-sideways-scroll',
        'expect-one-main-area',
        'expect-no-text',
        'expect-rows',
        'expect-same-rows',
        'expect-text',
        'expect-unchecked',
        'expect-url',
        'expect-value',
        'expect-whole-values',
      ].sort(),
    );
    expect(isExpectation(step('expect-text Saved'))).toBe(true);
    for (const line of ['click Save', 'fill A 1', 'type A 1', 'select A B', 'drop A a.csv', 'open spending', 'wait-text Saved', 'snapshot']) {
      expect(isExpectation(step(line)), line).toBe(false);
    }
  });
});

describe('parseStep refuses quoting slips instead of guessing', () => {
  it('refuses a text step whose quote is never closed', () => {
    expect(error('expect-no-text "Could not save')).toMatch(/quote is not closed/);
    expect(error('expect-text "Could not save')).toMatch(/quote is not closed/);
    expect(error('wait-text Saved "now')).toMatch(/quote is not closed/);
  });

  it('refuses quoted text followed by more words, such as a region that is not quoted', () => {
    expect(error('expect-no-text "Import failed" in Review')).toMatch(/more words follow[\s\S]*in "Review"/);
    expect(error(`expect-no-text 'Import failed' "x"`)).toMatch(/more words follow/);
    expect(error('expect-text "Import failed" now')).toMatch(/Quote the whole text/);
    expect(error('click "Save" changes')).toMatch(/more words follow/);
    expect(error("click 'Ray''s plan'")).toMatch(/more words follow/);
    expect(error('expect-text Total "12"')).toMatch(/Quote the whole text/);
  });

  it('still reads correctly written text steps', () => {
    expect(step('expect-no-text Import failed in "Review"')).toEqual({ kind: 'expect-no-text', text: 'Import failed', region: 'Review' });
    expect(step(`expect-no-text "He said 'no'"`)).toEqual({ kind: 'expect-no-text', text: "He said 'no'" });
    expect(step("expect-text Ray's plan")).toEqual({ kind: 'expect-text', text: "Ray's plan" });
    expect(step("db SELECT name FROM t WHERE a = 'x' AND b = 'it''s'")).toEqual({ kind: 'db', sql: "SELECT name FROM t WHERE a = 'x' AND b = 'it''s'" });
    expect(step(String.raw`db SELECT name FROM t WHERE path = 'C:\'`)).toEqual({ kind: 'db', sql: String.raw`SELECT name FROM t WHERE path = 'C:\'` });
  });

  it('refuses expect-no-text with an unquoted in that may be a region slip', () => {
    expect(error('expect-no-text Import failed in Review')).toMatch(/quote[\s\S]*in "Review"/i);
    expect(step('expect-no-text Sign in')).toEqual({ kind: 'expect-no-text', text: 'Sign in' });
  });

  it('reads full after quoted text as the whole page, sidebar included, and refuses it unquoted', () => {
    expect(step('expect-text "Net Worth" full')).toEqual({ kind: 'expect-text', text: 'Net Worth', full: true });
    expect(step('expect-no-text "Could not save" full')).toEqual({ kind: 'expect-no-text', text: 'Could not save', full: true });
    expect(error('expect-no-text Could not save full')).toMatch(/quote the text/i);
    expect(error('expect-text "Net Worth" full in "Primary"')).toMatch(/full or in/);
  });

  it('reads full after quoted text on wait-text too, and names it in the usage and in what the step does', () => {
    expect(step('wait-text "Saved" full')).toEqual({ kind: 'wait-text', text: 'Saved', full: true });
    const guide = STEP_GUIDE.find((g) => g.name === 'wait-text');
    expect(guide?.usage).toBe('wait-text <text> [full]');
    expect(guide?.does).toBe('Wait until the text is shown, up to --timeout; full after quoted text searches the sidebar and the page behind a modal dialog too.');
    expect(error('wait-text ""')).toBe('wait-text needs some text. Write it as: wait-text <text> [full]');
  });
});

describe('parseStep keeps screenshots inside the evidence folder', () => {
  it('takes a file name or a sub-folder', () => {
    expect(step('screenshot shots/monthly.png')).toEqual({ kind: 'screenshot', file: 'shots/monthly.png', full: false });
  });

  it('refuses a path that leaves the evidence folder', () => {
    expect(error('screenshot ../escape.png')).toMatch(/saved in the evidence folder/);
    expect(error('screenshot shots/../../escape.png')).toMatch(/saved in the evidence folder/);
    expect(error('screenshot /tmp/escape.png')).toMatch(/saved in the evidence folder/);
  });
});

describe('parseStep, expect-contrast ratios and counted clicks', () => {
  it('reads a ratio only when written as N:1, so text that ends in a number stays text', () => {
    expect(step('expect-contrast Step 3')).toEqual({ kind: 'expect-contrast', text: 'Step 3' });
    expect(step('expect-contrast Total 2026')).toEqual({ kind: 'expect-contrast', text: 'Total 2026' });
    expect(error('expect-contrast "Big grey" 4.5')).toMatch(/4\.5:1/);
  });

  it('reads expect-no-console-errors with nothing after it', () => {
    expect(step('expect-no-console-errors')).toEqual({ kind: 'expect-no-console-errors' });
    expect(error('expect-no-console-errors now')).toMatch(/no arguments/);
  });

  it('reads expect-no-console-warnings with nothing after it, as an expectation, and says what it does', () => {
    expect(step('expect-no-console-warnings')).toEqual({ kind: 'expect-no-console-warnings' });
    expect(error('expect-no-console-warnings now')).toBe('expect-no-console-warnings takes no arguments. Write it as: expect-no-console-warnings');
    expect(isExpectation(step('expect-no-console-warnings'))).toBe(true);
    const guide = STEP_GUIDE.find((g) => g.name === 'expect-no-console-warnings');
    expect(guide?.usage).toBe('expect-no-console-warnings');
    expect(guide?.does).toBe('Check that the app has logged no console warnings so far, leaving out the known browser-shim noise; errors are for expect-no-console-errors.');
  });
});

describe('parseStep, the main area', () => {
  it('reads expect-one-main-area with nothing after it, as an expectation, and says what it does', () => {
    expect(step('expect-one-main-area')).toEqual({ kind: 'expect-one-main-area' });
    expect(error('expect-one-main-area main')).toBe('expect-one-main-area takes no arguments. Write it as: expect-one-main-area');
    expect(isExpectation(step('expect-one-main-area'))).toBe(true);
    const guide = STEP_GUIDE.find((g) => g.name === 'expect-one-main-area');
    expect(guide?.usage).toBe('expect-one-main-area');
    expect(guide?.does).toBe('Check that the page has exactly one main area and that the loading screen, when it is up, lies inside it.');
    expect(groupStepArgs(['open', 'update-balance', 'expect-one-main-area', 'expect-no-console-warnings'])).toEqual({
      ok: true,
      lines: ['open update-balance', 'expect-one-main-area', 'expect-no-console-warnings'],
    });
  });
});

describe('parseStep, holding requests', () => {
  it('reads hold-requests with a part of an address, quoted or not, and release-requests with nothing after it; neither is an expectation', () => {
    expect(step('hold-requests /src/pages/setup/SetupWizard.tsx')).toEqual({ kind: 'hold-requests', text: '/src/pages/setup/SetupWizard.tsx' });
    expect(step('hold-requests "SetupWizard.tsx?t=1"')).toEqual({ kind: 'hold-requests', text: 'SetupWizard.tsx?t=1' });
    expect(step('release-requests')).toEqual({ kind: 'release-requests' });
    expect(isExpectation(step('hold-requests /src/pages/NotFound.tsx'))).toBe(false);
    expect(isExpectation(step('release-requests'))).toBe(false);
  });

  it('refuses hold-requests with no text or with a space in it, and release-requests with anything after it', () => {
    expect(error('hold-requests')).toBe('hold-requests needs a part of an address, such as /src/pages/setup/SetupWizard.tsx. Write it as: hold-requests <part of address>');
    expect(error('hold-requests ""')).toBe('hold-requests needs a part of an address, such as /src/pages/setup/SetupWizard.tsx. Write it as: hold-requests <part of address>');
    expect(error('hold-requests "Setup Wizard"')).toBe(
      'hold-requests takes one part of an address with no space in it, such as /src/pages/setup/SetupWizard.tsx (got "Setup Wizard"); an address holds a space as %20.',
    );
    expect(error('release-requests now')).toBe('release-requests takes no arguments. Write it as: release-requests');
  });

  it('says what each step does in the guide', () => {
    expect(STEP_GUIDE.find((g) => g.name === 'hold-requests')).toEqual({
      name: 'hold-requests',
      usage: 'hold-requests <part of address>',
      does: 'Hold every request the page makes to the dev server whose address holds the text, so a step can look at the screen shown while that code loads; it lasts until release-requests or the end of the run.',
    });
    expect(STEP_GUIDE.find((g) => g.name === 'release-requests')).toEqual({
      name: 'release-requests',
      usage: 'release-requests',
      does: 'Let the held requests go on, end every hold and wait for the page to settle; it fails when nothing was held.',
    });
  });

  it('groups a command line that holds before the first open', () => {
    expect(groupStepArgs(['hold-requests', '/src/pages/setup/SetupWizard.tsx', 'open', '/setup', 'release-requests'])).toEqual({
      ok: true,
      lines: ['hold-requests /src/pages/setup/SetupWizard.tsx', 'open /setup', 'release-requests'],
    });
  });
});

describe('parseStep, database expectations and named evidence', () => {
  it('reads expect-db with the value first, then the SELECT', () => {
    expect(step('expect-db 12000 SELECT total_value FROM accounts WHERE id = 1')).toEqual({ kind: 'expect-db', expected: '12000', sql: 'SELECT total_value FROM accounts WHERE id = 1' });
    expect(step(`expect-db "Joint Checking" SELECT name FROM accounts WHERE id = 1`)).toEqual({ kind: 'expect-db', expected: 'Joint Checking', sql: 'SELECT name FROM accounts WHERE id = 1' });
    expect(step('expect-db null SELECT note FROM accounts WHERE id = 1')).toEqual({ kind: 'expect-db', expected: null, sql: 'SELECT note FROM accounts WHERE id = 1' });
    expect(step('expect-db "null" SELECT note FROM accounts')).toEqual({ kind: 'expect-db', expected: 'null', sql: 'SELECT note FROM accounts' });
    expect(error('expect-db SELECT count(*) FROM transactions = 4')).toMatch(/takes the value first, then the SELECT, such as: expect-db 4 SELECT count\(\*\) FROM transactions/);
    expect(error('expect-db 4')).toMatch(/expect-db <value> <SELECT \.\.\.>/);
    expect(error('expect-db 4 DELETE FROM transactions')).toMatch(/only reads/);
    expect(isExpectation(step('expect-db 4 SELECT 1'))).toBe(true);
  });

  it('reads expect-rows with a count, then the SELECT', () => {
    expect(step("expect-rows 0 SELECT 1 FROM transactions WHERE amount = 0")).toEqual({ kind: 'expect-rows', count: 0, sql: 'SELECT 1 FROM transactions WHERE amount = 0' });
    expect(error('expect-rows four SELECT 1')).toMatch(/expect-rows takes a whole number of rows first/);
    expect(error('expect-rows 2')).toMatch(/expect-rows <n> <SELECT \.\.\.>/);
    expect(isExpectation(step('expect-rows 1 SELECT 1'))).toBe(true);
  });

  it('reads expect-same-rows with a db step name or number, and an optional SELECT', () => {
    expect(step('expect-same-rows balances-before')).toEqual({ kind: 'expect-same-rows', ref: 'balances-before' });
    expect(step('expect-same-rows 3')).toEqual({ kind: 'expect-same-rows', ref: 3 });
    expect(step('expect-same-rows before SELECT name FROM accounts')).toEqual({ kind: 'expect-same-rows', ref: 'before', sql: 'SELECT name FROM accounts' });
    expect(error('expect-same-rows')).toMatch(/expect-same-rows <db step name or number> \[SELECT \.\.\.\]/);
    expect(error('expect-same-rows Before')).toMatch(/lower-case letters, digits and dashes/);
    expect(isExpectation(step('expect-same-rows 3'))).toBe(true);
  });

  it('names a db or snapshot step with as, so its file keeps its name when steps are added', () => {
    expect(step('db as balances-before SELECT name FROM accounts')).toEqual({ kind: 'db', name: 'balances-before', sql: 'SELECT name FROM accounts' });
    expect(step('snapshot as before-save')).toEqual({ kind: 'snapshot', scope: 'focus', name: 'before-save' });
    expect(step('snapshot as whole full')).toEqual({ kind: 'snapshot', scope: 'full', name: 'whole' });
    expect(step('snapshot as card in "Joint Checking"')).toEqual({ kind: 'snapshot', scope: 'focus', region: 'Joint Checking', name: 'card' });
    expect(error('db as Before SELECT 1')).toMatch(/lower-case letters, digits and dashes/);
    expect(error('db as before')).toMatch(/db needs a SELECT after the name/);
  });
});

describe('parseStep, expect-whole-values', () => {
  it('takes no argument or a region, and is an expectation', () => {
    expect(step('expect-whole-values')).toEqual({ kind: 'expect-whole-values' });
    expect(step('expect-whole-values in "Review transactions"')).toEqual({ kind: 'expect-whole-values', region: 'Review transactions' });
    expect(error('expect-whole-values please')).toMatch(/takes nothing, or in "<region>"/);
    expect(isExpectation(step('expect-whole-values'))).toBe(true);
  });
});

describe('parseStep, names', () => {
  it('takes nothing, full, or a region, and is not an expectation', () => {
    expect(step('names')).toEqual({ kind: 'names', scope: 'focus' });
    expect(step('names full')).toEqual({ kind: 'names', scope: 'full' });
    expect(step('names in "Review transactions"')).toEqual({ kind: 'names', scope: 'focus', region: 'Review transactions' });
    expect(error('names buttons')).toMatch(/names takes nothing, the word full, or in "<region>"/);
    expect(isExpectation(step('names'))).toBe(false);
  });
});

describe('parseStep, delay-writes', () => {
  it('reads a delay in milliseconds, 0 to end it, within the cap', () => {
    expect(step('delay-writes 1500')).toEqual({ kind: 'delay-writes', ms: 1500 });
    expect(step('delay-writes 0')).toEqual({ kind: 'delay-writes', ms: 0 });
    expect(error('delay-writes')).toMatch(/delay-writes needs a number of milliseconds[\s\S]*delay-writes <ms>/);
    expect(error('delay-writes 1.5s')).toMatch(/whole number of milliseconds/);
    expect(error('delay-writes 30001')).toMatch(/from 0 to 30000/);
    expect(isExpectation(step('delay-writes 10'))).toBe(false);
  });
});

describe('misspeltStep', () => {
  it('names the step one dropped, added or swapped letter away', () => {
    expect(misspeltStep('clik')).toBe('click');
    expect(misspeltStep('snapshto')).toBe('snapshot');
    expect(misspeltStep('expect-txt')).toBe('expect-text');
    expect(misspeltStep('screnshot')).toBe('screenshot');
    expect(misspeltStep('relaod')).toBe('reload');
  });

  it('leaves ordinary words, step words and endings alone', () => {
    for (const word of ['file', 'clock', 'full', 'dark', 'light', 'in', 'clicks', 'opened', 'types', 'selected', 'Save', 'Open', 'spending', 'x2', '#2', 'a.csv', '--drag']) {
      expect(misspeltStep(word), word).toBe(null);
    }
  });

  it('finds misspelt step words inside a line', () => {
    expect(misspeltWordsIn('spending clik Save')).toEqual(['clik is not a step. Did you mean click?']);
    expect(misspeltWordsIn('"spending clik" Save')).toEqual([]);
  });
});

describe('groupStepArgs', () => {
  it('starts a new step at every step name and joins the words after it', () => {
    expect(groupStepArgs(['open', 'spending', 'snapshot', 'screenshot', 's.png'])).toEqual({
      ok: true,
      lines: ['open spending', 'snapshot', 'screenshot s.png'],
    });
  });

  it('keeps a whole quoted step as one step', () => {
    expect(groupStepArgs(['open spending', 'expect-text Whole Foods', 'click Open console'])).toEqual({
      ok: true,
      lines: ['open spending', 'expect-text Whole Foods', 'click Open console'],
    });
  });

  it('keeps the boundary of a quoted argument by quoting it again', () => {
    const grouped = groupStepArgs(['fill', 'Monthly budget', '500', 'db', "SELECT * FROM t WHERE a = 'x'"]);
    expect(grouped).toEqual({
      ok: true,
      lines: ['fill "Monthly budget" 500', `db "SELECT * FROM t WHERE a = 'x'"`],
    });
    if (!grouped.ok) return;
    expect(grouped.lines.map(step)).toEqual([
      { kind: 'fill', label: 'Monthly budget', value: '500' },
      { kind: 'db', sql: "SELECT * FROM t WHERE a = 'x'" },
    ]);
  });

  it('reports a misspelt step word as itself instead of folding it into the step before it', () => {
    const grouped = groupStepArgs(['open', 'spending', 'clik', 'Save']);
    expect(grouped.ok).toBe(false);
    if (grouped.ok) return;
    expect(grouped.error).toMatch(/^clik is not a step\. Did you mean click\?/);
    expect(grouped.error).toMatch(/"open spending clik"/);
    const first = groupStepArgs(['clik', 'Save']);
    expect(!first.ok && first.error).toMatch(/^clik is not a step\. Did you mean click\?/);
  });

  it('takes a separate in and the argument after it as the region, quoted', () => {
    expect(groupStepArgs(['expect-text', 'Enter a number', 'in', 'Joint Checking', 'click', 'Save', 'in', 'Spending'])).toEqual({
      ok: true,
      lines: ['expect-text "Enter a number" in "Joint Checking"', 'click Save in "Spending"'],
    });
    expect(groupStepArgs(['expect-text', 'Sign', 'in', 'snapshot'])).toEqual({ ok: true, lines: ['expect-text Sign in', 'snapshot'] });
    expect(groupStepArgs(['db', 'SELECT', '1', 'in', 'x'])).toEqual({ ok: true, lines: ['db SELECT 1 in x'] });
  });

  it('keeps --drag and x2 as words of their step', () => {
    expect(groupStepArgs(['drop', '--drag', 'Import transactions', 'a.pdf', 'click', 'Save', 'x2'])).toEqual({
      ok: true,
      lines: ['drop --drag "Import transactions" a.pdf', 'click Save x2'],
    });
  });

  it('refuses words that come before any step name', () => {
    const grouped = groupStepArgs(['spending', 'open', 'x']);
    expect(grouped.ok).toBe(false);
    if (grouped.ok) return;
    expect(grouped.error).toMatch(/"spending"[\s\S]*step name/);
  });
});

describe('parseStepFile', () => {
  it('reads one step per line and skips blank lines and lines starting with #', () => {
    expect(parseStepFile('# a scenario\nopen spending\n\n  snapshot  \n# end\n')).toEqual(['open spending', 'snapshot']);
  });
});
