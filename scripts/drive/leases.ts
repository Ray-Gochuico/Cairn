import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface Lease {
  pid: number;
  keep: boolean;
}

export type Owner = Lease;

export interface EndPlan {
  action: 'stop' | 'keep';
  because: 'started it' | 'left by its starter' | 'in use' | 'kept' | 'kept by its starter' | 'no record';
  pids: number[];
  ownerPid: number | null;
}

export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readLease(file: string): Lease | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<Lease>;
    return typeof parsed.pid === 'number' ? { pid: parsed.pid, keep: parsed.keep === true } : null;
  } catch {
    return null;
  }
}

export function takeLease(dir: string, lease: Lease): () => void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${lease.pid}.json`);
  writeFileSync(file, JSON.stringify(lease));
  return () => rmSync(file, { force: true });
}

export function liveLeases(dir: string, except: number, alive: (pid: number) => boolean = isAlive): Lease[] {
  if (!existsSync(dir)) return [];
  const leases: Lease[] = [];
  for (const name of readdirSync(dir)) {
    const match = name.match(/^(\d+)\.json$/);
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid === except) continue;
    if (!alive(pid)) {
      rmSync(path.join(dir, name), { force: true });
      continue;
    }
    leases.push({ pid, keep: readLease(path.join(dir, name))?.keep ?? false });
  }
  return leases.sort((a, b) => a.pid - b.pid);
}

export function writeOwner(file: string, owner: Owner): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(owner));
}

export function readOwner(file: string): Owner | null {
  return existsSync(file) ? readLease(file) : null;
}

export function endPlan(input: { me: Lease; started: boolean; others: readonly Lease[]; owner: Owner | null }): EndPlan {
  const ownerPid = input.owner?.pid ?? null;
  const pids = input.others.map((l) => l.pid);
  if (pids.length > 0) return { action: 'keep', because: 'in use', pids, ownerPid };
  if (input.me.keep) return { action: 'keep', because: 'kept', pids, ownerPid };
  if (input.started) return { action: 'stop', because: 'started it', pids, ownerPid };
  if (input.owner === null) return { action: 'keep', because: 'no record', pids, ownerPid };
  if (input.owner.keep) return { action: 'keep', because: 'kept by its starter', pids, ownerPid };
  return { action: 'stop', because: 'left by its starter', pids, ownerPid };
}

const runList = (pids: readonly number[]) => (pids.length === 1 ? `run pid ${pids[0]} is` : `runs ${pids.map((p) => `pid ${p}`).join(' and ')} are`);

export function endText(plan: EndPlan, started: boolean, profile: string, port: number, stopCommand: string): string {
  const which = started ? `The ${profile} server it started stays up on port ${port}` : `The ${profile} server on port ${port} stays up`;
  switch (plan.because) {
    case 'in use':
      return `${which}, because ${runList(plan.pids)} still using it; the last run to leave stops it.`;
    case 'kept':
      return `${which} for the next run (--keep); stop it with: ${stopCommand}`;
    case 'kept by its starter':
      return `The ${profile} server on port ${port} was left up by a --keep run (pid ${plan.ownerPid}), so it stays up; stop it with: ${stopCommand}`;
    case 'no record':
      return `The ${profile} server on port ${port} was started by a run the driver has no record of, so it stays up; stop it with: ${stopCommand}`;
    case 'started it':
      return `Stopped the ${profile} server it started.`;
    case 'left by its starter':
      return `Stopped the ${profile} server on port ${port}, which run pid ${plan.ownerPid} started and left for this run.`;
  }
}

export function stopRefusal(leases: readonly Lease[], profile: string, port: number): string | null {
  if (leases.length === 0) return null;
  const pids = leases.map((l) => l.pid);
  const who = pids.length === 1 ? `Run pid ${pids[0]} is` : `Runs ${pids.map((p) => `pid ${p}`).join(' and ')} are`;
  return `${who} still using the ${profile} server on port ${port}, so it stays up. Wait for that run to end (or end it with: kill ${pids.join(' ')}), then stop again.`;
}
