import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const SRC_DIR = path.resolve(__dirname, '..', '..', 'src');
const ALLOWED = 0;

let ts: typeof TS;

type Convert = (value: unknown) => unknown;

interface SetValueAsSite {
  line: number;
  convert: Convert | null;
}

function noValue(v: unknown): boolean {
  return v === null || v === undefined;
}

function compile(fnText: string): Convert | null {
  const js = ts.transpile(`(${fnText})`, { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None });
  try {
    const fn = new Function(`return ${js.trim().replace(/;$/, '')}`)() as unknown;
    return typeof fn === 'function' ? (fn as Convert) : null;
  } catch {
    return null;
  }
}

function sameFileFunctions(sf: TS.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (node: TS.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      out.set(node.name.text, node.getText(sf).replace(/^export\s+(default\s+)?/, ''));
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
      && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      out.set(node.name.text, node.initializer.getText(sf));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function setValueAsSites(source: string, fileName: string): SetValueAsSite[] {
  if (!source.includes('setValueAs')) return [];
  ts ??= createRequire(import.meta.url)('typescript') as typeof TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const helpers = sameFileFunctions(sf);
  const sites: SetValueAsSite[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText(sf) === 'setValueAs') {
      const init = node.initializer;
      const text = ts.isArrowFunction(init) || ts.isFunctionExpression(init)
        ? init.getText(sf)
        : ts.isIdentifier(init)
          ? helpers.get(init.text)
          : undefined;
      sites.push({
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        convert: text === undefined ? null : compile(text),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sites;
}

function run(convert: Convert, value: unknown): { ok: true; out: unknown } | { ok: false } {
  try {
    return { ok: true, out: convert(value) };
  } catch {
    return { ok: false };
  }
}

function trappedSetValueAs(source: string, fileName: string): number[] {
  return setValueAsSites(source, fileName)
    .filter((site) => {
      if (site.convert === null) return false;
      const fromEmpty = run(site.convert, '');
      const fromNull = run(site.convert, null);
      return fromEmpty.ok && noValue(fromEmpty.out) && (!fromNull.ok || !noValue(fromNull.out));
    })
    .map((site) => site.line);
}

describe('policy: a setValueAs that reads an emptied box as no value keeps a null default as null (v1.8.0 app-r10 D1)', () => {
  it('finds a setValueAs, inline or a same-file helper, that maps an empty box to null but null to a value, and nothing else', () => {
    const sample = [
      "const a = form.register('year', { setValueAs: (v) => (v === '' ? null : Number(v)) });",
      "const b = form.register('loan', { setValueAs: (v) => (v === '' || v === null ? null : Number(v)) });",
      "const c = form.register('rate', { setValueAs: toNumberOrNull });",
      "function toNumberOrNull(v: unknown) { return v === '' ? null : +v; }",
      "const d = form.register('amount', { setValueAs: (v) => (v === '' ? 0 : Number(v)) });",
      "const e = form.register('make', { setValueAs: (v) => (v === '' ? null : v) });",
      "const f = form.register('pct', { setValueAs: nullableNumber });",
      "const nullableNumber = (v: unknown) => (v === '' || v == null ? null : Number(v));",
      "// const g = form.register('x', { setValueAs: (v) => (v === '' ? null : Number(v)) });",
      "const h = form.register('code', { setValueAs: (v: unknown) => (typeof v === 'string' ? v.toUpperCase() : v) });",
      "const i = form.register('id', { setValueAs: (v) => (v === '' ? undefined : Number(v)) });",
    ].join('\n');
    expect(trappedSetValueAs(sample, 'sample.tsx')).toEqual([1, 3, 11]);
  });

  it(`src/ holds at most ${ALLOWED} setValueAs that turns a null default into a value`, async () => {
    const files = await collectSourceFiles(SRC_DIR, ['.tsx', '.ts']);
    const offenders: string[] = [];
    let judged = 0;
    for (const file of files) {
      const source = await readFile(file, 'utf8');
      judged += setValueAsSites(source, file).filter((site) => site.convert !== null).length;
      for (const line of trappedSetValueAs(source, file)) {
        offenders.push(`${path.relative(path.resolve(SRC_DIR, '..'), file)}:${line}`);
      }
    }
    expect(judged).toBeGreaterThan(0);
    const message = offenders.length === 0
      ? ''
      : 'A setValueAs reads an emptied box as null but turns null into a value:\n'
        + offenders.map((o) => `  ${o}`).join('\n')
        + '\nreact-hook-form runs a field\'s default value through setValueAs when the field registers, so an optional'
        + ' field whose default is null is held as Number(null) = 0 while its box shows nothing, and a bound such as'
        + ' min(1900) then refuses the save. Return null for null as well:'
        + " (v) => (v === '' || v === null ? null : Number(v)), as linkedLoanId in src/components/forms/VehicleForm.tsx does.";
    expect(offenders.length, message).toBeLessThanOrEqual(ALLOWED);
  });
});
