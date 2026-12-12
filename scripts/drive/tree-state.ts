import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface TreeState {
  head: string | null;
  changed: string[];
  diffHash: string | null;
  problem: string | null;
}

const MAX_HASHED_BYTES = 8 * 1024 * 1024;
const SHOWN_FILES = 3;

export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('GIT_')));
}

function git(tree: string, args: readonly string[]): Buffer {
  return execFileSync('git', [...args], { cwd: tree, env: gitEnv(), maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

export function readTreeState(tree: string): TreeState {
  let head: string;
  try {
    head = git(tree, ['rev-parse', 'HEAD']).toString('utf8').trim();
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    return { head: null, changed: [], diffHash: null, problem: `git could not read the commit: ${reason}` };
  }
  try {
    const status = git(tree, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).toString('utf8');
    const entries = status.split('\0');
    const found = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.length <= 3) continue;
      found.add(entry.slice(3));
      if (entry[0] === 'R' || entry[0] === 'C') i += 1;
    }
    const changed = [...found].sort();
    if (changed.length === 0) return { head, changed: [], diffHash: null, problem: null };
    const hash = createHash('sha256');
    hash.update(git(tree, ['diff', 'HEAD', '--binary']));
    const untracked = git(tree, ['ls-files', '--others', '--exclude-standard', '-z']).toString('utf8').split('\0').filter((f) => f !== '').sort();
    let budget = MAX_HASHED_BYTES;
    for (const file of untracked) {
      hash.update(`\0${file}\0`);
      const full = path.join(tree, file);
      const size = statSync(full).size;
      if (size <= budget) {
        hash.update(readFileSync(full));
        budget -= size;
      } else {
        hash.update(`size ${size}`);
      }
    }
    return { head, changed, diffHash: hash.digest('hex').slice(0, 12), problem: null };
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    return { head, changed: [], diffHash: null, problem: `git could not list the uncommitted changes: ${reason}` };
  }
}

export function treeText(state: TreeState, serverHead: string | null): string {
  if (state.head === null) return `at an unknown commit (${state.problem ?? 'git gave no answer'})`;
  const at = `at ${state.head.slice(0, 10)}`;
  const count = state.changed.length;
  const shownFiles = count > SHOWN_FILES + 1 ? `${state.changed.slice(0, SHOWN_FILES).join(', ')} and ${count - SHOWN_FILES} more` : state.changed.join(', ');
  const changes =
    state.problem !== null
      ? ` (${state.problem})`
      : count === 0
        ? ' with no uncommitted changes'
        : ` with ${count} uncommitted ${count === 1 ? 'file' : 'files'} (${shownFiles}; diff ${state.diffHash})`;
  const server =
    serverHead !== null && serverHead !== state.head
      ? `; the dev server started at ${serverHead.slice(0, 10)}, and it serves the files on disk, so the code driven is the tree as it is now`
      : '';
  return `${at}${changes}${server}`;
}
