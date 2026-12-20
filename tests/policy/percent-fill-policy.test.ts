import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const DIRS = [path.join(ROOT, 'src', 'components'), path.join(ROOT, 'src', 'pages')];
const BOXES = /^(NumberInput|NumberValueInput|NumberField)$/;
const SANCTIONED = /^(fractionToPercent|percentToFraction)$/;

const EVEN_SPLIT = 'a share the app split evenly (1/3) reads to one decimal, a share with up to four decimals reads as it is, and only a typed share is written';

const EXCEPTIONS: { fill: string; why: string }[] = [
  { fill: 'src/components/whatif/levers/GapAllocationEditor.tsx: percent.toFixed(1)', why: EVEN_SPLIT },
  { fill: 'src/components/whatif/levers/GapAllocationEditor.tsx: percent.toFixed(4)', why: EVEN_SPLIT },
  { fill: 'src/components/forms/HoldingForm.tsx: targetAllocationPct * 100', why: 'N4 (C129) puts it right' },
  { fill: 'src/components/investments/AssetClassTargetsForm.tsx: t.targetPct * 100', why: 'N4 (C129) puts it right' },
  {
    fill: 'src/pages/calculators/PaycheckCalculator.tsx: combined.pretax401kFraction * 100',
    why: "the earners' 401(k) percentages weighted by pay, worked out on the page and never saved, read to two decimals",
  },
];

let ts: typeof TS;

function parse(source: string, fileName: string): TS.SourceFile {
  ts ??= createRequire(import.meta.url)('typescript') as typeof TS;
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function attribute(node: TS.JsxOpeningLikeElement, name: string): TS.Expression | undefined {
  const attr = node.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === name);
  const init = attr && ts.isJsxAttribute(attr) ? attr.initializer : undefined;
  if (!init) return undefined;
  return ts.isJsxExpression(init) ? init.expression : init;
}

function registeredFields(node: TS.JsxOpeningLikeElement): string[] {
  const out: string[] = [];
  for (const prop of node.attributes.properties) {
    if (!ts.isJsxSpreadAttribute(prop)) continue;
    const call = prop.expression;
    if (ts.isCallExpression(call) && /(^|\.)register$/.test(call.expression.getText())) {
      const first = call.arguments[0];
      if (first && ts.isStringLiteralLike(first)) out.push(first.text);
    }
  }
  return out;
}

function isNumberBox(node: TS.JsxOpeningLikeElement): boolean {
  if (BOXES.test(node.tagName.getText())) return true;
  const type = attribute(node, 'type');
  return type !== undefined && ts.isStringLiteralLike(type) && type.text === 'number';
}

function scopeOf(node: TS.Node): TS.Node {
  let at = node.parent;
  while (at && !ts.isSourceFile(at) && !ts.isFunctionLike(at)) at = at.parent;
  return at ?? node.getSourceFile();
}

function encloses(scope: TS.Node, node: TS.Node): boolean {
  for (let at: TS.Node | undefined = node; at; at = at.parent) if (at === scope) return true;
  return false;
}

type Declared = { scope: TS.Node; node: TS.Node; setter?: string };

function isTimes100(node: TS.Node): boolean {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AsteriskToken
    && [node.left, node.right].some((side) => ts.isNumericLiteral(side) && (side.text === '100' || side.text === '1000'));
}

function roundedValue(node: TS.Node): TS.Node[] {
  if (!ts.isCallExpression(node)) return [];
  if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'toFixed') return [node.expression.expression];
  return node.expression.getText() === 'Math.round' ? [...node.arguments] : [];
}

