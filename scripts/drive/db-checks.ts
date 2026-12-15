export type Row = Record<string, unknown>;

export function showValue(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

export const showExpected = (expected: string | null): string => (expected === null ? 'null' : /^-?\d+(\.\d+)?$/.test(expected) ? expected : JSON.stringify(expected));

export type OneValue = { ok: true; value: unknown } | { ok: false; problem: string };

export function oneValue(columns: readonly string[], rows: readonly Row[]): OneValue {
  if (rows.length !== 1) return { ok: false, problem: `gave ${rows.length} rows, not one` };
  if (columns.length !== 1) return { ok: false, problem: `gave ${columns.length} columns (${columns.join(', ')}), not one` };
  return { ok: true, value: rows[0][columns[0]] };
}

const NUMBER = /^-?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;

export function sameValue(actual: unknown, expected: string | null): boolean {
  if (expected === null) return actual === null || actual === undefined;
  if (actual === null || actual === undefined) return false;
  if (typeof actual === 'number') return NUMBER.test(expected.trim()) && Number(expected) === actual;
  return String(actual) === expected;
}

const rowText = (row: Row): string => JSON.stringify(row);

export function rowsDifference(now: readonly Row[], before: readonly Row[], limit = 5): string[] {
  const nowText = now.map(rowText);
  const beforeText = before.map(rowText);
  if (nowText.length === beforeText.length && nowText.every((text, i) => text === beforeText[i])) return [];
  const left = new Map<string, number>();
  for (const text of beforeText) left.set(text, (left.get(text) ?? 0) + 1);
  const added: string[] = [];
  for (const text of nowText) {
    const count = left.get(text) ?? 0;
    if (count > 0) left.set(text, count - 1);
    else added.push(text);
  }
  const gone = [...left].flatMap(([text, count]) => Array.from({ length: count }, () => text));
  const lines = [`${now.length} ${now.length === 1 ? 'row' : 'rows'} now, ${before.length} then`];
  for (const text of added.slice(0, limit)) lines.push(`new: ${text}`);
  if (added.length > limit) lines.push(`and ${added.length - limit} more new rows`);
  for (const text of gone.slice(0, limit)) lines.push(`gone: ${text}`);
  if (gone.length > limit) lines.push(`and ${gone.length - limit} more rows gone`);
  if (added.length === 0 && gone.length === 0) lines.push('the same rows in a different order');
  return lines;
}
