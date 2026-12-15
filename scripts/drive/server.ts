import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { E2eServer } from '../../e2e/servers';
import { samePath } from '../../e2e/identity';
import { DEV_CACHE_FOLDER, DEV_STAMP_PATH, type DevStamp } from '../dev-servers';
import { liveLeases, readOwner, stopRefusal, writeOwner, type Owner } from './leases';
import { decideServer, driveNonce, isDriveNonce, type Probe } from './server-plan';
import { DRIVE_TREE, shown } from './tree';

export const SERVER_START_TIMEOUT_MS = 120_000;
const STOP_TIMEOUT_MS = 10_000;
const DRIVE_VITE_CONFIG = 'scripts/drive/vite.config.ts';

export class DriveEnvironmentError extends Error {}

export interface ServerHandle {
  server: E2eServer;
  stamp: DevStamp;
  started: boolean;
  leaderPid: number | null;
  logFile: string;
  owner: Owner | null;
}

function logFileFor(server: E2eServer): string {
  return path.join(DRIVE_TREE, DEV_CACHE_FOLDER, 'drive', `${server.role}-${server.port}.log`);
}

export function leaseDirFor(server: E2eServer): string {
  return logFileFor(server).replace(/\.log$/, '.runs');
}

export function ownerFileFor(server: E2eServer): string {
  return logFileFor(server).replace(/\.log$/, '.owner.json');
}

function refused(error: unknown): boolean {
  const cause = error instanceof Error ? (error as Error & { cause?: { code?: string } }).cause : undefined;
  return cause?.code === 'ECONNREFUSED';
}

export async function probe(server: E2eServer): Promise<Probe> {
  try {
    const res = await fetch(`${server.url}${DEV_STAMP_PATH}`, { signal: AbortSignal.timeout(3000) });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.includes('application/json')) {
      return { kind: 'other', detail: `${res.status} ${type || 'no content type'}` };
    }
    return { kind: 'stamp', stamp: (await res.json()) as DevStamp };
  } catch (error) {
    if (refused(error)) return { kind: 'free' };
    const detail = error instanceof Error && error.name === 'TimeoutError' ? 'no answer within 3 s' : String(error);
    return { kind: 'other', detail };
  }
}

function logTail(file: string, lines = 15): string {
  if (!existsSync(file)) return '(no server log)';
  return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines).map((l) => `    ${l}`).join('\n');
}

function spawnServer(server: E2eServer, base: number, nonce: string, logFile: string): ChildProcess {
  mkdirSync(path.dirname(logFile), { recursive: true });
  const log = openSync(logFile, 'w');
  const env: NodeJS.ProcessEnv = { ...process.env, E2E_PORT_BASE: String(base), CAIRN_DEV_NONCE: nonce };
  delete env.CAIRN_DEV_ROLE;
  if (!server.seed) delete env.VITE_SEED_DEMO;
  const child = spawn('npm', ['run', server.script, '--', '--config', DRIVE_VITE_CONFIG], {
    cwd: DRIVE_TREE,
    env,
    detached: true,
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  child.unref();
  return child;
}

async function waitForStamp(server: E2eServer, child: ChildProcess, nonce: string, logFile: string): Promise<DevStamp> {
  const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
  let exited: number | null = null;
  child.once('exit', (code) => {
    exited = code ?? -1;
  });
  while (Date.now() < deadline) {
    if (exited !== null) {
      throw new DriveEnvironmentError(
        `The ${server.name} dev server stopped while starting (exit ${exited}). The end of its log (${shown(logFile)}):\n${logTail(logFile)}\nFix what the log names, then run the driver again.`,
      );
    }
    const seen = await probe(server);
    if (seen.kind === 'stamp' && seen.stamp.nonce === nonce) return seen.stamp;
    if (seen.kind === 'stamp' && seen.stamp.nonce !== nonce) {
      throw new DriveEnvironmentError(
        `Another dev server took port ${server.port} while the driver was starting its own (pid ${seen.stamp.pid}). Stop it, or run the driver on another pair with DRIVE_PORT_BASE=<port>.`,
      );
    }
    await sleep(300);
  }
  throw new DriveEnvironmentError(
    `The ${server.name} dev server did not answer on port ${server.port} within ${SERVER_START_TIMEOUT_MS / 1000} s. The end of its log (${shown(logFile)}):\n${logTail(logFile)}\nCheck the machine load (sysctl -n vm.loadavg) and run the driver again.`,
  );
}

export async function ensureServer(server: E2eServer, base: number, keep: boolean, onSpawn?: (leader: number) => void): Promise<ServerHandle> {
  const decision = decideServer(await probe(server), server, DRIVE_TREE);
  const logFile = logFileFor(server);
  if (decision.action === 'refuse') throw new DriveEnvironmentError(decision.message);
  if (decision.action === 'reuse') {
    return { server, stamp: decision.stamp, started: false, leaderPid: null, logFile, owner: readOwner(ownerFileFor(server)) };
  }
  const nonce = driveNonce();
  const child = spawnServer(server, base, nonce, logFile);
  if (child.pid !== undefined) onSpawn?.(child.pid);
  try {
    const stamp = await waitForStamp(server, child, nonce, logFile);
    const owner = { pid: process.pid, keep };
    writeOwner(ownerFileFor(server), owner);
    return { server, stamp, started: true, leaderPid: child.pid ?? null, logFile, owner };
  } catch (error) {
    if (child.pid !== undefined) await stopGroup(child.pid, server);
    throw error;
  }
}

function signalGroup(leader: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-leader, signal);
    return true;
  } catch {
    return false;
  }
}