function percentFillsOf(sf: TS.SourceFile): TS.Node[] {
  const declared = new Map<string, Declared[]>();
  const calls = new Map<string, TS.CallExpression[]>();
  const properties = new Map<string, TS.Node[]>();
  const boxes: TS.JsxOpeningLikeElement[] = [];
  const declare = (name: string, entry: Declared) => declared.set(name, [...(declared.get(name) ?? []), entry]);

  const visit = (node: TS.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const init = node.initializer;
      if (ts.isArrayBindingPattern(node.name) && ts.isCallExpression(init) && /(^|\.)useState$/.test(init.expression.getText())) {
        const [value, setter] = node.name.elements;
        if (value && ts.isBindingElement(value) && ts.isIdentifier(value.name)) {
          declare(value.name.text, {
            scope: scopeOf(node),
            node: init.arguments[0] ?? init,
            setter: setter && ts.isBindingElement(setter) && ts.isIdentifier(setter.name) ? setter.name.text : undefined,
          });
        }
      } else if (ts.isIdentifier(node.name)) {
        const body = ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? init.body : init;
        declare(node.name.text, { scope: scopeOf(node), node: body });
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name && node.body) declare(node.name.text, { scope: scopeOf(node), node: node.body });
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      calls.set(node.expression.text, [...(calls.get(node.expression.text) ?? []), node]);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'map') {
      const callback = node.arguments[0];
      const param = callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) ? callback.parameters[0] : undefined;
      if (callback && param && ts.isIdentifier(param.name)) declare(param.name.text, { scope: callback, node: node.expression.expression });
    }
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))) {
      properties.set(node.name.text, [...(properties.get(node.name.text) ?? []), node.initializer]);
    }
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && isNumberBox(node)) boxes.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const resolve = (name: string, at: TS.Node): Declared | undefined => {
    let best: Declared | undefined;
    let depth = -1;
    for (const entry of declared.get(name) ?? []) {
      if (!encloses(entry.scope, at)) continue;
      let d = 0;
      for (let p: TS.Node | undefined = entry.scope; p; p = p.parent) d += 1;
      if (d > depth) { best = entry; depth = d; }
    }
    return best;
  };
  const isName = (n: TS.Node): n is TS.Identifier => ts.isIdentifier(n)
    && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)
    && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n);

  const chainOf = (box: TS.JsxOpeningLikeElement): TS.Node[] => {
    const chain: TS.Node[] = [];
    const seen = new Set<TS.Node>();
    const follow = (node: TS.Node | undefined): void => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      chain.push(node);
      const visitNames = (n: TS.Node): void => {
        if (isName(n) && !SANCTIONED.test(n.text)) {
          const entry = resolve(n.text, n);
          if (entry) {
            follow(entry.node);
            if (entry.setter) {
              for (const call of calls.get(entry.setter) ?? []) if (encloses(entry.scope, call)) call.arguments.forEach(follow);
            }
          }
        }
        ts.forEachChild(n, visitNames);
      };
      visitNames(node);
    };
    follow(attribute(box, 'value'));
    follow(attribute(box, 'defaultValue'));
    follow(attribute(box, 'format'));
    for (const field of registeredFields(box)) properties.get(field)?.forEach(follow);
    return chain;
  };

  const found: TS.Node[] = [];
  for (const box of boxes) {
    const chain = chainOf(box);
    const times: TS.Node[] = [];
    const roundings: TS.Node[] = [];
    let converts = false;
    const scan = (node: TS.Node): void => {
      if (isTimes100(node)) times.push(node);
      if (ts.isCallExpression(node) && node.expression.getText() === 'fractionToPercent') converts = true;
      if (roundedValue(node).length > 0) roundings.push(node);
      ts.forEachChild(node, scan);
    };
    chain.forEach(scan);
    const format = attribute(box, 'format');
    const shown = format && (ts.isArrowFunction(format) || ts.isFunctionExpression(format)) ? format.parameters[0] : undefined;
    const fromPercent = (expr: TS.Node): boolean => {
      const seen = new Set<TS.Node>();
      const walk = (n: TS.Node): boolean => {
        if (seen.has(n)) return false;
        seen.add(n);
        if (ts.isCallExpression(n) && n.expression.getText() === 'fractionToPercent') return true;
        if (isName(n)) {
          if (shown && ts.isIdentifier(shown.name) && n.text === shown.name.text && encloses(shown.parent, n)) return converts || times.length > 0;
          const entry = resolve(n.text, n);
          if (entry && walk(entry.node)) return true;
        }
        return ts.forEachChild(n, (child) => (walk(child) ? true : undefined)) ?? false;
      };
      return walk(expr);
    };
    found.push(...times);
    found.push(...roundings.filter((r) => !times.some((t) => encloses(r, t)) && roundedValue(r).some(fromPercent)));
  }
  return found;
}

