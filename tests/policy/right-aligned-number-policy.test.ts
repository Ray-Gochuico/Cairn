import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const SRC_DIR = path.join(ROOT, 'src');
const SHARED_FIELD = path.join('src', 'components', 'ui', 'number-input.tsx');

let ts: typeof TS;

function sameFileInitializers(sf: TS.SourceFile): Map<string, TS.Expression> {
  const out = new Map<string, TS.Expression>();
  const visit = (node: TS.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      out.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function literalTexts(root: TS.Node, named: Map<string, TS.Expression>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (node: TS.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.push(node.text);
    else if (ts.isTemplateExpression(node)) {
      out.push(node.head.text);
      node.templateSpans.forEach((span) => out.push(span.literal.text));
    } else if (ts.isIdentifier(node) && named.has(node.text) && !seen.has(node.text)) {
      seen.add(node.text);
      visit(named.get(node.text)!);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return out;
}

function isRightAligned(text: string): boolean {
  return text.split(/\s+/).some((token) => /^!?text-(right|end)!?$/.test(token.split(':').pop() ?? ''));
}

function rightAlignedNumberBoxes(source: string, fileName: string): number[] {
  if (!source.includes('number')) return [];
  ts ??= createRequire(import.meta.url)('typescript') as typeof TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const named = sameFileInitializers(sf);
  const lines: number[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const texts = (name: string): string[] => node.attributes.properties.flatMap((attr) =>
        ts.isJsxAttribute(attr) && attr.name.getText(sf) === name && attr.initializer
          ? literalTexts(attr.initializer, named)
          : []);
      const isNumber = texts('type').includes('number');
      const right = texts('className').some(isRightAligned)
        || texts('style').some((text) => text === 'right' || text === 'end');
      if (isNumber && right) lines.push(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

describe('policy: a right-aligned number box is the shared NumberInput (v1.8.0 app-r15 F1, C005)', () => {
  it('finds a right-aligned type=number box however its classes are written, and nothing else', () => {
    const sample = [
      "const right = 'h-8 text-right';",
      'const a = <Input type="number" className="pr-7 text-right tabular-nums" />;',
      'const b = <input className={cn(\'h-8\', wide && \'sm:text-right\')} type={\'number\'} />;',
      'const c = <Input type="number" className={`h-8 ${x} text-right`} />;',
      'const d = <Input type="number" className={right} />;',
      "const e = <Input type=\"number\" style={{ textAlign: 'right' }} />;",
      'const f = <Input type="number" className="tabular-nums" />;',
      'const g = <Input type="text" className="text-right" />;',
      'const h = <NumberInput className="pr-7 tabular-nums" />;',
      '// <Input type="number" className="text-right" />',
      'const i = <Input type="number" className="text-right-of" />;',
    ].join('\n');
    expect(rightAlignedNumberBoxes(sample, 'sample.tsx')).toEqual([2, 3, 4, 5, 6]);
  });

  it('src/ draws one nowhere but in the shared field', async () => {
    const offenders: string[] = [];
    let shared = 0;
    for (const file of await collectSourceFiles(SRC_DIR, ['.tsx'])) {
      const name = path.relative(ROOT, file);
      const lines = rightAlignedNumberBoxes(await readFile(file, 'utf8'), file);
      if (name === SHARED_FIELD) shared = lines.length;
      else offenders.push(...lines.map((line) => `${name}:${line}`));
    }
    const message = offenders.length === 0
      ? `${SHARED_FIELD} should draw the one right-aligned number box there is`
      : 'A right-aligned type="number" box draws its 0 at its right end, so a click in it puts the cursor in front of'
        + ' the 0 and 50 typed there is read as 500:\n'
        + offenders.map((o) => `  ${o}`).join('\n')
        + `\nDraw it with NumberInput (${SHARED_FIELD}), which is right-aligned and is empty while it holds 0 and has focus;`
        + ' for an amount of money use MoneyInput.';
    expect(offenders, message).toEqual([]);
    expect(shared, message).toBe(1);
  });
});
