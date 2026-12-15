import { describe, expect, it } from 'vitest';
import type { DevStamp } from '../../scripts/dev-servers';
import {
  DRIVE_PORT_BASE_DEFAULT,
  decideServer,
  driveNonce,
  driveServersFor,
  isDriveNonce,
  serverFor,
} from '../../scripts/drive/server-plan';

const TREE = '/trees/verify-driver';

const servers = (() => {
  const result = driveServersFor({});
  if (!result.ok) throw new Error(result.error);
  return result;
})();

const stamp = (over: Partial<DevStamp> = {}): DevStamp => ({
  root: TREE,
  role: 'seed',
  port: 1822,
  seed: true,
  shim: true,
  nonce: 'drive-1234',
  pid: 4242,
  head: null,
  cacheDir: `${TREE}/.vite.local/drive-seed`,
  ...over,
});

describe('driveServersFor', () => {
  it('runs on its own pair, 1822 for the seed profile and 1823 for the empty one', () => {
    expect(DRIVE_PORT_BASE_DEFAULT).toBe(1822);
    expect(servers.base).toBe(1822);
    expect(serverFor(servers, 'seed')).toMatchObject({ role: 'seed', port: 1822, seed: true, shim: true, script: 'dev:browser:seed' });
    expect(serverFor(servers, 'empty')).toMatchObject({ role: 'fresh', port: 1823, seed: false, shim: true, script: 'dev:browser:fresh' });
  });

  it('moves the pair with DRIVE_PORT_BASE', () => {
    const moved = driveServersFor({ DRIVE_PORT_BASE: '3100' });
    expect(moved.ok && [serverFor(moved, 'seed').port, serverFor(moved, 'empty').port]).toEqual([3100, 3101]);
  });

  it('refuses a base that would share a port with tauri dev, the hand-run shim or the e2e pair', () => {
    for (const base of ['1419', '1420', '1421', '1422', '1423']) {
      const result = driveServersFor({ DRIVE_PORT_BASE: base });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/DRIVE_PORT_BASE[\s\S]*1822/);
    }
  });

  it('refuses a base the browser cannot reach or that is not a port', () => {
    for (const base of ['1722', 'abc', '80', '65535', '']) {
      const result = driveServersFor({ DRIVE_PORT_BASE: base });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/DRIVE_PORT_BASE/);
    }
  });
});

describe('driveNonce', () => {
  it('marks the servers the driver starts', () => {
    expect(isDriveNonce(driveNonce())).toBe(true);
    expect(driveNonce()).not.toBe(driveNonce());
    expect(isDriveNonce('5f0c9a52-playwright')).toBe(false);
    expect(isDriveNonce(null)).toBe(false);
  });
});

describe('decideServer', () => {
  const seed = serverFor(servers, 'seed');

  it('starts a server when the port is free', () => {
    expect(decideServer({ kind: 'free' }, seed, TREE)).toEqual({ action: 'start' });
  });

  it('reuses a server the driver started earlier in this tree', () => {
    expect(decideServer({ kind: 'stamp', stamp: stamp() }, seed, TREE)).toEqual({ action: 'reuse', stamp: stamp() });
  });

  it('refuses a server whose dev-stamp root is another tree, naming that tree and the fix', () => {
    const decision = decideServer({ kind: 'stamp', stamp: stamp({ root: '/trees/main' }) }, seed, TREE);
    expect(decision.action).toBe('refuse');
    if (decision.action === 'refuse') {
      expect(decision.message).toMatch(/1822[\s\S]*\/trees\/main[\s\S]*DRIVE_PORT_BASE/);
      expect(decision.message).not.toMatch(/!/);
    }
  });

  it('refuses a server from this tree that the driver did not start', () => {
    for (const nonce of [null, 'playwright-run']) {
      const decision = decideServer({ kind: 'stamp', stamp: stamp({ nonce }) }, seed, TREE);
      expect(decision.action).toBe('refuse');
      if (decision.action === 'refuse') expect(decision.message).toMatch(/did not start[\s\S]*4242[\s\S]*DRIVE_PORT_BASE/);
    }
  });

  it('refuses a driver server of the wrong profile and says how to stop it', () => {
    const decision = decideServer({ kind: 'stamp', stamp: stamp({ role: 'fresh', seed: false }) }, seed, TREE);
    expect(decision.action).toBe('refuse');
    if (decision.action === 'refuse') expect(decision.message).toMatch(/seed[\s\S]*npm run drive -- stop/);
  });

  it('refuses a port that answers but is not a Cairn dev server', () => {
    const decision = decideServer({ kind: 'other', detail: '200 text/html' }, seed, TREE);
    expect(decision.action).toBe('refuse');
    if (decision.action === 'refuse') expect(decision.message).toMatch(/not a Cairn dev server[\s\S]*lsof -nP -iTCP:1822/);
  });
});