function percentFills(source: string, fileName: string): { line: number; text: string }[] {
  if (!/type=.{0,2}number|NumberInput|NumberValueInput|NumberField/.test(source)) return [];
  const sf = parse(source, fileName);
  const found = new Map<number, { line: number; text: string }>();
  for (const node of percentFillsOf(sf)) {
    found.set(node.getStart(sf), { line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: node.getText(sf) });
  }
  return [...found.values()];
}

describe('policy: a box filled from a saved fraction shows it through fractionToPercent (v1.8.0 app-r18 N3, C050, C129)', () => {
  it('finds a times-100, a rounding by 1000, or a rounding of fractionToPercent in what fills a number box, however the fill reaches it, and nothing else', () => {
    const sample = [
      "import { useMemo, useState } from 'react';",
      'function toForm(h) { return { target: h.target === null ? null : h.target * 100, name: h.name }; }',
      'function fromForm(v) { return { target: v.target === null ? null : v.target / 100 }; }',
      'function rounded(f) { return String(Math.round(f * 1000) / 10); }',
      'function Form({ saved, rows, rate }) {',
      '  const [apy, setApy] = useState(String(saved.apy * 100));',
      '  const [infl, setInfl] = useState("");',
      '  const initial = useMemo(() => new Map(saved.targets.map((t) => [t.cls, t.pct * 100])), [saved]);',
      '  const [pct] = useState(initial);',
      '  const shown = rate * 100;',
      '  const label = `${(rate * 100).toFixed(1)}%`;',
      '  useEffect(() => setInfl(rounded(saved.inflation)), [saved]);',
      '  return <>',
      '    <Input type="number" value={apy} onChange={(e) => setApy(e.target.value)} />',
      '    <Input type="number" value={infl} onChange={(e) => setInfl(e.target.value)} />',
      "    <Input type=\"number\" {...form.register('target', { valueAsNumber: true })} />",
      '    {rows.map((row) => <NumberField value={row.share * 100} onChange={() => {}} />)}',
      '    <NumberField value={pct.get("US") ?? null} onChange={() => {}} />',
      '    <span>{label}</span><Bar width={shown} />',
      '    <Input type="number" value={fractionToPercent(saved.cash)} onChange={() => {}} />',
      '    <NumberValueInput value={fractionToPercent(saved.raise)} format={(p) => p.toFixed(2)} onValueChange={() => {}} />',
      '    <NumberValueInput value={fractionToPercent(saved.raise)} format={(p) => atLeastDecimals(p, 2)} onValueChange={() => {}} />',
      '    <NumberValueInput value={Math.round(fractionToPercent(saved.split))} onValueChange={() => {}} />',
      '    <NumberValueInput value={saved.years} format={(n) => n.toFixed(0)} onValueChange={() => {}} />',
      '    <NumberValueInput value={Math.round(saved.months / 12)} onValueChange={() => {}} />',
      '  </>;',
      '}',
    ].join('\n');
    expect(percentFills(sample, path.join(ROOT, 'src', 'sample.tsx')).map((f) => f.line).sort((a, b) => a - b))
      .toEqual([2, 4, 6, 8, 17, 21, 23]);
  });

  it('src/components and src/pages have none but the fills listed here', async () => {
    const found: string[] = [];
    for (const dir of DIRS) {
      for (const file of await collectSourceFiles(dir, ['.ts', '.tsx'])) {
        const name = path.relative(ROOT, file).split(path.sep).join('/');
        found.push(...percentFills(await readFile(file, 'utf8'), file).map((f) => `${name}: ${f.text}`));
      }
    }
    expect(
      found.sort(),
      'A box filled with a saved fraction times 100, or rounded, shows float noise (28.999999999999996) or a rate'
        + ' it then saves rounded (4.35 becomes 4.4). Fill it with fractionToPercent and save it with percentToFraction;'
        + ' to keep a fixed number of decimals, use percentText or atLeastDecimals (src/lib/percent-fields.ts).'
        + ' A listed fill that is gone comes off the list.',
    ).toEqual(EXCEPTIONS.map((e) => e.fill).sort());
  });
});

