import { afterEach, describe, expect, it, vi } from 'vitest';
import packageJson from '../../../package.json';

const STUB = '/Users/you/Library/Application Support/com.raymondgochuico.cairn';

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('browser-shims/api-path — join works as the real one does for the paths the app builds (v1.8.0 app lane r12, F1)', () => {
  it('joins the statements folder and the archived file name, and the backups folder and a backup name', async () => {
    const { join } = await import('@/lib/browser-shims/api-path');
    expect(await join('/Users/you/Documents/Finance Statements', 'northwind-card-nov.pdf')).toBe(
      '/Users/you/Documents/Finance Statements/northwind-card-nov.pdf',
    );
    expect(await join('/Users/you/Documents/Finance Statements', 'northwind-card-nov (2).pdf')).toBe(
      '/Users/you/Documents/Finance Statements/northwind-card-nov (2).pdf',
    );
    expect(await join(STUB, 'backups')).toBe(`${STUB}/backups`);
    expect(await join(`${STUB}/backups`, 'cairn-20261211-090000.db')).toBe(`${STUB}/backups/cairn-20261211-090000.db`);
  });

  it('normalizes as Tauri does on macOS: one separator between parts, none at the end, . dropped, .. steps back, a later absolute part does not reset', async () => {
    const { join } = await import('@/lib/browser-shims/api-path');
    expect(await join('/Users/you/Statements/', 'a.pdf')).toBe('/Users/you/Statements/a.pdf');
    expect(await join('/Users/you//Statements///', '/a.pdf/')).toBe('/Users/you/Statements/a.pdf');
    expect(await join('users', 'tauri', 'avatar.png')).toBe('users/tauri/avatar.png');
    expect(await join('/a/./b', '../c', '.')).toBe('/a/c');
    expect(await join('/a', '..', '..', 'b')).toBe('/b');
    expect(await join('a', '..', '..', 'b')).toBe('b');
    expect(await join('/')).toBe('/');
  });
});

describe('browser-shims/api-path — the app folders are a stub path that warns once each (v1.8.0 app lane r12, F1)', () => {
  it('appDataDir and appConfigDir return the stub path and each warns once in the form the other shims use', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { appDataDir, appConfigDir } = await import('@/lib/browser-shims/api-path');
    expect(await appDataDir()).toBe(STUB);
    expect(await appDataDir()).toBe(STUB);
    expect(await appConfigDir()).toBe(STUB);
    expect(await appConfigDir()).toBe(STUB);
    expect(warn.mock.calls).toEqual([
      ['[browser-shim/api/path] appDataDir stubbed →', STUB],
      ['[browser-shim/api/path] appConfigDir stubbed →', STUB],
    ]);
  });
});

describe('browser-shims/api-app — getVersion (v1.8.0 app lane r12, F1)', () => {
  it('returns the version in package.json, with no warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { getVersion } = await import('@/lib/browser-shims/api-app');
    expect(await getVersion()).toBe(packageJson.version);
    expect(packageJson.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(warn).not.toHaveBeenCalled();
  });
});
