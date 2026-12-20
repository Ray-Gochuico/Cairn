import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles, lineNumberOf, stripComments } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const THE_CHECK = 'src/lib/import/dates.ts';

const ANOTHER_WAY =
  /\\d\{4\}|\[0-9\]\{4\}|\bnew Date\b|\bDate\.(?:parse|UTC)\b|\.(?:date|datetime)\(|\bz\.iso\b|\bparseISO\b/g;

const DATE_CELL = /\braw\.(\w*date|\w+_at|vesting_schedule_json)\b/g;

function dateTestsOutsideTheCheck(file: string, source: string): string[] {
  const code = stripComments(source);
  return [...code.matchAll(ANOTHER_WAY)].map((m) => `${file}:${lineNumberOf(code, m.index)} ${m[0]}`);
}

function dateCellsWithoutTheCheck(file: string, source: string): string[] {
  const code = stripComments(source);
  const cells = [...new Set([...code.matchAll(DATE_CELL)].map((m) => m[1]))];
  const checks = [...code.matchAll(/\bimportDateError\(/g)].length;
  return cells.length > checks ? [`${file}: ${cells.join(', ')}`] : [];
}

async function scan(find: (file: string, source: string) => string[]): Promise<string[]> {
  const files = await collectSourceFiles(path.join(ROOT, 'src/lib/import'));
  return files
    .map((file) => path.relative(ROOT, file))
    .filter((file) => file !== THE_CHECK)
    .sort()
    .flatMap((file) => find(file, readFileSync(path.join(ROOT, file), 'utf8')));
}

describe('a date in an imported file is tested in one place', () => {
  it('no other file in src/lib/import tests what a date looks like', async () => {
    expect(
      await scan(dateTestsOutsideTheCheck),
      `use importDateError from ${THE_CHECK}, which also refuses a day that does not exist`,
    ).toEqual([]);
  });

  it('every date column a validator reads goes through it', async () => {
    expect(
      await scan(dateCellsWithoutTheCheck),
      `pass each of these cells to importDateError from ${THE_CHECK}`,
    ).toEqual([]);
  });

  it.each([
    'const ISO_DATE_RE = /^\\d{4}-\\d{2}-\\d{2}$/;',
    'const looksRight = /^[0-9]{4}-/.test(cell);',
    'const day = new Date(`${cell}T00:00:00Z`);',
    'if (Number.isNaN(Date.parse(cell))) return;',
    'const Row = z.object({ date: z.string().date() });',
    'const Row = z.object({ date: z.iso.date() });',
  ])('names the file that holds: %s', (line) => {
    expect(dateTestsOutsideTheCheck('src/lib/import/validators/new.ts', `\n${line}\n`)[0]).toMatch(
      /^src\/lib\/import\/validators\/new\.ts:2 /,
    );
  });

  it('names the date cell a validator reads without it', () => {
    const source = 'const a = importDateError(raw.sold_date);\nconst b = raw.settled_at;';
    expect(dateCellsWithoutTheCheck('src/lib/import/validators/new.ts', source)).toEqual([
      'src/lib/import/validators/new.ts: sold_date, settled_at',
    ]);
    expect(
      dateCellsWithoutTheCheck('src/lib/import/validators/new.ts', `${source}\nimportDateError(b);`),
    ).toEqual([]);
  });
});
