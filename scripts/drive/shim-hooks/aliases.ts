import path from 'node:path';
import { REAL_SHIM_PREFIX } from './marks';

const TREE = path.resolve(__dirname, '..', '..', '..');
const HOOKS = path.resolve(__dirname);
const SHIMS = path.resolve(TREE, 'src', 'lib', 'browser-shims');

export const HOOKED_SHIMS = ['plugin-sql', 'plugin-fs'] as const;

export const DRIVE_SHIM_HOOKS = HOOKED_SHIMS.flatMap((name) => [
  { find: `@tauri-apps/${name}`, replacement: path.join(HOOKS, `${name}.ts`) },
  { find: `${REAL_SHIM_PREFIX}/${name}`, replacement: path.join(SHIMS, `${name}.ts`) },
]);
