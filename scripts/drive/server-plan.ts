import { randomUUID } from 'node:crypto';
import { assertServerIdentity, samePath } from '../../e2e/identity';
import { e2eServersFor, type E2eServer } from '../../e2e/servers';
import { DEV_ROLE_PORTS, devPortsFromEnv, type DevStamp } from '../dev-servers';
import type { Profile } from './args';

export const DRIVE_PORT_BASE_DEFAULT = 1822;
export const DRIVE_NONCE_PREFIX = 'drive-';

export interface DriveServers {
  base: number;
  seed: E2eServer;
  empty: E2eServer;
}

export type DriveServersResult = ({ ok: true } & DriveServers) | { ok: false; error: string };

const RESERVED_PORTS: readonly number[] = Object.values(DEV_ROLE_PORTS);

export function driveServersFor(env: { DRIVE_PORT_BASE?: string }): DriveServersResult {
  const raw = env.DRIVE_PORT_BASE ?? String(DRIVE_PORT_BASE_DEFAULT);
  const fix = `Pick another base, such as DRIVE_PORT_BASE=${DRIVE_PORT_BASE_DEFAULT} (the default), or unset it.`;
  if (raw === '') return { ok: false, error: `DRIVE_PORT_BASE is set but empty. ${fix}` };
  try {
    devPortsFromEnv({ E2E_PORT_BASE: raw });
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/^E2E_PORT_BASE/, 'the base') : String(error);
    return { ok: false, error: `DRIVE_PORT_BASE="${raw}" cannot be used: ${reason} ${fix}` };
  }
  const base = Number(raw);
  if (RESERVED_PORTS.includes(base) || RESERVED_PORTS.includes(base + 1)) {
    return {
      ok: false,
      error: `DRIVE_PORT_BASE=${base} would put the driver on ${base}/${base + 1}, which share a port with tauri dev (1420), the hand-run shim (1421) or the e2e suite (1422/1423). ${fix}`,
    };
  }
  const pair = e2eServersFor({ E2E_PORT_BASE: String(base) });
  return { ok: true, base, seed: pair.seeded, empty: pair.fresh };
}

export function serverFor(servers: DriveServers, profile: Profile): E2eServer {
  return profile === 'seed' ? servers.seed : servers.empty;
}

export function driveNonce(): string {
  return `${DRIVE_NONCE_PREFIX}${randomUUID()}`;
}

export function isDriveNonce(nonce: string | null): boolean {
  return typeof nonce === 'string' && nonce.startsWith(DRIVE_NONCE_PREFIX);
}

export type Probe = { kind: 'free' } | { kind: 'other'; detail: string } | { kind: 'stamp'; stamp: DevStamp };

export type ServerDecision = { action: 'start' } | { action: 'reuse'; stamp: DevStamp } | { action: 'refuse'; message: string };

const MOVE = 'or run the driver on another pair with DRIVE_PORT_BASE=<port>';

export function decideServer(probe: Probe, server: E2eServer, tree: string): ServerDecision {
  const port = server.port;
  if (probe.kind === 'free') return { action: 'start' };
  if (probe.kind === 'other') {
    return {
      action: 'refuse',
      message: `Port ${port} answers (${probe.detail}) but it is not a Cairn dev server. Free the port (see who holds it with: lsof -nP -iTCP:${port} -sTCP:LISTEN), ${MOVE}.`,
    };
  }
  const { stamp } = probe;
  if (!samePath(stamp.root, tree)) {
    return {
      action: 'refuse',
      message: `Port ${port} has a dev server for another tree: ${stamp.root}. The driver only drives this tree (${tree}). Stop that server from its own tree, ${MOVE}.`,
    };
  }
  if (!isDriveNonce(stamp.nonce)) {
    return {
      action: 'refuse',
      message: `Port ${port} has a dev server from this tree that the driver did not start (pid ${stamp.pid}). Stop it (kill ${stamp.pid}), ${MOVE}.`,
    };
  }
  try {
    assertServerIdentity(stamp, {
      root: tree,
      nonce: null,
      seed: server.seed,
      role: server.role,
      shim: server.shim,
      port,
      label: server.name,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message.replace(/^\[e2e\/identity\] /, '') : String(error);
    return {
      action: 'refuse',
      message: `Port ${port} has a driver server that does not fit the ${server.role === 'seed' ? 'seed' : 'empty'} profile: ${detail} Stop it with: npm run drive -- stop`,
    };
  }
  return { action: 'reuse', stamp };
}
