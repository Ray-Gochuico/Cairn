import { KNOWN_NOISE } from '../../e2e/console-guard';

export type ConsoleLevel = 'error' | 'warning' | 'pageerror';

export interface ConsoleEntry {
  level: ConsoleLevel;
  text: string;
  url: string;
}

export const SHIM_NOISE: readonly RegExp[] = [
  ...KNOWN_NOISE,
  /\[browser-shim\/fs\] .+ is a no-op/,
  /\[browser-shim\/api\/core\] invoke not available/,
];

export function isShimNoise(entry: ConsoleEntry): boolean {
  const withUrl = `${entry.text} ${entry.url}`;
  return SHIM_NOISE.some((pattern) => pattern.test(withUrl));
}

export function appConsole(entries: readonly ConsoleEntry[]): ConsoleEntry[] {
  return entries.filter((entry) => !isShimNoise(entry));
}

export function formatConsole(entries: readonly ConsoleEntry[]): string[] {
  return entries.map((entry) => `${entry.level}: ${entry.text}`);
}
