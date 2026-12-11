export type SelectCheck = { ok: true; sql: string } | { ok: false; reason: string };

const CLOSERS: Readonly<Record<string, string>> = { "'": "'", '"': '"', '`': '`', '[': ']' };

const ASK = 'Give one read-only statement that starts with SELECT, such as: db SELECT name FROM accounts';

interface Statement {
  start: number;
  end: number;
}

type Scan = { ok: true; statements: Statement[] } | { ok: false; unclosed: string };

function quotedEnd(sql: string, open: number): number {
  const closer = CLOSERS[sql[open]];
  let j = open + 1;
  while (j < sql.length) {
    if (sql[j] === closer) {
      if (closer !== ']' && sql[j + 1] === closer) {
        j += 2;
        continue;
      }
      return j;
    }
    j += 1;
  }
  return -1;
}

function describeUnclosed(open: string): string {
  if (open === '[') return 'a [bracketed name';
  if (open === "'") return 'a quoted text';
  return `a ${open}quoted${open} name`;
}

function scan(sql: string): Scan {
  const statements: Statement[] = [];
  let start = -1;
  let last = -1;
  let i = 0;
  const close = () => {
    if (start !== -1) statements.push({ start, end: last + 1 });
    start = -1;
    last = -1;
  };
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      const stop = sql.indexOf('\n', i);
      i = stop === -1 ? sql.length : stop + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const stop = sql.indexOf('*/', i + 2);
      if (stop === -1) return { ok: false, unclosed: 'a /* comment' };
      i = stop + 2;
      continue;
    }
    if (ch === ';') {
      close();
      i += 1;
      continue;
    }
    if (CLOSERS[ch] !== undefined) {
      const stop = quotedEnd(sql, i);
      if (stop === -1) return { ok: false, unclosed: describeUnclosed(ch) };
      if (start === -1) start = i;
      last = stop;
      i = stop + 1;
      continue;
    }
    if (!/\s/.test(ch)) {
      if (start === -1) start = i;
      last = i;
    }
    i += 1;
  }
  close();
  return { ok: true, statements };
}

export function checkSelectOnly(input: string): SelectCheck {
  const result = scan(input);
  if (!result.ok) {
    return { ok: false, reason: `The query has ${result.unclosed} that is not closed. ${ASK}` };
  }
  if (result.statements.length === 0) {
    return { ok: false, reason: `The query is empty. ${ASK}` };
  }
  if (result.statements.length > 1) {
    return { ok: false, reason: `The query holds more than one statement, and db runs exactly one statement. ${ASK}` };
  }
  const { start, end } = result.statements[0];
  const statement = input.slice(start, end);
  const firstWord = (statement.match(/^[A-Za-z_]+/)?.[0] ?? statement.slice(0, 12)).toUpperCase();
  if (firstWord === 'WITH') {
    return {
      ok: false,
      reason:
        'The query starts with WITH, which can lead into a write, so db does not accept it. Rewrite it to start the query with SELECT, with a subquery in place of the WITH clause.',
    };
  }
  if (firstWord !== 'SELECT') {
    return { ok: false, reason: `The query starts with ${firstWord}, and db only reads. ${ASK}` };
  }
  return { ok: true, sql: statement };
}
