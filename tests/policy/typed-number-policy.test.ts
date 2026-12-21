import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const SRC_DIR = path.join(ROOT, 'src');
const SHARED_BOX = 'src/components/ui/number-value-input.tsx';

const NOT_FREE = 'its file is being changed by another session';
const EXCEPTIONS: { box: string; why: string }[] = [
  { box: 'src/components/dialogs/PdfReviewModal.tsx: row.amount', why: `rewrites what is typed: -45.67 ends at 045.67; ${NOT_FREE}` },
  {
    box: 'src/components/forms/EquityGrantForm.tsx: Number.isFinite(row.cumulativePct) ? row.cumulativePct : 0',
    why: `puts a 0 into the emptied box: 25 typed then reads 025; ${NOT_FREE}`,
  },
  ...[
    "src/pages/setup/flow/steps/BenefitsStep.tsx: values.pct401k ?? ''",
    "src/pages/setup/flow/steps/PayStep.tsx: hourlyRate ?? ''",
    "src/pages/setup/flow/steps/PayStep.tsx: otThreshold ?? ''",
    "src/pages/setup/forms/EmploymentSection.tsx: draft.hourlyRate ?? ''",
    "src/pages/setup/forms/EmploymentSection.tsx: draft.otThresholdHoursPerWeek ?? ''",
  ].map((box) => ({ box, why: `shows what is typed, an emptied box included; ${NOT_FREE}` })),
];

let ts: typeof TS;

type Functions = (name: string) => TS.Node | undefined;

function parse(source: string, fileName: string): TS.SourceFile {
  ts ??= createRequire(import.meta.url)('typescript') as typeof TS;
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
}

function declaredFunctions(sf: TS.SourceFile): Map<string, TS.Node> {
  const out = new Map<string, TS.Node>();
  const visit = (node: TS.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) out.set(node.name.text, node.body);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
      && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      out.set(node.name.text, node.initializer.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function importedFrom(sf: TS.SourceFile, name: string): string | undefined {
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamedImports(named) && named.elements.some((e) => e.name.text === name)) return statement.moduleSpecifier.text;
  }
  return undefined;
}

function functionsOf(sf: TS.SourceFile, fileName: string): Functions {
  const own = declaredFunctions(sf);
  return (name) => {
    if (own.has(name)) return own.get(name);
    const from = importedFrom(sf, name);
    if (from === undefined) return undefined;
    const module = from.startsWith('@/') ? path.join(SRC_DIR, from.slice(2)) : path.resolve(path.dirname(fileName), from);
    const file = [`${module}.ts`, `${module}.tsx`, path.join(module, 'index.ts')].find((f) => existsSync(f));
    return file && declaredFunctions(parse(readFileSync(file, 'utf8'), file)).get(name);
  };
}

function makesANumber(handler: TS.Node, functions: Functions): boolean {
  const texts = new Set<string>();
  const seen = new Set<string>();
  const any = (node: TS.Node, test: (n: TS.Node) => boolean): boolean =>
    test(node) || ts.forEachChild(node, (child) => any(child, test) || undefined) === true;
  const holdsTheText = (node: TS.Node): boolean => any(node, (n) =>
    (ts.isPropertyAccessExpression(n) && /^(target|currentTarget)$/.test(n.name.text)) || (ts.isIdentifier(n) && texts.has(n.text)));
  const converts = (node: TS.Node): boolean => any(node, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && holdsTheText(n.initializer)) texts.add(n.name.text);
    if (ts.isPropertyAccessExpression(n)) return n.name.text === 'valueAsNumber';
    if (ts.isPrefixUnaryExpression(n)) return n.operator === ts.SyntaxKind.PlusToken;
    if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return false;
    const name = n.expression.text;
    if (/^(Number|parseFloat|parseInt)$/.test(name)) return true;
    if (seen.has(name) || !n.arguments.some(holdsTheText)) return false;
    seen.add(name);
    const body = functions(name);
    return body !== undefined && converts(body);
  });
  return converts(handler);
}

