import * as shimFs from 'cairn-drive-real-shim/plugin-fs';
import { MARKS_KEY, MARKS_VERSION, SHIM_DATABASE, afterHold, installShimMarks, shimMarks } from './marks';

installShimMarks({ key: MARKS_KEY, version: MARKS_VERSION, database: SHIM_DATABASE.name, store: SHIM_DATABASE.store });

export const readDir = shimFs.readDir;
export const exists = shimFs.exists;

export function writeFile(path: string, bytes: Uint8Array): Promise<void> {
  return afterHold(shimMarks(), () => shimFs.writeFile(path, bytes));
}

export function mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
  return afterHold(shimMarks(), () => shimFs.mkdir(path, options));
}

export function remove(path: string, options?: { recursive?: boolean }): Promise<void> {
  return afterHold(shimMarks(), () => shimFs.remove(path, options));
}

export const sameSurfaceAsShim: { [Name in keyof typeof shimFs]: (typeof shimFs)[Name] } = { readDir, exists, writeFile, mkdir, remove };
