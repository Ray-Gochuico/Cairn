import { describe, expect, it } from 'vitest';
import { checkSelectOnly } from '../../scripts/drive/select-guard';

const accepted = (sql: string) => {
  const result = checkSelectOnly(sql);
  if (!result.ok) throw new Error(`expected "${sql}" to pass, got: ${result.reason}`);
  return result.sql;
};

const refusal = (sql: string) => {
  const result = checkSelectOnly(sql);
  if (result.ok) throw new Error(`expected "${sql}" to be refused`);
  return result.reason;
};

describe('checkSelectOnly', () => {
  it('accepts one SELECT in any case and hands back the statement without its trailing semicolon', () => {
    expect(accepted('SELECT name FROM accounts')).toBe('SELECT name FROM accounts');
    expect(accepted('  select count(*) from transactions;  ')).toBe('select count(*) from transactions');
    expect(accepted('Select 1;\n-- done\n')).toBe('Select 1');
  });

  it('accepts semicolons, keywords and comment markers inside literals and quoted names', () => {
    expect(accepted(`SELECT * FROM accounts WHERE name = 'a; DROP TABLE accounts'`)).toContain('DROP TABLE');
    expect(accepted(`SELECT "weird;name" FROM t WHERE note = 'it''s -- fine'`)).toContain(`it''s -- fine`);
    expect(accepted('SELECT [semi;colon], `back;tick` FROM t')).toContain('back;tick');
  });

  it('accepts leading comments before the SELECT', () => {
    expect(accepted('/* the merchants */ -- line\nSELECT merchant FROM transactions')).toBe(
      'SELECT merchant FROM transactions',
    );
  });

  it('refuses an empty query', () => {
    expect(refusal('')).toMatch(/empty/);
    expect(refusal('  ;  -- nothing')).toMatch(/empty/);
  });

  it('refuses statements that are not SELECT, naming the first word', () => {
    expect(refusal('DELETE FROM accounts')).toMatch(/DELETE/);
    expect(refusal('update accounts set name = 1')).toMatch(/UPDATE/);
    expect(refusal('PRAGMA table_info(accounts)')).toMatch(/PRAGMA/);
    expect(refusal('INSERT INTO t SELECT 1')).toMatch(/INSERT/);
    expect(refusal('ATTACH DATABASE x AS y')).toMatch(/ATTACH/);
  });

  it('refuses WITH, because a WITH clause can lead into a write', () => {
    expect(refusal('WITH x AS (SELECT 1) DELETE FROM accounts')).toMatch(/WITH/);
    expect(refusal('WITH x AS (SELECT 1) SELECT * FROM x')).toMatch(/start the query with SELECT/);
  });

  it('refuses a second statement after the SELECT', () => {
    expect(refusal('SELECT 1; DROP TABLE accounts')).toMatch(/one statement/);
    expect(refusal('SELECT 1; SELECT 2')).toMatch(/one statement/);
  });

  it('refuses an unclosed literal or comment instead of guessing where it ends', () => {
    expect(refusal("SELECT 'open")).toMatch(/not closed/);
    expect(refusal('SELECT 1 /* open')).toMatch(/not closed/);
    expect(refusal('SELECT "open')).toMatch(/not closed/);
    expect(refusal('SELECT [open')).toMatch(/not closed/);
  });

  it('says what to do next in every refusal', () => {
    for (const sql of ['', 'DELETE FROM t', 'SELECT 1; SELECT 2', "SELECT 'x", 'WITH a AS (SELECT 1) SELECT 1']) {
      expect(refusal(sql)).toMatch(/SELECT/);
    }
  });
});
