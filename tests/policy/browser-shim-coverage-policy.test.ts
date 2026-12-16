// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { loadConfigFromFile } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';
import { collectSourceFiles } from './source-walker';

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src');
const ts = createRequire(import.meta.url)('typescript') as typeof TS;
const ENV_KEYS = ['VITE_BROWSER_SHIM', 'VITE_SEED_DEMO', 'CAIRN_DEV_ROLE', 'CAIRN_DEV_NONCE', 'E2E_PORT_BASE'] as const;
const NOT_WRITTEN_OUT = 'a dynamic import whose module is not written out';

interface Alias {
  find: string;
  replacement: string;
}

interface TauriImport {
  module: string;
  names: string[];
  file: string;
  hides?: string;
}

async function tauriAliases(env: Record<string, string>): Promise<Alias[]> {
  const saved = ENV_KEYS.map((key) => [key, process.env[key]] as const);
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, env);
  try {
    const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, path.join(ROOT, 'vite.config.ts'), ROOT);
    const aliases = (loaded?.config.resolve?.alias ?? []) as Alias[];
    return aliases.filter((a) => typeof a.find === 'string' && a.find.startsWith('@tauri-apps/'));
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function tauriImportsOf(file: string, source: string): TauriImport[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const rel = path.relative(ROOT, file);
  const found: TauriImport[] = [];
  const isTauri = (node: TS.Node | undefined): node is TS.StringLiteralLike =>
    node !== undefined && ts.isStringLiteralLike(node) && node.text.startsWith('@tauri-apps/');
  const bound = (name: TS.BindingName | undefined): string[] | null => {
    if (name === undefined) return [];
    if (!ts.isObjectBindingPattern(name) || name.elements.some((e) => e.dotDotDotToken)) return null;
    const keys = name.elements.map((e) => e.propertyName ?? e.name);
    return keys.every(ts.isIdentifier) ? keys.map((k) => k.text) : null;
  };
  const add = (module: string, names: string[], hides: string | undefined): void => {
    found.push(hides === undefined ? { module, names, file: rel } : { module, names, file: rel, hides });
  };
  const visit = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node) && isTauri(node.moduleSpecifier) && !node.importClause?.isTypeOnly) {
      const clause = node.importClause;
      const names = clause?.name ? ['default'] : [];
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) if (!el.isTypeOnly) names.push((el.propertyName ?? el.name).text);
      }
      const whole = clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)
        ? `a namespace import (import * as ${clause.namedBindings.name.text})`
        : undefined;
      add(node.moduleSpecifier.text, names, whole);
    } else if (ts.isExportDeclaration(node) && isTauri(node.moduleSpecifier) && !node.isTypeOnly) {
      const clause = node.exportClause;
      const names = clause && ts.isNamedExports(clause)
        ? clause.elements.filter((el) => !el.isTypeOnly).map((el) => (el.propertyName ?? el.name).text)
        : [];
      const whole = clause === undefined
        ? 'a star re-export (export *)'
        : ts.isNamespaceExport(clause) ? `a namespace re-export (export * as ${clause.name.text})` : undefined;
      add(node.moduleSpecifier.text, names, whole);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && isTauri(node.arguments[0])) {
      const parent = node.parent;
      let names: string[] | null = null;
      if (ts.isAwaitExpression(parent) && ts.isVariableDeclaration(parent.parent)) {
        names = bound(parent.parent.name);
      } else if (ts.isPropertyAccessExpression(parent) && parent.name.text === 'then' && ts.isCallExpression(parent.parent)) {
        const callback = parent.parent.arguments[0];
        if (callback !== undefined && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
          names = bound(callback.parameters[0]?.name);
        }
      } else if (ts.isExpressionStatement(ts.isAwaitExpression(parent) || ts.isVoidExpression(parent) ? parent.parent : parent)) {
        names = [];
      }
      add(node.arguments[0].text, names ?? [], names === null ? 'a dynamic import kept whole (not destructured)' : undefined);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && !(node.arguments[0] !== undefined && ts.isStringLiteralLike(node.arguments[0]))) {
      add(node.arguments[0]?.getText(sf) ?? '', [], NOT_WRITTEN_OUT);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function valueExportsOf(file: string): Set<string> {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const names = new Set<string>();
  const marked = (node: TS.Node, kind: TS.SyntaxKind) =>
    ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
  for (const st of sf.statements) {
    if (ts.isExportAssignment(st)) {
      names.add('default');
    } else if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      if (st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) if (!el.isTypeOnly) names.add(el.name.text);
      } else if (st.exportClause && ts.isNamespaceExport(st.exportClause)) {
        names.add(st.exportClause.name.text);
      } else if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const target = path.resolve(path.dirname(file), `${st.moduleSpecifier.text}.ts`);
        for (const name of valueExportsOf(target)) if (name !== 'default') names.add(name);
      }
    } else if (marked(st, ts.SyntaxKind.ExportKeyword)) {
      if (marked(st, ts.SyntaxKind.DefaultKeyword)) names.add('default');
      else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) names.add(st.name.text);
      else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.add(d.name.text);
      }
    }
  }
  return names;
}

