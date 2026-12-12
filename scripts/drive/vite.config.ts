import path from 'node:path';
import { defineConfig, mergeConfig } from 'vite';
import baseConfig from '../../vite.config';
import { DEV_CACHE_FOLDER, devRoleFromEnv } from '../dev-servers';
import { DRIVE_SHIM_HOOKS } from './shim-hooks/aliases';

const TREE = path.resolve(__dirname, '..', '..');

export const DRIVE_OPTIMIZE_ENTRIES = ['index.html', 'src/pages/**/*.tsx', 'src/components/**/*.tsx', 'src/legal/**/*.tsx'];

export default defineConfig(async (env) => {
  const base = typeof baseConfig === 'function' ? await baseConfig(env) : await baseConfig;
  return mergeConfig(base, {
    cacheDir: path.resolve(TREE, DEV_CACHE_FOLDER, `drive-${devRoleFromEnv(process.env)}`),
    optimizeDeps: { entries: DRIVE_OPTIMIZE_ENTRIES },
    resolve: { alias: process.env.VITE_BROWSER_SHIM === '1' ? DRIVE_SHIM_HOOKS : [] },
  });
});
