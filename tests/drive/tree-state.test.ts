import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitEnv, readTreeState, treeText } from '../../scripts/drive/tree-state';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=drive test', '-c', 'user.email=drive@test.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8' }).trim();

describe('readTreeState', () => {
  let root = '';
  afterEach(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
    root = '';
  });

  it('reads the head at run time and every uncommitted change, untracked files included', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-tree-'));
    git(root, 'init', '-q');
    writeFileSync(path.join(root, 'a.ts'), 'one\n');
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'first');
    const head = git(root, 'rev-parse', 'HEAD');
    expect(readTreeState(root)).toEqual({ head, changed: [], diffHash: null, problem: null });
    writeFileSync(path.join(root, 'a.ts'), 'two\n');
    writeFileSync(path.join(root, 'new.ts'), 'three\n');
    const dirty = readTreeState(root);
    expect(dirty.head).toBe(head);
    expect(dirty.changed).toEqual(['a.ts', 'new.ts']);
    expect(dirty.diffHash).toMatch(/^[0-9a-f]{12}$/);
    writeFileSync(path.join(root, 'new.ts'), 'four\n');
    expect(readTreeState(root).diffHash).not.toBe(dirty.diffHash);
  });

  it('ignores git variables a hook sets, so the folder alone decides', () => {
    expect(gitEnv({ GIT_DIR: '/x', GIT_INDEX_FILE: '/y', PATH: '/bin' })).toEqual({ PATH: '/bin' });
  });

  it('says so when the folder is not a git tree', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-tree-'));
    const state = readTreeState(root);
    expect(state.head).toBe(null);
    expect(state.problem).toMatch(/git/);
  });
});

describe('treeText', () => {
  const head = '61574048ab1234567890';
  it('names the commit and the uncommitted files the run drove', () => {
    expect(treeText({ head, changed: [], diffHash: null, problem: null }, head)).toBe('at 61574048ab with no uncommitted changes');
    expect(treeText({ head, changed: ['scripts/drive/run.ts'], diffHash: 'abcdef123456', problem: null }, head)).toBe(
      'at 61574048ab with 1 uncommitted file (scripts/drive/run.ts; diff abcdef123456)',
    );
    expect(treeText({ head, changed: ['a', 'b', 'c', 'd', 'e'], diffHash: 'abcdef123456', problem: null }, head)).toBe(
      'at 61574048ab with 5 uncommitted files (a, b, c and 2 more; diff abcdef123456)',
    );
  });

  it('says when a reused server started at another commit, and that it serves the files on disk', () => {
    expect(treeText({ head, changed: [], diffHash: null, problem: null }, '0123456789abcdef')).toBe(
      'at 61574048ab with no uncommitted changes; the dev server started at 0123456789, and it serves the files on disk, so the code driven is the tree as it is now',
    );
  });

  it('says plainly when the commit could not be read', () => {
    expect(treeText({ head: null, changed: [], diffHash: null, problem: 'git is not installed' }, null)).toBe('at an unknown commit (git is not installed)');
  });
});