function shimFileFor(module: string, aliases: readonly Alias[]): string | null {
  const alias = aliases.find((a) => module === a.find || module.startsWith(`${a.find}/`));
  return alias === undefined ? null : alias.replacement + module.slice(alias.find.length);
}

function judge(imports: readonly TauriImport[], aliases: readonly Alias[]): { unaliased: string[]; missing: string[] } {
  const filesBy = (key: (i: TauriImport) => string | null) => {
    const map = new Map<string, Set<string>>();
    for (const i of imports) {
      const k = key(i);
      if (k !== null) map.set(k, (map.get(k) ?? new Set()).add(i.file));
    }
    return [...map].map(([k, files]) => `${k} (imported by ${[...files].sort().join(', ')})`).sort();
  };
  const unaliased = filesBy((i) => {
    if (i.hides === NOT_WRITTEN_OUT) return null;
    const shim = shimFileFor(i.module, aliases);
    if (shim === null) return `${i.module}: browser mode does not alias it`;
    if (!existsSync(shim)) return `${i.module}: aliased to ${path.relative(ROOT, shim)}, which does not exist`;
    return null;
  });
  const missing: string[] = [];
  for (const i of imports) {
    if (i.hides !== undefined) missing.push(`${i.module}: ${i.hides} hides which names it takes (imported by ${i.file})`);
    const shim = shimFileFor(i.module, aliases);
    const exported = shim !== null && existsSync(shim) ? valueExportsOf(shim) : new Set<string>();
    for (const name of i.names) {
      if (exported.has(name)) continue;
      const where = shim === null ? 'which has no shim' : `which ${path.relative(ROOT, shim)} does not export`;
      missing.push(`${i.module} ${name}, ${where} (imported by ${i.file})`);
    }
  }
  return { unaliased, missing: [...new Set(missing)].sort() };
}

