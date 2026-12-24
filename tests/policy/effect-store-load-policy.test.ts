import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ts = createRequire(import.meta.url)('typescript') as typeof TS;
const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src');
const PAGE_OWNED = [path.join(SRC, 'pages') + path.sep, path.join(SRC, 'stores') + path.sep];
const STORE_HOOK = /^use[A-Z]\w*Store$/;
const LOAD_ACTION = /^load/;
const EFFECTS: ReadonlySet<string> = new Set(['useEffect', 'useLayoutEffect']);

const MAY_LOAD_IN_AN_EFFECT = [
  'src/components/charts/SectorDonut.tsx',
  'src/components/dashboard/TodaysTriviaCard.tsx',
  'src/components/dialogs/PdfReviewModal.tsx',
  'src/components/forms/HouseholdForm.tsx',
  'src/components/inputs/ValueHistorySection.tsx',
  'src/components/investments/manage/AccountBalanceHistory.tsx',
  'src/components/investments/manage/TickersPanel.tsx',
  'src/components/layout/PageShell.tsx',
  'src/components/layout/Sidebar.tsx',
  'src/components/layout/use-monthly-input-pending.ts',
  'src/components/settings/AdvancedSection.tsx',
  'src/components/settings/ChartColorsSection.tsx',
  'src/components/settings/NotificationsSection.tsx',
  'src/components/settings/RefreshSection.tsx',
  'src/components/settings/SidebarSection.tsx',
  'src/components/settings/StatementsSection.tsx',
  'src/legal/AppDisclaimerGate.tsx',
  'src/lib/calculators/use-household-tax-context.ts',
];

type Fn = TS.ArrowFunction | TS.FunctionExpression | TS.FunctionDeclaration;

function isStoreHookCall(e: TS.Expression): e is TS.CallExpression {
  return ts.isCallExpression(e) && ts.isIdentifier(e.expression) && STORE_HOOK.test(e.expression.text);
}

