import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const FORMS = path.join(ROOT, 'src', 'components', 'forms');
const BOXES = /^(NumberInput|NumberValueInput|NumberField)$/;

const EXCEPTIONS: { box: string; why: string }[] = [
  {
    box: 'src/components/contributions/AnnualTotalDialog.tsx: annual-total-amount, step 0.01',
    why: 'a dollar total, kept to the cent',
  },
  {
    box: 'src/components/forms/EquityGrantForm.tsx: `Cumulative % for row ${i + 1}`, step 0.01',
    why: "a vesting row's cumulative percent; EquityGrantForm is another lane's file this round, so its step waits for Ray",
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

function text(expr: TS.Expression | undefined): string | undefined {
  if (!expr) return undefined;
  return ts.isStringLiteralLike(expr) ? expr.text : expr.getText();
}

function registered(node: TS.JsxOpeningLikeElement): string | undefined {
  for (const prop of node.attributes.properties) {
    if (!ts.isJsxSpreadAttribute(prop) || !ts.isCallExpression(prop.expression)) continue;
    const first = prop.expression.arguments[0];
    if (/register$/.test(prop.expression.expression.getText()) && first && ts.isStringLiteralLike(first)) return first.text;
  }
  return undefined;
}

function numericSteps(source: string, fileName: string): string[] {
  const sf = parse(source, fileName);
  const found: string[] = [];
  const visit = (node: TS.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText();
      const isNumberBox = BOXES.test(tag) || (/^(Input|input)$/.test(tag) && text(attribute(node, 'type')) === 'number');
      const step = attribute(node, 'step');
      const stepText = step && (ts.isStringLiteralLike(step) ? step.text : ts.isNumericLiteral(step) ? step.text : undefined);
      if (isNumberBox && stepText !== undefined && stepText.trim() !== '' && Number.isFinite(Number(stepText))) {
        const name = text(attribute(node, 'id')) ?? text(attribute(node, 'aria-label')) ?? registered(node) ?? text(attribute(node, 'value'));
        found.push(`${name?.replace(/\s+/g, ' ')}, step ${stepText}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe('policy: a number box in a form takes any value its limits allow, step="any" (v1.8.0 app-r18 N8)', () => {
  it('finds a number box with a numeric step, by its id, label, field or value, and leaves step="any", no step, and text boxes alone', () => {
    const sample = [
      'export function Sample({ form, row, step }) {',
      '  return (',
      '    <form>',
      '      <Input type="number" step="0.1" id="rate" />',
      '      <NumberInput step="1" aria-label="target" />',
      '      <Input type="number" step="any" id="free" />',
      '      <Input type="text" step="0.1" id="words" />',
      '      <NumberValueInput step={0.5} aria-label="raise" />',
      '      <Input type="number" id="years" />',
      '      <Input type="number" step={step} id="passed" />',
      "      <input type=\"number\" step=\"0.01\" {...form.register('amount', { valueAsNumber: true })} />",
      '      <Input type="number" step="0.01" value={row.pct} />',
      '    </form>',
      '  );',
      '}',
    ].join('\n');
    expect(numericSteps(sample, path.join(ROOT, 'src', 'sample.tsx'))).toEqual([
      'rate, step 0.1',
      'target, step 1',
      'raise, step 0.5',
      'amount, step 0.01',
      'row.pct, step 0.01',
    ]);
  });

  it('src/components/forms and every file that draws a form have none but the boxes listed here', async () => {
    const found: string[] = [];
    for (const file of await collectSourceFiles(path.join(ROOT, 'src'), ['.tsx'])) {
      const source = await readFile(file, 'utf8');
      if (!file.startsWith(FORMS + path.sep) && !source.includes('<form')) continue;
      const name = path.relative(ROOT, file).split(path.sep).join('/');
      found.push(...numericSteps(source, file).map((box) => `${name}: ${box}`));
    }
    expect(
      found.sort(),
      'A number box with a numeric step refuses, on Save, any value between its steps (6.125% in a box that steps by'
        + ' 0.01). Give it step="any" and keep its min and max; a listed box that is gone comes off the list.',
    ).toEqual(EXCEPTIONS.map((e) => e.box).sort());
  });
});