describe('browser mode puts a shim in place of every Tauri module src imports (v1.8.0 app lane r12, F1)', () => {
  let shimAliases: Alias[] = [];
  let buildAliases: Alias[] = [];
  let imports: TauriImport[] = [];

  beforeAll(async () => {
    shimAliases = await tauriAliases({ VITE_BROWSER_SHIM: '1' });
    buildAliases = await tauriAliases({});
    const files = await collectSourceFiles(SRC);
    imports = files.flatMap((file) => tauriImportsOf(file, readFileSync(file, 'utf8')));
  });

  it('every @tauri-apps module that src imports is aliased to a shim file when VITE_BROWSER_SHIM=1', () => {
    expect(judge(imports, shimAliases).unaliased).toEqual([]);
  });

  it('every name src imports from a @tauri-apps module is exported by the shim that browser mode puts in its place', () => {
    expect(judge(imports, shimAliases).missing).toEqual([]);
  });

  it('the checks see static, default and dynamic imports, leave out type-only names, and catch a module or a name with no shim', () => {
    expect(imports).toContainEqual({ module: '@tauri-apps/api/core', names: ['invoke'], file: 'src/db/tauri-adapter.ts' });
    expect(imports).toContainEqual({ module: '@tauri-apps/plugin-sql', names: ['default'], file: 'src/db/tauri-adapter.ts' });
    expect(imports).toContainEqual({ module: '@tauri-apps/plugin-opener', names: ['openUrl'], file: 'src/db/boot-error-screen.ts' });
    expect(imports).toContainEqual({ module: '@tauri-apps/plugin-updater', names: ['check'], file: 'src/components/settings/UpdaterSection.tsx' });
    const made = tauriImportsOf(
      path.join(SRC, 'made-up.ts'),
      [
        "import { invoke, notThere } from '@tauri-apps/api/core';",
        "import type { Nope } from '@tauri-apps/api/window';",
        "export async function f() { const { nor } = await import('@tauri-apps/api/event'); return nor; }",
      ].join('\n'),
    );
    expect(judge(made, shimAliases)).toEqual({
      unaliased: ['@tauri-apps/api/event: browser mode does not alias it (imported by src/made-up.ts)'],
      missing: [
        '@tauri-apps/api/core notThere, which src/lib/browser-shims/api-core.ts does not export (imported by src/made-up.ts)',
        '@tauri-apps/api/event nor, which has no shim (imported by src/made-up.ts)',
      ],
    });
  });

  it.each([
    ['a namespace import', "import * as P from '@tauri-apps/api/path';\nexport const f = (p: string) => P.basename(p);", '@tauri-apps/api/path: a namespace import (import * as P)'],
    ['a dynamic import kept whole by await', "export async function f() { const m = await import('@tauri-apps/api/app'); return m.getName(); }", '@tauri-apps/api/app: a dynamic import kept whole (not destructured)'],
    ['a dynamic import kept whole by then', "export const f = () => import('@tauri-apps/api/app').then((m) => m.getName());", '@tauri-apps/api/app: a dynamic import kept whole (not destructured)'],
    ['a dynamic import destructured by a computed key', "export async function f() { const { ['getName']: g } = await import('@tauri-apps/api/app'); return g(); }", '@tauri-apps/api/app: a dynamic import kept whole (not destructured)'],
    ['a dynamic import destructured with a rest element', "export async function f() { const { join, ...rest } = await import('@tauri-apps/api/path'); return [join, rest]; }", '@tauri-apps/api/path: a dynamic import kept whole (not destructured)'],
    ['a star re-export', "export * from '@tauri-apps/api/path';", '@tauri-apps/api/path: a star re-export (export *)'],
    ['a namespace re-export', "export * as P from '@tauri-apps/api/path';", '@tauri-apps/api/path: a namespace re-export (export * as P)'],
  ])('refuses %s of a @tauri-apps module outright, naming the file and the form (v1.8.0 app lane r13, G3)', (_form, source, refused) => {
    expect(judge(tauriImportsOf(path.join(SRC, 'made-up.ts'), source), shimAliases)).toEqual({
      unaliased: [],
      missing: [`${refused} hides which names it takes (imported by src/made-up.ts)`],
    });
  });

  it('a destructured dynamic import, a destructured then and every other form allowed before stay allowed and checked (v1.8.0 app lane r13, G3)', () => {
    const made = tauriImportsOf(
      path.join(SRC, 'made-up.ts'),
      [
        "import type * as T from '@tauri-apps/api/path';",
        "import '@tauri-apps/api/app';",
        "import { appDataDir as dir } from '@tauri-apps/api/path';",
        "export { getVersion } from '@tauri-apps/api/app';",
        "export type { Update } from '@tauri-apps/plugin-updater';",
        "export type U = typeof T;",
        "export async function f() { const { join } = await import('@tauri-apps/api/path'); await import('@tauri-apps/api/app'); return [dir, join]; }",
        "export const g = () => import('@tauri-apps/api/app').then(({ getVersion, getName }) => [getVersion, getName]);",
        "export const h = () => import('@tauri-apps/api/path').then(() => null);",
      ].join('\n'),
    );
    expect(made).toEqual([
      { module: '@tauri-apps/api/app', names: [], file: 'src/made-up.ts' },
      { module: '@tauri-apps/api/path', names: ['appDataDir'], file: 'src/made-up.ts' },
      { module: '@tauri-apps/api/app', names: ['getVersion'], file: 'src/made-up.ts' },
      { module: '@tauri-apps/api/path', names: ['join'], file: 'src/made-up.ts' },
      { module: '@tauri-apps/api/app', names: [], file: 'src/made-up.ts' },
      { module: '@tauri-apps/api/app', names: ['getVersion', 'getName'], file: 'src/made-up.ts' },
      { module: '@tauri-apps/api/path', names: [], file: 'src/made-up.ts' },
    ]);
    expect(judge(made, shimAliases)).toEqual({
      unaliased: [],
      missing: ['@tauri-apps/api/app getName, which src/lib/browser-shims/api-app.ts does not export (imported by src/made-up.ts)'],
    });
  });

  it.each([
    ['a template literal with a substitution', 'export const f = (name: string) => import(`@tauri-apps/api/${name}`);', '`@tauri-apps/api/${name}`'],
    ['an identifier', 'export const f = (moduleName: string) => import(moduleName);', 'moduleName'],
    ['a string joined with +', "export const f = (part: string) => import('@tauri-apps/' + part);", "'@tauri-apps/' + part"],
    ['a call', "const spec = () => './made-up-too';\nexport const f = () => import(spec());", 'spec()'],
  ])('refuses a dynamic import whose module is given by %s, whatever module it loads, naming the file and the form (v1.8.0 app lane r14, H3)', (_form, source, specifier) => {
    expect(judge(tauriImportsOf(path.join(SRC, 'made-up.ts'), source), shimAliases)).toEqual({
      unaliased: [],
      missing: [`${specifier}: a dynamic import whose module is not written out hides which names it takes (imported by src/made-up.ts)`],
    });
  });

  it('a dynamic import whose module is a template literal with no substitutions is seen and checked as one in quotes, and a plain one of another module stays allowed (v1.8.0 app lane r14, H3)', () => {
    const made = (source: string) => tauriImportsOf(path.join(SRC, 'made-up.ts'), source);
    const quoted = "export async function f() { const { join } = await import('@tauri-apps/api/path'); const m = await import('@tauri-apps/api/app'); return [join, m]; }";
    const template = 'export async function f() { const { join } = await import(`@tauri-apps/api/path`); const m = await import(`@tauri-apps/api/app`); return [join, m]; }';
    expect(made(template)).toEqual(made(quoted));
    expect(judge(made(template), shimAliases).missing).toEqual([
      '@tauri-apps/api/app: a dynamic import kept whole (not destructured) hides which names it takes (imported by src/made-up.ts)',
    ]);
    expect(made("export const g = () => import('./made-up-too');\nexport const h = () => import(`@/lib/made-up-too`);")).toEqual([]);
  });

  it('without VITE_BROWSER_SHIM no @tauri-apps module is aliased, so the Tauri build resolves the real packages', () => {
    expect(shimAliases.length).toBeGreaterThan(0);
    expect(buildAliases).toEqual([]);
  });
});