function effectStoreLoads(source: string, fileName: string): string[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const loadNames = new Set<string>();
  const wholeStores = new Set<string>();
  const localFns = new Map<string, Fn>();

  const bind = (node: TS.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const init = node.initializer;
      if (ts.isIdentifier(node.name) && isStoreHookCall(init)) {
        const selector = init.arguments[0];
        if (selector === undefined) wholeStores.add(node.name.text);
        else if (
          (ts.isArrowFunction(selector) || ts.isFunctionExpression(selector))
          && ts.isPropertyAccessExpression(selector.body)
          && LOAD_ACTION.test(selector.body.name.text)
        ) loadNames.add(node.name.text);
      }
      if (ts.isObjectBindingPattern(node.name) && isStoreHookCall(init)) {
        for (const el of node.name.elements) {
          const key = (el.propertyName ?? el.name).getText(sf);
          if (LOAD_ACTION.test(key) && ts.isIdentifier(el.name)) loadNames.add(el.name.text);
        }
      }
      if (ts.isIdentifier(node.name)) {
        let fn: TS.Expression = init;
        if (ts.isCallExpression(fn) && ts.isIdentifier(fn.expression) && fn.expression.text === 'useCallback' && fn.arguments[0]) {
          fn = fn.arguments[0];
        }
        if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) localFns.set(node.name.text, fn);
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name && node.body) localFns.set(node.name.text, node);
    ts.forEachChild(node, bind);
  };
  bind(sf);

  const isStoreLoad = (call: TS.CallExpression): boolean => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return loadNames.has(callee.text);
    if (!ts.isPropertyAccessExpression(callee) || !LOAD_ACTION.test(callee.name.text)) return false;
    let root: TS.Expression = callee.expression;
    while (ts.isCallExpression(root) || ts.isPropertyAccessExpression(root)) root = root.expression;
    return ts.isIdentifier(root) && (STORE_HOOK.test(root.text) || wholeStores.has(root.text));
  };

  const reachesLoad = (node: TS.Node, seen: Set<string>): string | null => {
    if (ts.isIdentifier(node) && localFns.has(node.text) && !seen.has(node.text)) {
      seen.add(node.text);
      const inner = reachesLoad(localFns.get(node.text)!, seen);
      return inner ? `${node.text} -> ${inner}` : null;
    }
    let found: string | null = null;
    const visit = (n: TS.Node): void => {
      if (found) return;
      if (ts.isCallExpression(n)) {
        if (isStoreLoad(n)) {
          found = n.expression.getText(sf);
          return;
        }
        const callee = n.expression;
        if (ts.isIdentifier(callee) && localFns.has(callee.text) && !seen.has(callee.text)) {
          seen.add(callee.text);
          const inner = reachesLoad(localFns.get(callee.text)!, seen);
          if (inner) {
            found = `${callee.text} -> ${inner}`;
            return;
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return found;
  };

  const hits: string[] = [];
  const findEffects = (node: TS.Node): void => {
    if (ts.isCallExpression(node) && node.arguments[0]) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
      if (EFFECTS.has(name)) {
        const load = reachesLoad(node.arguments[0], new Set());
        if (load) hits.push(`line ${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}: ${load}`);
      }
    }
    ts.forEachChild(node, findEffects);
  };
  findEffects(sf);
  return hits;
}

async function filesThatLoadInAnEffect(): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  for (const file of await collectSourceFiles(SRC)) {
    if (PAGE_OWNED.some((dir) => file.startsWith(dir))) continue;
    const hits = effectStoreLoads(await readFile(file, 'utf8'), file);
    if (hits.length > 0) found.set(path.relative(ROOT, file).split(path.sep).join('/'), hits);
  }
  return found;
}

describe('pages own their loads: outside src/pages, only the named files load a store in an effect (C083)', () => {
  it('no other file loads a store in an effect', async () => {
    const found = await filesThatLoadInAnEffect();
    const unnamed = [...found.keys()].filter((f) => !MAY_LOAD_IN_AN_EFFECT.includes(f)).sort();
    expect(
      unnamed.map((f) => `${f} (${found.get(f)!.join('; ')})`),
      'Load the store in the page that shows this component, and let the component only read it',
    ).toEqual([]);
  });

  it('every named file still loads a store in an effect (a file that stopped comes off the list)', async () => {
    const found = await filesThatLoadInAnEffect();
    expect(MAY_LOAD_IN_AN_EFFECT.filter((f) => !found.has(f))).toEqual([]);
  });

  it('the net worth chart and both donuts are not on the list', () => {
    expect(MAY_LOAD_IN_AN_EFFECT).not.toContain('src/components/charts/AssetValueChart.tsx');
    expect(MAY_LOAD_IN_AN_EFFECT).not.toContain('src/components/charts/AssetsDonut.tsx');
    expect(MAY_LOAD_IN_AN_EFFECT).not.toContain('src/components/charts/LiabilitiesDonut.tsx');
  });

  describe('what counts as loading a store in an effect', () => {
    const check = (source: string) => effectStoreLoads(source, 'probe.tsx');

    it('a load picked from a store and called in an effect', () => {
      expect(check('const loadLoans = useLoansStore((s) => s.load);\nuseEffect(() => { loadLoans(); }, [loadLoans]);')).toEqual([
        'line 2: loadLoans',
      ]);
    });

    it('a load called through getState in an effect, with an argument', () => {
      expect(check('useEffect(() => { void useTaxRulesStore.getState().loadYear(year); }, [year]);')).toEqual([
        'line 1: useTaxRulesStore.getState().loadYear',
      ]);
    });

    it('a load taken apart from the whole store, or called on it', () => {
      expect(check('const { tickers, load } = useTickersStore();\nuseEffect(() => { load(); }, [load]);')).toEqual(['line 2: load']);
      expect(check('const store = useGoalsStore();\nuseLayoutEffect(() => { store.load(); }, [store]);')).toEqual([
        'line 2: store.load',
      ]);
    });

    it('a load reached through a callback the effect calls or is given', () => {
      const reload = 'const loadA = useAccountsStore((s) => s.load);\nconst reload = useCallback(() => { loadA(); }, [loadA]);\n';
      expect(check(`${reload}useEffect(() => { reload(); }, [reload]);`)).toEqual(['line 3: reload -> loadA']);
      expect(check(`${reload}useEffect(reload, [reload]);`)).toEqual(['line 3: reload -> loadA']);
    });

    it('a load inside a promise chain in an effect', () => {
      expect(check('const loadA = useAccountsStore((s) => s.load);\nuseEffect(() => { void ready.then(() => loadA()); }, []);')).toEqual([
        'line 2: loadA',
      ]);
    });

    it('not a load in a click handler, nor a load that is not a store\'s', () => {
      expect(check('const loadA = useAccountsStore((s) => s.load);\nconst onClick = () => loadA();')).toEqual([]);
      expect(check('function Card({ load }) { useEffect(() => { load(); }, [load]); }')).toEqual([]);
      expect(check('const accounts = useAccountsStore((s) => s.accounts);\nuseEffect(() => { accounts.forEach(draw); }, [accounts]);')).toEqual([]);
    });
  });
});