function boxesThatKeepANumber(source: string, fileName: string): { line: number; value: string }[] {
  if (!/type=.{0,2}number|NumberInput/.test(source)) return [];
  const sf = parse(source, fileName);
  const functions = functionsOf(sf, fileName);
  const out: { line: number; value: string }[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const given = (name: string): TS.Expression | undefined => {
        const attr = node.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === name);
        const init = attr && ts.isJsxAttribute(attr) ? attr.initializer : undefined;
        return init && ts.isJsxExpression(init) ? init.expression : init as TS.StringLiteral | undefined;
      };
      const type = given('type');
      const isNumber = node.tagName.getText(sf) === 'NumberInput' || (type && ts.isStringLiteral(type) && type.text === 'number');
      const value = given('value');
      const handlers = [given('onChange'), given('onInput')]
        .map((h) => (h && ts.isIdentifier(h) ? functions(h.text) : h))
        .filter((h): h is TS.Node => h !== undefined);
      if (isNumber && value && handlers.some((h) => makesANumber(h, functions))) {
        out.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, value: value.getText(sf) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe('policy: a number box whose page keeps a number is the shared NumberValueInput (v1.8.0 app-r18 N1 and N2, C053, C051)', () => {
  it('finds a box that makes a number of what is typed and shows it back, however that is written, and nothing else', () => {
    const sample = [
      'const toShare = (s: string) => Number(s) / 100;',
      'function keep(year: number, text: string) { setRates({ ...rates, [year]: parseFloat(text) }); }',
      'const onAge = (e) => setAge(e.target.value === "" ? null : +e.target.value);',
      'const save = () => write(Number(text));',
      'const a = <Input type="number" value={n} onChange={(e) => setN(Number(e.target.value) || 0)} />;',
      "const b = <input type={'number'} value={pct ?? ''} onChange={(e) => { const v = e.target.value; setPct(toShare(v)); }} />;",
      'const c = <Input type="number" value={String(rate)} onChange={(e) => keep(year, e.currentTarget.value)} />;',
      'const d = <NumberInput value={n} onChange={(e) => setN(e.target.valueAsNumber)} />;',
      'const e = <Input type="number" value={age} onChange={onAge} />;',
      'const f = <Input type="number" value={text} onChange={(e) => { setText(e.target.value); save(); }} />;',
      "const g = <Input type=\"number\" {...form.register('n', { valueAsNumber: true })} />;",
      'const h = <Input value={text} onChange={(e) => setN(Number(e.target.value))} />;',
      'const i = <select value={id} onChange={(e) => setId(Number(e.target.value))} />;',
      'const j = <NumberValueInput value={n} onValueChange={setN} />;',
      "import { parseImportAmount } from '@/lib/import/amount';",
      'const k = <Input type="number" value={rate} onChange={(e) => setRate(parseImportAmount(e.target.value))} />;',
    ].join('\n');
    expect(boxesThatKeepANumber(sample, path.join(SRC_DIR, 'sample.tsx')).map((b) => b.line)).toEqual([5, 6, 7, 8, 9, 16]);
  });

  it('src/ has one nowhere but in the shared box and the boxes listed here', async () => {
    const found: string[] = [];
    for (const file of await collectSourceFiles(SRC_DIR, ['.tsx'])) {
      const name = path.relative(ROOT, file).split(path.sep).join('/');
      found.push(...boxesThatKeepANumber(await readFile(file, 'utf8'), file).map((b) => `${name}: ${b.value}`));
    }
    expect(found.filter((box) => box.startsWith(SHARED_BOX))).toHaveLength(1);
    const others = found.filter((box) => !box.startsWith(SHARED_BOX)).sort();
    expect(
      others,
      'A box that puts the page\'s number back as it is typed rewrites what is being typed: 2.05 ends at 25, -500 at 500.'
        + ` Draw it with NumberValueInput (${SHARED_BOX}), or keep the typed text. A listed box that is gone comes off the list.`,
    ).toEqual(EXCEPTIONS.map((e) => e.box).sort());
  });
});
