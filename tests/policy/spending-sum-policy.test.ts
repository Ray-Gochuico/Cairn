import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const SHARED_SUM_FILE = 'src/lib/spending-analysis.ts';
const SHARED_SUM = 'sumSpendingBy';
const NAMES = new Set(['isRealSpending', 'effectiveSpendingAmount']);
const ALLOWED = new Set([
  'src/lib/cost-basis.ts',
  'src/lib/interview/vehicle-signals.ts',
  'src/components/dialogs/TransactionEditDialog.tsx',
]);

let ts: typeof TS;

function uses(source: string, fileName: string): { line: number; name: string; inside: string | null }[] {
  ts ??= createRequire(import.meta.url)('typescript') as typeof TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: { line: number; name: string; inside: string | null }[] = [];
  const visit = (node: TS.Node) => {
    if (ts.isIdentifier(node) && NAMES.has(node.text)) {
      const parent = node.parent;
      const isOwnDeclaration = ts.isFunctionDeclaration(parent) && parent.name === node;
      if (!isOwnDeclaration) {
        let inside: string | null = null;
        for (let at: TS.Node | undefined = parent; at; at = at.parent) {
          if (ts.isFunctionDeclaration(at) && at.name) { inside = at.name.text; break; }
        }
        out.push({ line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, name: node.text, inside });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe('R1 (Q03): every spending total goes through the one sum that nets refunds', () => {
  it(`outside ${SHARED_SUM} in ${SHARED_SUM_FILE}, only cost-basis, vehicle-signals and TransactionEditDialog read isRealSpending or effectiveSpendingAmount`, async () => {
    const files = await collectSourceFiles(path.join(ROOT, 'src'));
    const offenders: string[] = [];
    for (const file of files) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      if (ALLOWED.has(rel)) continue;
      const source = await readFile(file, 'utf8');
      if (!source.includes('isRealSpending') && !source.includes('effectiveSpendingAmount')) continue;
      for (const use of uses(source, rel)) {
        if (rel === SHARED_SUM_FILE && use.inside === SHARED_SUM) continue;
        offenders.push(`${rel}:${use.line} ${use.name}${use.inside ? ` in ${use.inside}` : ''}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it(`${SHARED_SUM_FILE} defines ${SHARED_SUM}, and it reads both`, async () => {
    const source = await readFile(path.join(ROOT, SHARED_SUM_FILE), 'utf8');
    const inside = uses(source, SHARED_SUM_FILE).filter((u) => u.inside === SHARED_SUM).map((u) => u.name);
    expect(new Set(inside)).toEqual(NAMES);
  });
});
