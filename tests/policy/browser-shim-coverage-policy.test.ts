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

interface Alias {
  find: string;
  replacement: string;
}

interface TauriImport {
  module: string;
  names: string[];
  file: string;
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
  const isTauri = (node: TS.Node | undefined): node is TS.StringLiteral =>
    node !== undefined && ts.isStringLiteral(node) && node.text.startsWith('@tauri-apps/');
  const bound = (name: TS.BindingName | undefined): string[] =>
    name !== undefined && ts.isObjectBindingPattern(name)
      ? name.elements.map((e) => e.propertyName ?? e.name).filter(ts.isIdentifier).map((n) => n.text)
      : [];
  const visit = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node) && isTauri(node.moduleSpecifier) && !node.importClause?.isTypeOnly) {
      const clause = node.importClause;
      const names = clause?.name ? ['default'] : [];
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) if (!el.isTypeOnly) names.push((el.propertyName ?? el.name).text);
      }
      found.push({ module: node.moduleSpecifier.text, names, file: rel });
    } else if (ts.isExportDeclaration(node) && isTauri(node.moduleSpecifier) && !node.isTypeOnly) {
      const clause = node.exportClause;
      const names = clause && ts.isNamedExports(clause)
        ? clause.elements.filter((el) => !el.isTypeOnly).map((el) => (el.propertyName ?? el.name).text)
        : [];
      found.push({ module: node.moduleSpecifier.text, names, file: rel });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && isTauri(node.arguments[0])) {
      const parent = node.parent;
      let names: string[] = [];
      if (ts.isAwaitExpression(parent) && ts.isVariableDeclaration(parent.parent)) {
        names = bound(parent.parent.name);
      } else if (ts.isPropertyAccessExpression(parent) && parent.name.text === 'then' && ts.isCallExpression(parent.parent)) {
        const callback = parent.parent.arguments[0];
        if (callback !== undefined && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
          names = bound(callback.parameters[0]?.name);
        }
      }
      found.push({ module: node.arguments[0].text, names, file: rel });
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
    const shim = shimFileFor(i.module, aliases);
    if (shim === null) return `${i.module}: browser mode does not alias it`;
    if (!existsSync(shim)) return `${i.module}: aliased to ${path.relative(ROOT, shim)}, which does not exist`;
    return null;
  });
  const missing: string[] = [];
  for (const i of imports) {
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
    imports = files.flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return source.includes('@tauri-apps/') ? tauriImportsOf(file, source) : [];
    });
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

  it('without VITE_BROWSER_SHIM no @tauri-apps module is aliased, so the Tauri build resolves the real packages', () => {
    expect(shimAliases.length).toBeGreaterThan(0);
    expect(buildAliases).toEqual([]);
  });
});
