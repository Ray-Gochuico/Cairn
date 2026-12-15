import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DB_URL } from '../../src/lib/backup-restore';
import { shimKeyForDbUrl } from '../../src/lib/browser-shims/shim-db-constants';
import { REAL_SHIM_PREFIX, recordFor } from '../../scripts/drive/shim-hooks/marks';
import { DRIVE_SHIM_HOOKS, HOOKED_SHIMS } from '../../scripts/drive/shim-hooks/aliases';

const ROOT = path.resolve(__dirname, '..', '..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

const exportedNames = (source: string): string[] =>
  [...source.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]).filter((name) => name !== 'sameSurfaceAsShim').sort();

const classMethods = (source: string, className: string): string[] => {
  const start = source.indexOf(`class ${className}`);
  const body = source.slice(start, source.indexOf('\n}', start));
  return [...body.matchAll(/^ {2}(?:static )?(?:async )?(\w+)(?:<[^>]*>)?\(/gm)].map((m) => m[1]).filter((name) => name !== 'constructor').sort();
};

const declaredModule = (name: string): string => {
  const source = read('scripts/drive/shim-hooks/real-shims.d.ts');
  const start = source.indexOf(`declare module '${REAL_SHIM_PREFIX}/${name}'`);
  return source.slice(start, source.indexOf('\n}\n', start) + 2);
};

describe('the driver shim hooks match the browser shims they wrap', () => {
  it('declares and wraps every function the file shim exports', () => {
    const shim = exportedNames(read('src/lib/browser-shims/plugin-fs.ts'));
    expect(shim).toEqual(['exists', 'mkdir', 'readDir', 'remove', 'writeFile']);
    const declared = [...declaredModule('plugin-fs').matchAll(/export function (\w+)/g)].map((m) => m[1]).sort();
    expect(declared).toEqual(shim);
    expect(exportedNames(read('scripts/drive/shim-hooks/plugin-fs.ts'))).toEqual(shim);
  });

  it('declares and wraps every method of the database shim', () => {
    const shim = classMethods(read('src/lib/browser-shims/plugin-sql.ts'), 'Database');
    expect(shim).toEqual(['close', 'execute', 'executeBatch', 'load', 'select']);
    expect(classMethods(declaredModule('plugin-sql').replace(/^ {4}/gm, '  '), 'Database')).toEqual(shim);
    expect(classMethods(read('scripts/drive/shim-hooks/plugin-sql.ts'), 'Database')).toEqual(shim);
  });

  it('relies on the database shim keeping its sql.js database in db and saving through db.export()', () => {
    const shim = read('src/lib/browser-shims/plugin-sql.ts');
    expect(shim).toMatch(/private readonly db: SqlJsDatabase/);
    expect(shim).toMatch(/persist\(key, db\.export\(\)\)/);
    expect(shim).toMatch(/persist\(this\.key, this\.db\.export\(\)\)/);
  });

  it('keys saved copies the way the shim does', () => {
    expect(recordFor(DB_URL)).toBe(shimKeyForDbUrl(DB_URL));
    expect(recordFor('sqlite:other.db')).toBe(shimKeyForDbUrl('sqlite:other.db'));
  });

  it('swaps in a hook only for a module the base config already shims, and points the real name at that shim', () => {
    const base = read('vite.config.ts');
    expect(read('scripts/drive/vite.config.ts')).toMatch(/alias: process\.env\.VITE_BROWSER_SHIM === '1' \? DRIVE_SHIM_HOOKS : \[\]/);
    for (const name of HOOKED_SHIMS) {
      expect(base).toContain(`{ find: "@tauri-apps/${name}", replacement: path.join(shimDir, "${name}.ts") }`);
      expect(DRIVE_SHIM_HOOKS).toContainEqual({ find: `@tauri-apps/${name}`, replacement: path.join(ROOT, 'scripts', 'drive', 'shim-hooks', `${name}.ts`) });
      expect(DRIVE_SHIM_HOOKS).toContainEqual({ find: `${REAL_SHIM_PREFIX}/${name}`, replacement: path.join(ROOT, 'src', 'lib', 'browser-shims', `${name}.ts`) });
    }
  });
});
