import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const NAMES = new Set(['computeGoalProgress', 'monthlyContributionAvg']);

let ts: typeof TS;

function namesUsed(source: string, fileName: string): string[] {
  ts ??= createRequire(import.meta.url)('typescript') as typeof TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const visit = (node: TS.Node) => {
    if (ts.isIdentifier(node) && NAMES.has(node.text)) {
      out.push(`${node.text} at line ${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe('Q06 R1: a goal is projected by projectGoals in src/lib/goal-projection.ts, the one function the Goals page and the Dashboard strip both call', () => {
  it('no file under src/pages names computeGoalProgress or monthlyContributionAvg, so no page hands pickModerateRate straight to a goal', async () => {
    const files = await collectSourceFiles(path.join(ROOT, 'src', 'pages'));
    const offenders: string[] = [];
    for (const file of files) {
      const source = await readFile(file, 'utf8');
      if (![...NAMES].some((name) => source.includes(name))) continue;
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      for (const use of namesUsed(source, file)) offenders.push(`${rel}: ${use}`);
    }
    expect(offenders).toEqual([]);
  });
});
