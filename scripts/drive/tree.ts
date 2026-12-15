import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DRIVE_TREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function invocationDir(): string {
  return process.env.INIT_CWD ?? process.cwd();
}

export function fromInvocation(file: string): string {
  return path.resolve(invocationDir(), file);
}

export function shown(file: string): string {
  const relative = path.relative(invocationDir(), file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : file;
}
