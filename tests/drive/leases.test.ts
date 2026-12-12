import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { endPlan, endText, isAlive, liveLeases, readOwner, stopRefusal, takeLease, writeOwner } from '../../scripts/drive/leases';

const DEAD_PID = 2 ** 22 + 12_345;

describe('leases on a shared dev server', () => {
  let root = '';
  afterEach(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
    root = '';
  });

  it('tells a live process from a gone one', () => {
    expect(isAlive(process.pid)).toBe(true);
    expect(isAlive(process.ppid)).toBe(true);
    expect(isAlive(DEAD_PID)).toBe(false);
    expect(isAlive(0)).toBe(false);
  });

  it('lists the other runs using a server, dropping leases of runs that are gone', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-leases-'));
    const dir = path.join(root, 'seed-1822.runs');
    const release = takeLease(dir, { pid: process.pid, keep: false });
    takeLease(dir, { pid: process.ppid, keep: true });
    writeFileSync(path.join(dir, `${DEAD_PID}.json`), JSON.stringify({ pid: DEAD_PID, keep: false }));
    expect(liveLeases(dir, process.pid)).toEqual([{ pid: process.ppid, keep: true }]);
    expect(existsSync(path.join(dir, `${DEAD_PID}.json`))).toBe(false);
    release();
    expect(readdirSync(dir)).toEqual([`${process.ppid}.json`]);
  });

  it('keeps who started the server beside its log', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-leases-'));
    const file = path.join(root, 'seed-1822.owner.json');
    expect(readOwner(file)).toBe(null);
    writeOwner(file, { pid: 4242, keep: true });
    expect(readOwner(file)).toEqual({ pid: 4242, keep: true });
  });
});

describe('endPlan: the last run to leave a server stops it, unless a run that used it asked to keep it', () => {
  const me = { pid: 100, keep: false };

  it('stops a server this run started when no other run uses it', () => {
    expect(endPlan({ me, started: true, others: [], owner: { pid: 100, keep: false } })).toEqual({ action: 'stop', because: 'started it', pids: [], ownerPid: 100 });
  });

  it('leaves the server up while another run is still using it, even one this run started', () => {
    expect(endPlan({ me, started: true, others: [{ pid: 200, keep: false }], owner: { pid: 100, keep: false } })).toMatchObject({ action: 'keep', because: 'in use', pids: [200] });
  });

  it('stops a server another run started and left for this one', () => {
    expect(endPlan({ me, started: false, others: [], owner: { pid: 50, keep: false } })).toEqual({ action: 'stop', because: 'left by its starter', pids: [], ownerPid: 50 });
  });

  it('keeps it for --keep, for a --keep starter, and when nothing records who started it', () => {
    expect(endPlan({ me: { pid: 100, keep: true }, started: false, others: [], owner: { pid: 50, keep: false } })).toMatchObject({ action: 'keep', because: 'kept' });
    expect(endPlan({ me, started: false, others: [], owner: { pid: 50, keep: true } })).toMatchObject({ action: 'keep', because: 'kept by its starter', ownerPid: 50 });
    expect(endPlan({ me, started: false, others: [], owner: null })).toMatchObject({ action: 'keep', because: 'no record' });
  });

  it('words the closing line from what is true', () => {
    const stop = 'npm run drive -- stop';
    expect(endText(endPlan({ me, started: true, others: [{ pid: 200, keep: false }], owner: { pid: 100, keep: false } }), true, 'seed', 1822, stop)).toBe(
      'The seed server it started stays up on port 1822, because run pid 200 is still using it; the last run to leave stops it.',
    );
    expect(endText(endPlan({ me, started: false, others: [], owner: { pid: 50, keep: false } }), false, 'seed', 1822, stop)).toBe(
      'Stopped the seed server on port 1822, which run pid 50 started and left for this run.',
    );
    expect(endText(endPlan({ me, started: false, others: [], owner: { pid: 50, keep: true } }), false, 'seed', 1822, stop)).toBe(
      'The seed server on port 1822 was left up by a --keep run (pid 50), so it stays up; stop it with: npm run drive -- stop',
    );
  });
});

describe('stopRefusal', () => {
  it('refuses to stop a server another run is still using, and says what to do', () => {
    expect(stopRefusal([], 'seed', 1822)).toBe(null);
    expect(stopRefusal([{ pid: 200, keep: false }], 'seed', 1822)).toBe(
      'Run pid 200 is still using the seed server on port 1822, so it stays up. Wait for that run to end (or end it with: kill 200), then stop again.',
    );
  });
});
