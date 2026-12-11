import { describe, expect, it } from 'vitest';
import { STEP_GUIDE, groupStepArgs, parseStep, parseStepFile, type Step } from '../../scripts/drive/steps';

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
    expect(error('open')).toMatch(/open <feature id or \/route>/);
    expect(error('open Spending Page')).toMatch(/feature id/);
  });

  it('takes the rest of the line as the name or text, with or without quotes', () => {
    expect(step('click Save changes')).toEqual({ kind: 'click', name: 'Save changes' });
    expect(step('click "Save changes"')).toEqual({ kind: 'click', name: 'Save changes' });
    expect(step("click 'Ray''s plan'")).toEqual({ kind: 'click', name: "'Ray''s plan'" });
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
    expect(error('drop Import')).toMatch(/drop <label> \[#n\] <file\.\.\.>/);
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
    expect(error('snapshot everything')).toMatch(/snapshot \[full\]/);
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
    expect(error('clik Save')).toMatch(/Unknown step "clik"[\s\S]*click[\s\S]*help/);
    expect(error('evaluate document.title')).toMatch(/Unknown step "evaluate"/);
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