function answersOn(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

export async function portAnswers(port: number): Promise<boolean> {
  const answers = await Promise.all([answersOn(port, '127.0.0.1'), answersOn(port, '::1')]);
  return answers.some(Boolean);
}

export async function stopGroup(leader: number, server: E2eServer): Promise<boolean> {
  if (!signalGroup(leader, 'SIGTERM')) return false;
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!(await portAnswers(server.port))) return true;
    await sleep(200);
  }
  signalGroup(leader, 'SIGKILL');
  return true;
}

function groupOf(pid: number): number | null {
  try {
    const out = execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    const group = Number(out);
    return Number.isInteger(group) && group > 1 ? group : null;
  } catch {
    return null;
  }
}

export async function stopByStamp(server: E2eServer, stamp: DevStamp): Promise<string | null> {
  const group = groupOf(stamp.pid);
  const ownGroup = groupOf(process.pid);
  if (group === null || group === ownGroup) {
    return `The driver could not find the process group of pid ${stamp.pid} on port ${server.port}. Stop it with: kill ${stamp.pid}`;
  }
  await stopGroup(group, server);
  rmSync(ownerFileFor(server), { force: true });
  return null;
}

export function forgetOwner(server: E2eServer): void {
  rmSync(ownerFileFor(server), { force: true });
}

export interface StopResult {
  text: string;
  left: boolean;
}

export const stopExitCode = (results: readonly StopResult[]): number => (results.some((r) => r.left) ? 1 : 0);

export async function stopKept(server: E2eServer): Promise<StopResult> {
  const seen = await probe(server);
  if (seen.kind === 'free') return { text: `Nothing is running on port ${server.port} (${server.name}).`, left: false };
  if (seen.kind === 'other') {
    return { text: `Port ${server.port} answers (${seen.detail}) but it is not a Cairn dev server, so the driver left it alone. Stop it yourself, or run the driver on another pair with DRIVE_PORT_BASE=<port>.`, left: true };
  }
  const { stamp } = seen;
  if (!samePath(stamp.root, DRIVE_TREE) || !isDriveNonce(stamp.nonce)) {
    return {
      text: `Port ${server.port} has a dev server the driver did not start from this tree (pid ${stamp.pid}, ${stamp.root}), so the driver left it alone. Stop it from its own tree, or run the driver on another pair with DRIVE_PORT_BASE=<port>.`,
      left: true,
    };
  }
  const refusal = stopRefusal(liveLeases(leaseDirFor(server), process.pid), server.role === 'seed' ? 'seed' : 'empty', server.port);
  if (refusal !== null) return { text: refusal, left: true };
  const problem = await stopByStamp(server, stamp);
  return problem !== null ? { text: problem, left: true } : { text: `Stopped the ${server.name} dev server on port ${server.port} (pid ${stamp.pid}).`, left: false };
}
