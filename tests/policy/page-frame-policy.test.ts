import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';

const ts = createRequire(import.meta.url)('typescript') as typeof TS;
const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'src', 'App.tsx');

const MAY_SKIP_THE_FRAME = [
  'src/pages/inputs/InputsLayout.tsx',
  'src/pages/inputs/HouseholdTab.tsx',
  'src/pages/inputs/PersonsTab.tsx',
  'src/pages/inputs/DependentsTab.tsx',
  'src/pages/inputs/CategoriesTab.tsx',
];

function parse(fileName: string, source: string): TS.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function propertyNamed(obj: TS.ObjectLiteralExpression, name: string): TS.Expression | undefined {
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === name) {
      return p.initializer;
    }
  }
  return undefined;
}

function isShellElement(e: TS.Expression | undefined): boolean {
  return e !== undefined && ts.isJsxSelfClosingElement(e) && e.tagName.getText() === 'PageShell';
}

function pagesInsideTheShell(appSource: string): string[] {
  const sf = parse(APP, appSource);
  const modules = new Map<string, string>();
  let shellChildren: TS.ArrayLiteralExpression | undefined;
  const visit = (node: TS.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer)) {
      const loader = node.initializer.arguments[0];
      if (loader && ts.isArrowFunction(loader)) {
        loader.forEachChild(function find(n: TS.Node): void {
          if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(n.arguments[0])) {
            modules.set((node.name as TS.Identifier).text, n.arguments[0].text);
          }
          n.forEachChild(find);
        });
      }
    }
    if (ts.isObjectLiteralExpression(node) && isShellElement(propertyNamed(node, 'element'))) {
      const children = propertyNamed(node, 'children');
      if (children && ts.isArrayLiteralExpression(children)) shellChildren = children;
    }
    node.forEachChild(visit);
  };
  visit(sf);
  if (!shellChildren) return [];
  const pages: string[] = [];
  const collect = (routes: TS.ArrayLiteralExpression): void => {
    for (const route of routes.elements) {
      if (!ts.isObjectLiteralExpression(route)) continue;
      const element = propertyNamed(route, 'element');
      if (element && ts.isCallExpression(element) && ts.isIdentifier(element.expression) && element.expression.text === 'lazyRoute') {
        const page = element.arguments[0];
        const spec = page && ts.isIdentifier(page) ? modules.get(page.text) : undefined;
        if (spec) pages.push(path.posix.join('src', `${spec.replace(/^\.\//, '')}.tsx`));
      }
      const nested = propertyNamed(route, 'children');
      if (nested && ts.isArrayLiteralExpression(nested)) collect(nested);
    }
  };
  collect(shellChildren);
  return pages;
}

function rendersThePageFrame(fileName: string, source: string): boolean {
  let found = false;
  const visit = (node: TS.Node): void => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'PageContainer') found = true;
    if (!found) node.forEachChild(visit);
  };
  visit(parse(fileName, source));
  return found;
}

const pages = pagesInsideTheShell(readFileSync(APP, 'utf8'));
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

describe('every page inside the shell renders the page frame (C112)', () => {
  it('finds the pages routed inside PageShell', () => {
    expect(pages.length).toBeGreaterThan(20);
    expect(pages).toEqual(expect.arrayContaining([
      'src/pages/Dashboard.tsx',
      'src/pages/calculators/CalculatorsLayout.tsx',
      'src/pages/calculators/PaycheckCalculator.tsx',
      'src/pages/calculators/Backtest.tsx',
      'src/pages/inputs/HouseholdTab.tsx',
    ]));
    expect(pages).not.toContain('src/pages/NotFound.tsx');
    expect(pages).not.toContain('src/pages/setup/SetupWizard.tsx');
  });

  it('each one renders <PageContainer>, unless it is on the short list', () => {
    const missing = pages.filter((p) => !MAY_SKIP_THE_FRAME.includes(p) && !rendersThePageFrame(p, read(p)));
    expect(missing).toEqual([]);
  });

  it('the short list names only shell pages that still skip the frame', () => {
    const stale = MAY_SKIP_THE_FRAME.filter((p) => !pages.includes(p) || rendersThePageFrame(p, read(p)));
    expect(stale).toEqual([]);
  });

  it('the detector sees the frame as an element, not as a word', () => {
    expect(rendersThePageFrame('a.tsx', 'export default () => <PageContainer width="full"><h1>x</h1></PageContainer>;')).toBe(true);
    expect(rendersThePageFrame('b.tsx', 'export default () => <PageContainer />;')).toBe(true);
    expect(rendersThePageFrame('c.tsx', "// PageContainer\nconst s = 'PageContainer';\nexport default () => <div className=\"px-6\" />;")).toBe(false);
  });
});
