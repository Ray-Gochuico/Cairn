import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const SRC_DIR = path.resolve(__dirname, '..', '..', 'src');
const ALLOWED = 0;

let ts: typeof TS;

function classTokens(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

function isTruncateToken(token: string): boolean {
  const last = token.split(':').pop() ?? '';
  return last.replace(/^!/, '') === 'truncate';
}

function literalTexts(node: TS.Node): string[] {
  const out: string[] = [];
  const visit = (n: TS.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateExpression(n)) {
      out.push(n.head.text);
      n.templateSpans.forEach((span) => out.push(span.literal.text));
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

function truncatedCardParts(source: string, fileName: string, tag: 'CardTitle' | 'CardDescription'): number[] {
  if (!source.includes(tag)) return [];
  ts ??= createRequire(import.meta.url)('typescript') as typeof TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const visit = (node: TS.Node): void => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      && node.tagName.getText(sf) === tag) {
      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr) || attr.name.getText(sf) !== 'className' || !attr.initializer) continue;
        const truncated = literalTexts(attr.initializer).some((text) => classTokens(text).some(isTruncateToken));
        if (truncated) lines.push(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

function truncatedCardTitles(source: string, fileName: string): number[] {
  return truncatedCardParts(source, fileName, 'CardTitle');
}

function truncatedCardDescriptions(source: string, fileName: string): number[] {
  return truncatedCardParts(source, fileName, 'CardDescription');
}

describe('policy: a card title keeps its words, so no CardTitle carries truncate (v1.8.0 app-r8 B1)', () => {
  it('finds truncate in a CardTitle className, plain, inside cn() or a template, and nowhere else', () => {
    const sample = [
      'const a = <CardTitle className="text-base truncate">{name}</CardTitle>;',
      "const b = <CardTitle className={cn('text-base', 'md:truncate')}>{name}</CardTitle>;",
      'const c = <CardTitle className={`text-base ${x} truncate`} />;',
      'const d = <CardTitle className="text-base break-words">{name}</CardTitle>;',
      '// <CardTitle className="truncate">',
      'const e = <CardDescription className="text-xs truncate">{name}</CardDescription>;',
      'const f = <CardTitle className="truncated-label">{name}</CardTitle>;',
    ].join('\n');
    expect(truncatedCardTitles(sample, 'sample.tsx')).toEqual([1, 2, 3]);
  });

  it(`src/ holds at most ${ALLOWED} CardTitle with truncate`, async () => {
    const files = await collectSourceFiles(SRC_DIR, ['.tsx']);
    const offenders: string[] = [];
    for (const file of files) {
      const source = await readFile(file, 'utf8');
      for (const line of truncatedCardTitles(source, file)) {
        offenders.push(`${path.relative(path.resolve(SRC_DIR, '..'), file)}:${line}`);
      }
    }
    const message = offenders.length === 0
      ? ''
      : 'A CardTitle carries "truncate", which cuts the title to an ellipsis when the buttons beside it crowd it:\n'
        + offenders.map((o) => `  ${o}`).join('\n')
        + '\nKeep the title\'s words: drop "truncate" and give the title "break-words"; make its header row'
        + ' "flex flex-wrap" and the title\'s column "min-w-0 grow", so the buttons move below the title'
        + ' instead of cutting it (as PropertyAssetCard in src/pages/Property.tsx does).';
    expect(offenders.length, message).toBeLessThanOrEqual(ALLOWED);
  });
});

describe('policy: a card subtitle keeps its words, so no CardDescription carries truncate (v1.8.0 app-r9 C1)', () => {
  it('finds truncate in a CardDescription className, plain, inside cn() or a template, and nowhere else', () => {
    const sample = [
      'const a = <CardDescription className="text-xs truncate">{name} · all payers</CardDescription>;',
      "const b = <CardDescription className={cn('text-xs', 'sm:truncate')}>{name}</CardDescription>;",
      'const c = <CardDescription className={`text-xs ${x} !truncate`} />;',
      'const d = <CardDescription className="text-xs break-words w-0 min-w-full">{name}</CardDescription>;',
      '// <CardDescription className="truncate">',
      'const e = <CardTitle className="text-base truncate">{name}</CardTitle>;',
      'const f = <CardDescription className="truncated-note">{name}</CardDescription>;',
    ].join('\n');
    expect(truncatedCardDescriptions(sample, 'sample.tsx')).toEqual([1, 2, 3]);
  });

  it(`src/ holds at most ${ALLOWED} CardDescription with truncate`, async () => {
    const files = await collectSourceFiles(SRC_DIR, ['.tsx']);
    const offenders: string[] = [];
    for (const file of files) {
      const source = await readFile(file, 'utf8');
      for (const line of truncatedCardDescriptions(source, file)) {
        offenders.push(`${path.relative(path.resolve(SRC_DIR, '..'), file)}:${line}`);
      }
    }
    const message = offenders.length === 0
      ? ''
      : 'A CardDescription carries "truncate", which cuts the card\'s subtitle to an ellipsis when the name in it does not fit:\n'
        + offenders.map((o) => `  ${o}`).join('\n')
        + '\nKeep the subtitle\'s words: drop "truncate" and give the subtitle "break-words" so it wraps. Beside a button,'
        + ' also make the header row "flex flex-wrap", the title\'s column "min-w-0 grow basis-44" and the subtitle'
        + ' "break-words w-0 min-w-full", so it wraps without widening the card and the button moves below the title'
        + ' instead of cutting it, before the column beside it is narrower than 11rem (as PropertyUtilitiesCard in src/pages/Property.tsx does).';
    expect(offenders.length, message).toBeLessThanOrEqual(ALLOWED);
  });
});
