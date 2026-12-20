import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const RESOLVER = 'src/lib/city-standard-deduction.ts';
const CITY = /(?<![A-Za-z])city|City|CITY/;

let ts: typeof TS;

function parse(source: string, fileName: string): TS.SourceFile {
  ts ??= createRequire(import.meta.url)('typescript') as typeof TS;
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function scopeOf(node: TS.Node): TS.Node {
  let at = node.parent;
  while (at && !ts.isSourceFile(at) && !ts.isFunctionLike(at) && !ts.isBlock(at)) at = at.parent;
  return at ?? node.getSourceFile();
}

function encloses(scope: TS.Node, node: TS.Node): boolean {
  for (let at: TS.Node | undefined = node; at; at = at.parent) if (at === scope) return true;
  return false;
}

type Declared = { name: string; scope: TS.Node; from: TS.Node | undefined };

function declarationsOf(sf: TS.SourceFile): Declared[] {
  const out: Declared[] = [];
  const visit = (node: TS.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      out.push({ name: node.name.text, scope: scopeOf(node), from: node.initializer });
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
      const fn = node.parent;
      const call = fn.parent && ts.isCallExpression(fn.parent) ? fn.parent : undefined;
      out.push({ name: node.name.text, scope: fn, from: call?.expression });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function isCityRow(receiver: TS.Expression, declared: Declared[]): boolean {
  if (CITY.test(receiver.getText())) return true;
  let at: TS.Expression = receiver;
  while (ts.isNonNullExpression(at) || ts.isParenthesizedExpression(at)) at = at.expression;
  if (!ts.isIdentifier(at)) return false;
  const name = at.text;
  const inScope = declared.filter((d) => d.name === name && encloses(d.scope, receiver));
  const nearest = inScope.sort((a, b) => (encloses(a.scope, b.scope) ? 1 : -1))[0];
  return nearest?.from !== undefined && CITY.test(nearest.from.getText());
}

function cityDeductionReads(source: string, fileName: string): { line: number; text: string }[] {
  if (!source.includes('tandardDeduction')) return [];
  const sf = parse(source, fileName);
  const declared = declarationsOf(sf);
  const found: TS.Node[] = [];
  const visit = (node: TS.Node) => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'standardDeduction' && isCityRow(node.expression, declared)) {
      found.push(node);
    } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
      && node.argumentExpression.text === 'standardDeduction' && isCityRow(node.expression, declared)) {
      found.push(node);
    } else if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer
      && node.name.elements.some((e) => (e.propertyName ?? e.name).getText() === 'standardDeduction')
      && isCityRow(node.initializer, declared)) {
      found.push(node);
    } else if (ts.isCallExpression(node) && /standardDeduction/i.test(node.expression.getText())
      && node.arguments.some((a) => /^('CITY'|"CITY"|JurisdictionType\.CITY)$/.test(a.getText()))) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found.map((node) => ({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: node.getText(sf) }));
}

describe('policy: only cityStandardDeduction reads a city row\'s standard deduction (v1.8.0 app-r18 N6, C020)', () => {
  it('finds a city row\'s standardDeduction read by property, by key, by destructuring, through a variable or a callback over city rows, and a deduction lookup made for CITY, and nothing else', () => {
    const sample = [
      'function taxes(city, state, fed, tax, rules, rows, lookup, input, code, fs) {',
      '  const a = city?.standardDeduction ?? 0;',
      '  const b = state.standardDeduction + fed.standardDeduction;',
      "  const cityRule = rules.find((r) => r.jurisdictionType === 'CITY');",
      '  const c = cityRule.standardDeduction;',
      "  const row = lookup('CITY', code, fs);",
      '  const d = row?.standardDeduction;',
      '  const { standardDeduction } = tax.city!;',
      "  const e = tax.city['standardDeduction'];",
      "  const f = pickStandardDeductionFor(rules, 'CITY', code, fs);",
      "  const g = pickStandardDeductionFor(rules, 'STATE', code, fs);",
      '  const h = input.standardDeduction.city;',
      '  const i = rows.filter((r) => r.jurisdictionType === JurisdictionType.CITY).map((r) => r.standardDeduction);',
      "  const j = (() => { const row = lookup('STATE', code, fs); return row.standardDeduction; })();",
      '  return cityStandardDeduction(city, state);',
      '}',
    ].join('\n');
    expect(cityDeductionReads(sample, path.join(ROOT, 'src', 'sample.ts')).map((r) => r.line))
      .toEqual([2, 5, 7, 8, 9, 10, 13]);
  });

  it('src has none outside src/lib/city-standard-deduction.ts', async () => {
    const found: string[] = [];
    for (const file of await collectSourceFiles(path.join(ROOT, 'src'), ['.ts', '.tsx'])) {
      const name = path.relative(ROOT, file).split(path.sep).join('/');
      if (name === RESOLVER) continue;
      found.push(...cityDeductionReads(await readFile(file, 'utf8'), file).map((r) => `${name}:${r.line}: ${r.text}`));
    }
    expect(
      found,
      'A city\'s tax does not always take its own row\'s standard deduction: New York City and Yonkers take the'
        + ' state\'s. Ask cityStandardDeduction(cityRow, stateRow) (src/lib/city-standard-deduction.ts) for it.',
    ).toEqual([]);
  });
});
